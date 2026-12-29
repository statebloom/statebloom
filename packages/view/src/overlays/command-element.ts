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
//     the results; `aria-activedescendant` → the active cell) named by `aria-label=${label}`.
//     `aria-activedescendant` is absent until the user types or moves in the results, and again once
//     focus has left: with it present on focus, a screen reader says the first result and never the
//     field. The first result is highlighted all the same, and Enter activates it.
//   - The results are `role="grid"`, not `role="listbox"`, with `aria-rowcount`; each result is a
//     `role="row"` with a 1-based `aria-rowindex` wrapping a `<button role="gridcell">` carrying
//     `aria-selected`/`aria-disabled`. `command-element.a11y.test.ts` pins this.
//   - Focus never leaves the input (active-descendant, not roving tabindex). The result buttons carry
//     `tabindex="-1"`: a click still reaches them, but Tab moves from the input to the next field
//     instead of walking every result.
//
// Rules:
//   - Filtering is the `filter` option; {@link filterCommandItems}, a
//     case-insensitive substring match over `label` + `keywords`, is the default. The result is
//     memoized per (query, items, filter), so the hook must be pure in those three.
//   - At most {@link MAX_RENDERED_ROWS} rows are rendered, then one "N more" line beside the grid
//     (not a row, so the grid still owns only rows). `aria-rowcount` and the live region keep the
//     full count, and the arrow keys stay within the rendered rows.
//   - Delegated listeners on the grid serve every row (`data-index`): a click activates it, and a pointer
//     that moved over it, or pressed it, makes it active (`pointer-highlight.ts`).
//   - The `role="status"` live region stays inside the element, not in the shared announcer. Its text
//     follows the match count {@link RESULTS_ANNOUNCE_DELAY_MS} after the last change: written at once,
//     "0 results" lands under the first letter and the echo of the next ones cuts it off (#459).
//   - Row state is on the row's button as bare `data-highlighted` and `data-disabled` attributes
//     (ADR-0008), next to the shipped classes. `data-index` is the row's position for the delegated
//     handlers, not a styling hook.
import { html, nothing, type TemplateResult } from 'lit-html';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { declaredElement } from '../declared-element.js';
import { setDefaultDisplay } from '../default-display.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { eventType } from '../define-view.js';
import { declareElement } from '../element-declaration.js';
import { elementFactory } from '../element-factory.js';
import { type CommandMessages, messageSource, type MessageSource } from '../messages.js';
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
 * One row. Carries no domain concept: a display label and optional already-formatted trailing metadata.
 * What it does is the host's answer to `item-activate`. A host that needs platform-specific shortcut
 * glyphs (`⌘K` vs `Ctrl+K`) formats them before building this: the primitive never parses a shortcut
 * spec.
 */
export interface CommandItem {
  /** When `true` the row is announced via `aria-disabled` and is never activated. */
  readonly disabled?: boolean;
  /** Optional trailing secondary text (e.g. a section name), rendered after the shortcut. */
  readonly group?: string;
  /** Stable identity, for the host to tell which row was activated. The primitive does not read it. */
  readonly id: string;
  /** Extra terms the default matcher searches in addition to `label`. */
  readonly keywords?: ReadonlyArray<string>;
  /** Pre-resolved, display-ready label. */
  readonly label: string;
  /** Display-ready shortcut text, already formatted for the platform by the caller (e.g. `'⌘K'`). */
  readonly shortcut?: string;
}

/** Detail of `item-activate`: the row the user ran with Enter or a click. */
export interface CommandItemActivateDetail {
  /** Its position in `items`, whatever the query shows; -1 for one a `filter` hook made up. */
  readonly index: number;
  readonly item: CommandItem;
}

/** Detail of `query-change`. */
export interface CommandQueryChangeDetail {
  /** The text as typed. */
  readonly query: string;
}

/** Narrows the rows to those that match `query`. */
export type CommandFilter = (
  items: ReadonlyArray<CommandItem>,
  query: string
) => ReadonlyArray<CommandItem>;

/** What the markup reads. */
interface CommandViewOptions {
  readonly emptyLabel?: string | undefined;
  readonly filter?: CommandFilter | undefined;
  readonly items: ReadonlyArray<CommandItem>;
  readonly label: string;
  readonly placeholder?: string | undefined;
  readonly testId?: string | undefined; // parse-once-exempt: a test id (data-testid)
}

/** Options for {@link mountCommand}. */
export interface CommandOptions {
  /** Text shown when the query matches nothing. Default: the `empty` message. */
  readonly emptyLabel?: string;
  /**
   * The match function. Defaults to {@link filterCommandItems} (case-insensitive substring over
   * `label` + `keywords`). It must be a pure function of `items` and `query`: its result is reused
   * while the query, the `items` array and this function are all the same references.
   */
  readonly filter?: CommandFilter;
  /**
   * Prefix for the generated `id`s (`<prefix>-grid`, `<prefix>-cell-<n>`). Defaults to a
   * per-instance unique value. Must be a valid HTML id fragment. Read once.
   */
  readonly idPrefix?: string;
  /** The rows, in display order. */
  readonly items: ReadonlyArray<CommandItem>;
  /** Accessible name of the field and of the results grid (`aria-label`). */
  readonly label: string;
  /** Overrides the built-in text for this list. */
  readonly messages?: Partial<CommandMessages>;
  /** Called when the user runs a row, with Enter or a click. */
  readonly onItemActivate?: (detail: CommandItemActivateDetail) => void;
  /**
   * Called on every keystroke. A host that wants this debounced (so a registry does not recompute
   * results per character) debounces in its own callback; the rows follow each keystroke, and only
   * the spoken match count waits for a pause.
   */
  readonly onQueryChange?: (detail: CommandQueryChangeDetail) => void;
  readonly placeholder?: string;
  /** `data-testid` on the query input. */
  readonly testId?: string; // parse-once-exempt: a test id (data-testid)
}

/** The imperative surface {@link mountCommand} returns to its host. */
export interface CommandHandle {
  /** Replace the options and render again. The highlight stays on the item with the same `id`, else
   * goes to the first row.
   * Call it after a change of language too: a handle has no end, so it does not listen for one. */
  configure: (options: CommandOptions) => void;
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

/** The text the default matcher searches, built once per item: a `CommandItem` is read-only. */
const haystacks = new WeakMap<CommandItem, string>();

function haystack(item: CommandItem): string {
  let text = haystacks.get(item);
  if (text === undefined) {
    text = normalize([item.label, ...(item.keywords ?? [])].join(' '));
    haystacks.set(item, text);
  }
  return text;
}

/**
 * The default matcher: case-insensitive substring over `label` + `keywords` joined into one
 * haystack. An empty query matches everything. Pure, and returns the same item references. The
 * haystack is kept per item object, so give a changed item a new object.
 */
export function filterCommandItems(
  items: ReadonlyArray<CommandItem>,
  query: string
): ReadonlyArray<CommandItem> {
  const needle = normalize(query);
  if (!needle) return items;
  return items.filter((item) => haystack(item).includes(needle));
}

// Per-instance id fallback, so two commands on one page never collide on `aria-activedescendant`
// targets. Same approach as `combobox.ts`'s `comboboxSeq`.
let commandSeq = 0;

// The bordered box around the results grid, and around the empty message that replaces it.
const resultsBoxClass =
  'sb:max-h-64 sb:overflow-y-auto sb:rounded-control sb:border sb:border-[color:var(--sb-border)] sb:bg-[color:var(--sb-surface-muted)]';

/** What a {@link CommandView} needs from whoever shows it. */
interface CommandViewHost {
  activate(detail: CommandItemActivateDetail): void;
  /** The element the markup is rendered into. */
  readonly element: HTMLElement;
  options(): CommandViewOptions;
  queryChanged(detail: CommandQueryChangeDetail): void;
  /** Render {@link CommandView.template} now. */
  render(): void;
  text(): CommandMessages;
}

/**
 * The headless command view: owns the query and the active row, and makes the combobox/grid markup for
 * its host to render. A controller (not a base class) with two hosts: {@link CommandElement}, and
 * {@link mountCommand}, which renders into any element without a wrapper node, so that an application's
 * own palette element keeps its DOM shape.
 */
class CommandView {
  readonly #host: CommandViewHost;
  readonly #idPrefix: string;
  #query = '';
  #activeIndex = 0;
  /** Whether the user typed or moved since the field got focus: see `aria-activedescendant` above. */
  #navigated = false;
  /** The match count in the live region, and the pending change of it. */
  #announced: number;
  #statusTimer: ReturnType<typeof setTimeout> | null = null;
  // Filter memo, per (query, items, filter): the key handler, the template and `optionsChanged` all
  // ask for the matches of one keystroke.
  #memoFilter: CommandFilter | null | undefined = null;
  #memoItems: ReadonlyArray<CommandItem> | null = null;
  #memoQuery = '';
  #memoResult: ReadonlyArray<CommandItem> = [];

  public constructor(host: CommandViewHost, idPrefix = `sb-command-${(commandSeq += 1)}`) {
    this.#host = host;
    this.#idPrefix = idPrefix;
    this.#announced = this.#filtered().length;
  }

  /** The host has other rows or another filter. It renders afterwards. */
  public optionsChanged(): void {
    // The highlight follows its row, not its position, so Enter never runs a neighbour. The memo
    // still holds the rows shown so far. A row that is gone, or past the cap, leaves the first one.
    const active = this.#memoResult[this.#activeIndex]?.id;
    const count = this.#renderedCount();
    const index = this.#filtered().findIndex((item) => item.id === active);
    this.#activeIndex = index < count ? Math.max(index, 0) : 0;
    this.#scheduleStatus();
  }

  public focus(): void {
    this.#input()?.focus();
  }

  /** Say the match count once it has been the same for the delay. */
  #scheduleStatus(): void {
    if (this.#statusTimer !== null) clearTimeout(this.#statusTimer);
    this.#statusTimer = null;
    if (this.#filtered().length === this.#announced) return;
    this.#statusTimer = setTimeout(() => {
      this.#statusTimer = null;
      this.#announced = this.#filtered().length;
      this.#host.render();
    }, RESULTS_ANNOUNCE_DELAY_MS);
  }

  get #gridId(): string {
    return `${this.#idPrefix}-grid`;
  }

  #cellId(index: number): string {
    return `${this.#idPrefix}-cell-${index}`;
  }

  #input(): HTMLInputElement | null {
    return this.#host.element.querySelector<HTMLInputElement>('input[role="combobox"]');
  }

  #filtered(): ReadonlyArray<CommandItem> {
    const { filter, items } = this.#host.options();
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

  #activate(item: CommandItem): void {
    if (item.disabled === true) return;
    this.#host.activate({ index: this.#host.options().items.indexOf(item), item });
  }

  readonly #onInput = (event: Event): void => {
    // The query is not a value: a form around the list hears nothing of it.
    event.stopPropagation();
    this.#query = (event.target as HTMLInputElement).value;
    this.#activeIndex = 0;
    this.#navigated = true;
    this.#scheduleStatus();
    this.#host.render();
    this.#host.queryChanged({ query: this.#query });
  };

  readonly #onKeyDown = (event: KeyboardEvent): void => {
    // The keydown that confirms an IME composition must not move or activate the row.
    if (event.isComposing || event.keyCode === 229 || hasCommandModifier(event)) return;
    const count = this.#renderedCount();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.#step(1, count);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.#step(-1, count);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // One press acts once.
      if (event.repeat) return;
      const item = this.#activeIndex < count ? this.#filtered()[this.#activeIndex] : undefined;
      if (item) this.#activate(item);
    }
  };

  #step(delta: number, count: number): void {
    // Never below 0: on an empty list the first row stays the active one for the rows to come.
    this.#activeIndex = Math.max(clampedStep(this.#activeIndex, delta, count), 0);
    this.#navigated = true;
    this.#host.render();
    this.#scrollActiveIntoView();
  }

  readonly #onBlur = (): void => {
    if (!this.#navigated) return;
    this.#navigated = false;
    this.#host.render();
  };

  // Guard-and-call is shared with ComboboxElement via `scrollActiveIntoView`; resolving the active
  // element by cell id is what stays widget-specific. An attribute selector (rather than `#id`) so a
  // caller-supplied `idPrefix` can never produce an unparseable selector.
  #scrollActiveIntoView(): void {
    scrollActiveIntoView(
      this.#host.element.querySelector(`[id="${this.#cellId(this.#activeIndex)}"]`)
    );
  }

  readonly #onGridClick = (event: MouseEvent): void => {
    const hit = this.#itemAt(event);
    if (hit) this.#activate(hit.item);
  };

  readonly #onGridPointer = (event: PointerEvent): void => {
    const hit = isPointerAction(event) ? this.#itemAt(event) : null;
    if (hit && this.#activeIndex !== hit.index) {
      this.#activeIndex = hit.index;
      // Without focus in the field this is not yet a move the field has to report.
      this.#navigated ||= this.#input() === document.activeElement;
      this.#host.render();
    }
  };

  public template(): TemplateResult {
    const { emptyLabel, label, placeholder, testId } = this.#host.options();
    const text = this.#host.text();
    const filtered = this.#filtered();
    const rows =
      filtered.length > MAX_RENDERED_ROWS ? filtered.slice(0, MAX_RENDERED_ROWS) : filtered;
    const activeId =
      this.#navigated && rows.length > 0 ? this.#cellId(this.#activeIndex) : undefined;
    return html`
      <div class="sb:space-y-3">
        <div aria-live="polite" class=${visuallyHiddenClass()} role="status">
          ${text.results(this.#announced)}
        </div>
        <input
          aria-activedescendant=${activeId ?? nothing}
          aria-controls=${this.#gridId}
          aria-expanded=${filtered.length > 0}
          aria-haspopup="grid"
          aria-label=${label}
          autocomplete="off"
          class="sb:min-h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:w-full sb:rounded-control sb:font-[family-name:inherit] sb:border sb:border-[color:var(--sb-border-control)] sb:bg-[color:var(--sb-surface)] sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm sb:text-[color:var(--sb-app-fg)] sb:focus-visible:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-[color:var(--sb-focus-ring)]"
          data-testid=${testId ?? nothing}
          placeholder=${ifDefined(placeholder)}
          role="combobox"
          .value=${this.#query}
          @blur=${this.#onBlur}
          @change=${(event: Event): void => event.stopPropagation()}
          @input=${this.#onInput}
          @keydown=${this.#onKeyDown}
        />
        <div
          aria-label=${label}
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
            ? html`<div
                class="sb:px-4 sb:py-2 sb:text-xs sb:text-[color:var(--sb-text-soft)]"
                data-command-more
              >
                ${text.more(filtered.length - rows.length)}
              </div>`
            : nothing
        }
        ${
          // The empty message sits beside the hidden grid, not in it: a `role="grid"` may own only
          // rows, and the live region above already announces the zero count.
          filtered.length === 0
            ? html`<div
                class="${resultsBoxClass} sb:px-4 sb:py-6 sb:text-sm sb:text-[color:var(--sb-text-muted)]"
              >
                ${emptyLabel ?? text.empty}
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
    const stateClass = `sb:data-[highlighted]:bg-[color:var(--sb-accent-soft)] sb:data-[highlighted]:outline-solid sb:data-[highlighted]:outline-1 sb:data-[highlighted]:-outline-offset-1 sb:data-[highlighted]:outline-[color:var(--sb-focus-ring)] sb:forced-colors:data-[highlighted]:outline-solid sb:forced-colors:data-[highlighted]:outline-2 sb:forced-colors:data-[highlighted]:-outline-offset-2 sb:forced-colors:data-[highlighted]:[outline-color:Highlight] ${
      isActive ? '' : 'sb:bg-transparent sb:hover:bg-[color:var(--sb-surface)]'
    }`;
    // Muted text, never opacity, is close to enabled text in most themes, so a line through it too (1.4.1).
    const textClass = disabled
      ? 'sb:cursor-not-allowed sb:text-[color:var(--sb-text-muted)] sb:line-through sb:forced-colors:text-[GrayText]'
      : isActive
        ? 'sb:text-[color:var(--sb-accent-soft-text)]'
        : 'sb:text-[color:var(--sb-app-fg)]';
    return html`
      <div
        aria-rowindex=${index + 1}
        class="sb:border-b sb:border-[color:var(--sb-border)] sb:last:border-0"
        role="row"
      >
        <button
          aria-disabled=${disabled}
          aria-selected=${isActive}
          class="sb:flex sb:min-h-[var(--sb-target-min,24px)] sb:w-full sb:items-center sb:justify-between sb:gap-3 sb:border-none sb:px-4 sb:py-2.5 sb:text-left sb:font-[family-name:inherit] sb:text-sm sb:transition-colors ${stateClass} ${textClass}"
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
            class="sb:flex sb:items-center sb:gap-2 sb:text-xs ${disabled ? '' : 'sb:text-[color:var(--sb-text-soft)]'}"
          >
            ${
              item.shortcut
                ? html`<kbd
                    class="sb:rounded-[var(--sb-radius-sm)] sb:border sb:border-[color:var(--sb-border)] sb:px-1.5 sb:py-0.5 sb:font-mono"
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
 * Render a command list into `host` and return its handle, for an application element that shows the
 * list as its own content. There is no wrapper node, so the element keeps its DOM shape. In a page or a
 * template use {@link CommandElement} or {@link command}.
 *
 * ```ts
 * const palette = mountCommand(hostElement, {
 *   items: [{ id: 'projects', label: 'Go to projects' }],
 *   label: 'Command palette',
 *   onItemActivate: ({ item }) => navigate(`/${item.id}`),
 * });
 * palette.focus();
 * ```
 */
export function mountCommand(host: HTMLElement, options: CommandOptions): CommandHandle {
  let current = options;
  const view: CommandView = new CommandView(
    {
      element: host,
      activate: (detail) => current.onItemActivate?.(detail),
      options: () => current,
      queryChanged: (detail) => current.onQueryChange?.(detail),
      render: () => void render(view.template(), host),
      text: () => untrack(() => commandText.read(current.messages)),
    },
    options.idPrefix
  );
  render(view.template(), host);
  return {
    configure: (next: CommandOptions): void => {
      current = next;
      view.optionsChanged();
      render(view.template(), host);
    },
    focus: (): void => view.focus(),
  };
}

/** What `<sb-command>` and `command()` take. */
export const commandDeclaration = /* @__PURE__ */ declareElement({
  props: {
    /** Accessible name of the field and of the results. */
    label: { type: 'string' },
    placeholder: { type: 'string' },
    /** Shown when the query matches nothing. Default: the `empty` message. */
    emptyLabel: { type: 'string' },
  },
  properties: {
    /** The rows, in display order. */
    items: undefined as ReadonlyArray<CommandItem> | undefined,
    /** The match function, in place of a case-insensitive search in `label` and `keywords`. It must be
     * pure: its result is reused while the query, `items` and the function stay the same. */
    filter: undefined as CommandFilter | undefined,
  },
  events: {
    /** The user typed in the field. The rows follow by themselves. */
    'query-change': eventType<CommandQueryChangeDetail>(),
    /** The user ran a row, with Enter or a click. */
    'item-activate': eventType<CommandItemActivateDetail>(),
  },
  messages: commandText,
  required: ['label', 'items'],
  control: { rendered: 'input[role="combobox"]' },
});

const NO_ITEMS: ReadonlyArray<CommandItem> = [];

/**
 * `<sb-command>`: a field that filters a list of commands. Set `items` as a property, and listen for
 * `item-activate` to run what the user chose.
 *
 * Focus is not moved automatically: a host that opens this inside a modal owns focus timing, and an
 * always-visible instance must never steal focus on page load.
 */
export class CommandElement extends /* @__PURE__ */ declaredElement(commandDeclaration) {
  #view: CommandView | undefined;

  public override connectedCallback(): void {
    setDefaultDisplay(this, 'block');
    super.connectedCallback();
  }

  /** Move keyboard focus into the query input, as `focus()` does. */
  public focusInput(): void {
    this.focus();
  }

  protected override optionChanged(name: string): void {
    if (name === 'items' || name === 'filter') this.#view?.optionsChanged();
  }

  protected override template(): TemplateResult {
    this.#view ??= new CommandView({
      element: this,
      activate: (detail) => this.emit('item-activate', detail),
      options: () => ({
        emptyLabel: this.emptyLabel,
        filter: this.filter,
        items: this.items ?? NO_ITEMS,
        label: this.label ?? '',
        placeholder: this.placeholder,
        testId: this.testId,
      }),
      queryChanged: (detail) => this.emit('query-change', detail),
      render: () => {
        this.requestUpdate();
        this.flushUpdate();
      },
      text: () => this.text,
    });
    return this.#view.template();
  }
}

/**
 * `<sb-command>` for a lit template:
 *
 * ```ts
 * command({ items: COMMANDS, label: 'Commands', onItemActivate: ({ item }) => run(item.id) });
 * ```
 */
export const command = /* @__PURE__ */ elementFactory(CommandElement, 'command');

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

declare module '../element.js' {
  interface ItemActivateDetails {
    readonly command: CommandItemActivateDetail;
  }
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementEventMap {
    'query-change': CustomEvent<CommandQueryChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-command': CommandElement;
  }
}
