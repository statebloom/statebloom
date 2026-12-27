// The generic command primitive: a filtered, keyboard-navigated command list (a query input plus a
// results grid), shadcn's `Command`. An application composes it into its own palette element. Rationale (why a
// grid, why a local live region) is in packages/view/DESIGN.md.
//
// This module owns the behavior: query state, the active-row index, Arrow/Enter handling,
// `aria-activedescendant` bookkeeping, scrolling the active row into view, the markup, and the
// polite live region. It owns no domain concept (no i18n, command registry, shortcut parsing or
// platform detection): a host supplies flat {@link CommandItem}s, resolved strings and, optionally,
// its own match function.
//
// Pattern: WAI-ARIA APG Combobox with a grid popup (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/).
//   - The input is `role="combobox"` (`aria-haspopup="grid"`, since a combobox popup is otherwise
//     taken to be a listbox; `aria-expanded` true only while the results are shown; `aria-controls` →
//     the results; `aria-activedescendant` → the active cell) named by `aria-label=${config.label}`.
//     `aria-activedescendant` is absent until the user types or moves in the results, and again once
//     focus has left: with it present on focus, a screen reader says the first result and never the
//     field. The first result is highlighted all the same, and Enter runs it.
//   - The results are `role="grid"`, not `role="listbox"`, with `aria-rowcount`; each result is a
//     `role="row"` with a 1-based `aria-rowindex` wrapping a `<button role="gridcell">` carrying
//     `aria-selected`/`aria-disabled`. `command-element.a11y.test.ts` pins this.
//   - Focus never leaves the input (active-descendant, not roving tabindex). The result buttons carry
//     `tabindex="-1"`: a click still reaches them, but Tab moves from the input to the next field
//     instead of walking every result.
//
// Rules:
//   - Filtering is the {@link CommandConfiguration.filter} hook; {@link filterCommandItems}, a
//     case-insensitive substring match over `label` + `keywords`, is the default. The result is
//     memoized per (query, items, filter), so the hook must be pure in those three.
//   - At most {@link MAX_RENDERED_ROWS} rows are rendered, then one "N more" line beside the grid
//     (not a row, so the grid still owns only rows). `aria-rowcount` and the live region keep the
//     full count, and the arrow keys stay within the rendered rows.
//   - Delegated listeners on the grid serve every row (`data-index`): a click runs it, and a pointer
//     that moved over it, or pressed it, makes it active (`pointer-highlight.ts`).
//   - The `role="status"` live region stays inside the element, not in the shared announcer. Its text
//     follows the match count {@link RESULTS_ANNOUNCE_DELAY_MS} after the last change: written at once,
//     "0 results" lands under the first letter and the echo of the next ones cuts it off (#459).
//   - Row state is on the row's button as bare `data-highlighted` and `data-disabled` attributes
//     (ADR-0008), next to the shipped classes. `data-index` is the row's position for the delegated
//     handlers, not a styling hook.
import { html, nothing, type TemplateResult } from 'lit-html';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { setDefaultDisplay } from '../default-display.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { upgradeProperties } from '../upgrade-properties.js';
import { HTMLElementBase } from '../html-element-base.js';
import {
  type CommandMessages,
  InstanceMessages,
  messageSource,
  type MessageSource,
} from '../messages.js';
import { hasCommandModifier } from '../modifier-keys.js';
import { render } from '../render.js';
import { untrack } from '../signals.js';
import { visuallyHiddenClass } from '../visually-hidden.js';
import {
  clampedStep,
  RESULTS_ANNOUNCE_DELAY_MS,
  scrollActiveIntoView,
} from './list-active-index.js';
import { isPointerAction } from './pointer-highlight.js';

/**
 * One runnable row. Carries no domain concept: a display label, optional already-formatted trailing
 * metadata, and the single device-agnostic effect to invoke. A host that needs platform-specific
 * shortcut glyphs (`⌘K` vs `Ctrl+K`) formats them before building this — the primitive never parses
 * a shortcut spec.
 */
export interface CommandItem {
  /** When `true` the row is announced via `aria-disabled` and never runs. */
  readonly disabled?: boolean;
  /** Optional trailing secondary text (e.g. a section name), rendered after the shortcut. */
  readonly group?: string;
  /** Stable identity for the caller; the primitive only reads it for its own bookkeeping. */
  readonly id: string;
  /** Extra terms the default matcher searches in addition to `label`. */
  readonly keywords?: ReadonlyArray<string>;
  /** Pre-resolved, display-ready label. */
  readonly label: string;
  /** The device-agnostic effect, invoked on Enter or click unless `disabled`. */
  readonly run: () => void;
  /** Display-ready shortcut text, already formatted for the platform by the caller (e.g. `'⌘K'`). */
  readonly shortcut?: string;
}

/** The configuration a host pushes into {@link command} / {@link CommandElement}. */
export interface CommandConfiguration {
  /** Text shown when the query matches nothing. Default: the `empty` message. */
  readonly emptyLabel?: string;
  /**
   * The match function. Defaults to {@link filterCommandItems} (case-insensitive substring over
   * `label` + `keywords`). Supplied as a hook rather than baked in so a host keeps its own matching
   * semantics; see the module header. It must be a pure function of `items` and `query`: its result
   * is reused while the query, the `items` array and this function are all the same references.
   */
  readonly filter?: (
    items: ReadonlyArray<CommandItem>,
    query: string
  ) => ReadonlyArray<CommandItem>;
  /**
   * Prefix for the generated `id`s (`<prefix>-grid`, `<prefix>-cell-<n>`). Defaults to a
   * per-instance unique value. Must be a valid HTML id fragment.
   */
  readonly idPrefix?: string;
  /** The rows, in display order. */
  readonly items: ReadonlyArray<CommandItem>;
  /** Required accessible name for the results grid (`aria-label`). */
  readonly label: string;
  /** Overrides the built-in text for this list. */
  readonly messages?: Partial<CommandMessages>;
  /**
   * Called with the raw query text on every keystroke. A host that wants this debounced (so a registry
   * does not recompute results per character) debounces in its own
   * callback; the rows follow each keystroke, and only the spoken match count waits for a pause.
   */
  readonly onQueryChange?: (query: string) => void;
  readonly placeholder?: string;
  /** `data-testid` on the query input. */
  readonly testId?: string;
}

/** The imperative surface {@link command} returns to its host. */
export interface CommandHandle {
  /** Push a new configuration and re-render. The active row is clamped into the new result range.
   * Call it after a change of language too: a handle has no end, so it does not listen for one. */
  configure: (configuration: CommandConfiguration) => void;
  /** Move keyboard focus into the query input, if it is rendered. */
  focus: () => void;
}

const commandText: MessageSource<CommandMessages> = /* @__PURE__ */ messageSource({
  command: {
    empty: 'No matching commands',
    more: (count) => `${count} more`,
    results: (count) => (count === 1 ? '1 result' : `${count} results`),
  },
});

/** Most rows rendered at once. The matches after it collapse into one "N more" line. */
const MAX_RENDERED_ROWS = 100;

const normalize = (value: string): string => value.trim().toLowerCase();

/**
 * The default matcher: case-insensitive substring over `label` + `keywords` joined into one
 * haystack. An empty query matches everything. Pure, and returns the same item references, so a
 * caller's `run` closures survive filtering.
 */
export function filterCommandItems(
  items: ReadonlyArray<CommandItem>,
  query: string
): ReadonlyArray<CommandItem> {
  const needle = normalize(query);
  if (!needle) return items;
  return items.filter((item) =>
    normalize([item.label, ...(item.keywords ?? [])].join(' ')).includes(needle)
  );
}

// Per-instance id fallback, so two commands on one page never collide on `aria-activedescendant`
// targets. Same approach as `combobox.ts`'s `comboboxSeq`.
let commandSeq = 0;

// The bordered box around the results grid, and around the empty message that replaces it.
const resultsBoxClass =
  'max-h-64 overflow-y-auto rounded-control border border-[color:var(--border)] bg-[color:var(--surface-muted)]';

/**
 * The headless command view: owns query + active-row state and renders the combobox/grid markup
 * directly into `host`. A controller (not a base class) so a host element can compose it without a
 * wrapper node in the DOM, which is what lets an application's own palette element use it without
 * changing its own DOM shape. {@link CommandElement} is the thin element form over it.
 */
class CommandView {
  readonly #host: HTMLElement;
  readonly #idPrefix: string;
  #config: CommandConfiguration;
  #query = '';
  #activeIndex = 0;
  /** Whether the user typed or moved since the field got focus: see `aria-activedescendant` above. */
  #navigated = false;
  /** What the live region says, and the pending change of it. */
  #status: string;
  #statusTimer: ReturnType<typeof setTimeout> | null = null;
  // Filter memo, per (query, items, filter): the key handler, the template and `configure` all ask
  // for the matches of one keystroke.
  #memoFilter: CommandConfiguration['filter'] | null = null;
  #memoItems: ReadonlyArray<CommandItem> | null = null;
  #memoQuery = '';
  #memoResult: ReadonlyArray<CommandItem> = [];

  public constructor(host: HTMLElement, configuration: CommandConfiguration) {
    this.#host = host;
    this.#config = configuration;
    this.#idPrefix = configuration.idPrefix ?? `sb-command-${(commandSeq += 1)}`;
    this.#status = this.#resultsLabel();
    this.renderView();
  }

  public configure(configuration: CommandConfiguration): void {
    this.#config = configuration;
    // Keep the active index valid against the (possibly changed) filtered length.
    if (this.#activeIndex >= this.#renderedCount()) {
      this.#activeIndex = 0;
    }
    this.#scheduleStatus();
    this.renderView();
  }

  public focus(): void {
    this.#input()?.focus();
  }

  public renderView(): void {
    render(this.#template(), this.#host);
  }

  get #text(): CommandMessages {
    return untrack(() => commandText.read(this.#config.messages));
  }

  #resultsLabel(): string {
    return this.#text.results(this.#filtered().length);
  }

  /** Say the match count once it has been the same for the delay. */
  #scheduleStatus(): void {
    if (this.#statusTimer !== null) clearTimeout(this.#statusTimer);
    this.#statusTimer = null;
    if (this.#resultsLabel() === this.#status) return;
    this.#statusTimer = setTimeout(() => {
      this.#statusTimer = null;
      this.#status = this.#resultsLabel();
      this.renderView();
    }, RESULTS_ANNOUNCE_DELAY_MS);
  }

  get #gridId(): string {
    return `${this.#idPrefix}-grid`;
  }

  #cellId(index: number): string {
    return `${this.#idPrefix}-cell-${index}`;
  }

  #input(): HTMLInputElement | null {
    return this.#host.querySelector<HTMLInputElement>('input[role="combobox"]');
  }

  #filtered(): ReadonlyArray<CommandItem> {
    const { filter, items } = this.#config;
    if (
      this.#memoItems === items &&
      this.#memoFilter === filter &&
      this.#memoQuery === this.#query
    ) {
      return this.#memoResult;
    }
    const result = (filter ?? filterCommandItems)(items, this.#query);
    this.#memoItems = items;
    this.#memoFilter = filter;
    this.#memoQuery = this.#query;
    this.#memoResult = result;
    return result;
  }

  /** How many of the matches are rendered, and so navigable. */
  #renderedCount(): number {
    return Math.min(this.#filtered().length, MAX_RENDERED_ROWS);
  }

  /** The item a delegated event on the grid is about: the row's `data-index`, if it is a rendered
   * row of this grid. */
  #itemAt(event: Event): { index: number; item: CommandItem } | null {
    const grid = event.currentTarget as HTMLElement;
    const cell = (event.target as Element).closest('[data-index]');
    // A `data-index` on an ancestor of the grid (a virtual-list row) is not one of our rows.
    if (!cell || !grid.contains(cell)) return null;
    const index = Number(cell.getAttribute('data-index'));
    const item = index < this.#renderedCount() ? this.#filtered()[index] : undefined;
    return item ? { index, item } : null;
  }

  #run(item: CommandItem): void {
    if (item.disabled === true) return;
    item.run();
  }

  readonly #onInput = (event: Event): void => {
    // The query is not a value: a form around the list hears nothing of it.
    event.stopPropagation();
    this.#query = (event.target as HTMLInputElement).value;
    this.#activeIndex = 0;
    this.#navigated = true;
    this.#scheduleStatus();
    this.renderView();
    this.#config.onQueryChange?.(this.#query);
  };

  readonly #onKeyDown = (event: KeyboardEvent): void => {
    // The keydown that confirms an IME composition must not move or run the active command.
    if (event.isComposing || event.keyCode === 229 || hasCommandModifier(event)) return;
    const count = this.#renderedCount();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.#activeIndex = clampedStep(this.#activeIndex, 1, count);
      this.#navigated = true;
      this.renderView();
      this.#scrollActiveIntoView();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.#activeIndex = clampedStep(this.#activeIndex, -1, count);
      this.#navigated = true;
      this.renderView();
      this.#scrollActiveIntoView();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const item = this.#activeIndex < count ? this.#filtered()[this.#activeIndex] : undefined;
      if (item) {
        this.#run(item);
      }
    }
  };

  readonly #onBlur = (): void => {
    if (!this.#navigated) return;
    this.#navigated = false;
    this.renderView();
  };

  // Guard-and-call is shared with ComboboxElement via `scrollActiveIntoView`; resolving the active
  // element by cell id is what stays widget-specific. An attribute selector (rather than `#id`) so a
  // caller-supplied `idPrefix` can never produce an unparseable selector.
  #scrollActiveIntoView(): void {
    scrollActiveIntoView(this.#host.querySelector(`[id="${this.#cellId(this.#activeIndex)}"]`));
  }

  readonly #onGridClick = (event: MouseEvent): void => {
    const hit = this.#itemAt(event);
    if (hit) this.#run(hit.item);
  };

  readonly #onGridPointer = (event: PointerEvent): void => {
    const hit = isPointerAction(event) ? this.#itemAt(event) : null;
    if (hit && this.#activeIndex !== hit.index) {
      this.#activeIndex = hit.index;
      // Without focus in the field this is not yet a move the field has to report.
      this.#navigated ||= this.#input() === document.activeElement;
      this.renderView();
    }
  };

  #template(): TemplateResult {
    const config = this.#config;
    const filtered = this.#filtered();
    const rows =
      filtered.length > MAX_RENDERED_ROWS ? filtered.slice(0, MAX_RENDERED_ROWS) : filtered;
    const activeId =
      this.#navigated && rows.length > 0 ? this.#cellId(this.#activeIndex) : undefined;
    return html`
      <div class="space-y-3">
        <div aria-live="polite" class=${visuallyHiddenClass()} role="status">${this.#status}</div>
        <input
          aria-activedescendant=${activeId ?? nothing}
          aria-controls=${this.#gridId}
          aria-expanded=${filtered.length > 0}
          aria-haspopup="grid"
          aria-label=${config.label}
          autocomplete="off"
          class="w-full rounded-control font-[family-name:inherit] border border-[color:var(--border-control)] bg-[color:var(--surface)] px-3 py-2 text-base md:text-sm text-[color:var(--app-fg)] focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-[color:var(--focus-ring)]"
          data-testid=${config.testId ?? nothing}
          placeholder=${ifDefined(config.placeholder)}
          role="combobox"
          .value=${this.#query}
          @blur=${this.#onBlur}
          @change=${(event: Event): void => event.stopPropagation()}
          @input=${this.#onInput}
          @keydown=${this.#onKeyDown}
        />
        <div
          aria-label=${config.label}
          aria-rowcount=${filtered.length}
          class=${resultsBoxClass}
          ?hidden=${filtered.length === 0}
          id=${this.#gridId}
          role="grid"
          @click=${this.#onGridClick}
          @pointerdown=${this.#onGridPointer}
          @pointermove=${this.#onGridPointer}
        >
          ${rows.map((item, index) => this.#renderRow(item, index))}
        </div>
        ${
          // Beside the grid, not in it, for the same reason as the empty message below: a
          // `role="grid"` may own only rows. The live region and `aria-rowcount` carry the full count.
          rows.length < filtered.length
            ? html`<div class="px-4 py-2 text-xs text-[color:var(--text-soft)]" data-command-more>
                ${this.#text.more(filtered.length - rows.length)}
              </div>`
            : nothing
        }
        ${
          // The empty message sits beside the hidden grid, not in it: a `role="grid"` may own only
          // rows, and the live region above already announces the zero count.
          filtered.length === 0
            ? html`<div class="${resultsBoxClass} px-4 py-6 text-sm text-[color:var(--text-muted)]">
                ${config.emptyLabel ?? this.#text.empty}
              </div>`
            : nothing
        }
      </div>
    `;
  }

  // SC 1.4.12 Text Spacing: the row is sized by its own padding + line box (`px-4 py-2.5`), never a
  // fixed `h-*`, so a user text-spacing override grows the line box and the row grows with it.
  // Unavailability is `aria-disabled`, never the native `disabled` attribute, so the row stays
  // reachable/announceable and axe still measures its contrast.
  #renderRow(item: CommandItem, index: number): TemplateResult {
    const isActive = index === this.#activeIndex;
    const disabled = item.disabled === true;
    // The active row as on the menu, select and combobox rows: the tint is close to the list's own
    // colour in every theme, so a thin outline carries the 3:1 of WCAG 1.4.11. Forced colors override
    // the background and text colour, and the outline is a 2px `Highlight` one. The look hangs on the
    // `data-highlighted` hook (ADR-0008); the rest colours are only on the other rows, so they cannot
    // compete with it.
    const stateClass = `data-[highlighted]:bg-[color:var(--accent-soft)] data-[highlighted]:outline-solid data-[highlighted]:outline-1 data-[highlighted]:-outline-offset-1 data-[highlighted]:outline-[color:var(--focus-ring)] forced-colors:data-[highlighted]:outline-solid forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:-outline-offset-2 forced-colors:data-[highlighted]:[outline-color:Highlight] ${
      isActive ? '' : 'bg-transparent hover:bg-[color:var(--surface)]'
    }`;
    // Muted text, never opacity; forced colors drop it, so GrayText plus a shape change there.
    const textClass = disabled
      ? 'cursor-not-allowed text-[color:var(--text-muted)] forced-colors:text-[GrayText] forced-colors:line-through'
      : isActive
        ? 'text-[color:var(--accent-soft-text)]'
        : 'text-[color:var(--app-fg)]';
    return html`
      <div
        aria-rowindex=${index + 1}
        class="border-b border-[color:var(--border)] last:border-0"
        role="row"
      >
        <button
          aria-disabled=${disabled}
          aria-selected=${isActive}
          class="flex w-full items-center justify-between gap-3 border-none px-4 py-2.5 text-left font-[family-name:inherit] text-sm transition-colors ${stateClass} ${textClass}"
          ?data-disabled=${disabled}
          ?data-highlighted=${isActive}
          data-index=${index}
          id=${this.#cellId(index)}
          role="gridcell"
          tabindex="-1"
          type="button"
        >
          <span>${item.label}</span>
          <span
            class="flex items-center gap-2 text-xs ${disabled ? '' : 'text-[color:var(--text-soft)]'}"
          >
            ${
              item.shortcut
                ? html`<kbd
                    class="rounded border border-[color:var(--border)] px-1.5 py-0.5 font-mono"
                  >
                    ${item.shortcut}
                  </kbd>`
                : nothing
            }
            ${item.group ? html`<span>${item.group}</span>` : nothing}
          </span>
        </button>
      </div>
    `;
  }
}

/**
 * Render a generic command list into `host` and return its imperative handle. The primitive renders
 * directly into `host` (no wrapper node), so a host custom element composes it without changing its
 * own DOM shape; see {@link CommandElement} for the element form.
 *
 * ```ts
 * const palette = command(hostElement, {
 *   items: [{ id: 'go', label: 'Go to projects', run: () => navigate('/projects') }],
 *   label: 'Command palette',
 * });
 * palette.focus();
 * ```
 */
export function command(host: HTMLElement, configuration: CommandConfiguration): CommandHandle {
  const view = new CommandView(host, configuration);
  return {
    configure: (next: CommandConfiguration): void => view.configure(next),
    focus: (): void => view.focus(),
  };
}

/**
 * The element form of {@link command}: a custom element whose light DOM is the command list.
 * Assign {@link CommandConfiguration} to `configuration`; call {@link CommandElement.focusInput} to
 * move focus into the query field. Focus is not moved automatically: a host that opens this inside a
 * modal owns focus timing, and an always-visible instance must never steal focus on page load.
 */
export class CommandElement extends HTMLElementBase {
  #config: CommandConfiguration | null = null;
  #handle: CommandHandle | null = null;
  readonly #messages = new InstanceMessages(commandText, () => this.#configure());

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<CommandMessages> | undefined {
    return this.#messages.override;
  }

  public set messages(messages: Partial<CommandMessages> | undefined) {
    this.#messages.override = messages;
  }

  public set configuration(config: CommandConfiguration) {
    this.#config = config;
    this.#configure();
  }

  #configure(): void {
    if (this.#config === null) return;
    const config = {
      ...this.#config,
      messages: { ...this.#config.messages, ...this.messages },
    };
    if (this.#handle) this.#handle.configure(config);
    else this.#handle = command(this, config);
  }

  public get configuration(): CommandConfiguration | null {
    return this.#config;
  }

  public connectedCallback(): void {
    setDefaultDisplay(this, 'block');
    this.#messages.connect();
    upgradeProperties(this, ['messages', 'configuration']);
    this.#configure();
  }

  public disconnectedCallback(): void {
    this.#messages.disconnect();
  }

  /** Move keyboard focus into the query input. Named `focusInput` so it never shadows `HTMLElement.focus`. */
  public focusInput(): void {
    this.#handle?.focus();
  }
}

/** StateBloom's default tag for the command primitive (the `sb-*` prefix, ADR-0006 §2). */
export const COMMAND_DEFAULT_TAG = 'sb-command';

/**
 * Register {@link CommandElement} under `tag` (default {@link COMMAND_DEFAULT_TAG}). Caller-invoked
 * and tree-shake-safe (never a module-load side-effect, which would leave elements un-upgraded when
 * the module is tree-shaken), guarded + idempotent via `defineElement`, like
 * `defineCombobox`/`defineMenu`.
 *
 * `customElements.define` throws `NotSupportedError` when one constructor is registered under a
 * second tag, and `defineElement`'s guard cannot absorb that. A consumer that wants this element
 * under an app tag should pass `tag` here rather than calling `defineCommand()` twice with different
 * names.
 */
export function defineCommand(tag: `${string}-${string}` = resolveTag('command')): void {
  defineElement(tag, CommandElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-command': CommandElement;
  }
}
