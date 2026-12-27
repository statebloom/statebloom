// Headless Combobox / searchable-select shell. Like a form input it is stateful (query + open +
// active option), so, per D2, it is a real custom element rather than a template function. It carries
// no domain concept: it takes a flat `{ value, label, disabled? }[]` and commits a selected `value` string.
// Registration is the caller-invoked {@link defineCombobox} helper, never a module-load side-effect
// (which would defeat tree-shaking).
//
// WAI-ARIA APG "Combobox" (list autocomplete, `aria-autocomplete="list"`): a text `<input
// role="combobox">` owns focus throughout; the filtered options live in a sibling `role="listbox"`;
// the active option is tracked with `aria-activedescendant` (not roving tabindex: focus never leaves
// the input, which is what lets the user keep typing). A click on the field opens the list; the button
// inside it, outside the Tab order, opens and closes it. Until the user edits the text, the list shows
// every option, and opening it highlights the current one. Keyboard: ArrowDown/Up move the active option
// (opening the list if closed), Enter selects the active option, Escape closes. Home and End are not
// handled: in a text field they move the caret, and the list is open whenever the user is typing
// (APG "Editable Combobox With List Autocomplete"). A disabled option can be highlighted and is never
// selected: Enter and a click leave the list open, Tab and Alt+ArrowUp close it. Positioning is delegated to the owned
// AnchorController (D6, flip/shift/scroll-reposition); the form value goes through `ElementInternals`
// with the members of a native control (`forms/form-control.ts`), and the text field has no name; state is exposed via the ADR-0008 seams
// (`data-state` on the listbox, `data-highlighted` / `data-selected` / `data-disabled` on options) so
// the appearance is entirely the consumer's.
import { html, nothing, type TemplateResult } from 'lit-html';
import { ifDefined } from 'lit-html/directives/if-defined.js';
import { cx } from '../cx.js';
import { render } from '../render.js';
import { AnchorController } from '../anchor-controller.js';
import { setDefaultDisplay } from '../default-display.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { upgradeProperties } from '../upgrade-properties.js';
import { HTMLElementBase } from '../html-element-base.js';
import { hasCommandModifier, isListAltArrow } from '../modifier-keys.js';
import {
  clampedStep,
  RESULTS_ANNOUNCE_DELAY_MS,
  scrollActiveIntoView,
} from './list-active-index.js';
import {
  type ConfiguredControl,
  type ConstraintViolation,
  formControl,
  type FormSubmission,
} from '../forms/form-control.js';
import { formMessageSource } from '../forms/form-text.js';
import {
  type ComboboxMessages,
  type ControlMessages,
  InstanceMessages,
  messageSource,
  type MessageSource,
} from '../messages.js';
import type { Dispose } from '../signals.js';
import { listenOutsidePointer } from './popover-visibility.js';
import { reportChoice } from '../forms/value-events.js';
import { visuallyHiddenClass } from '../visually-hidden.js';

/** One selectable option: the value committed on selection, and the label shown/matched against the query. */
export interface ComboboxOption {
  /** The arrow keys still highlight a disabled option, but nothing selects it. */
  readonly disabled?: boolean;
  readonly label: string;
  readonly value: string;
}

/** The `configuration` object a caller assigns to {@link ComboboxElement}: its option list, current
 * (controlled) value, label, and the `onChange` callback fired when the selection commits. */
export interface ComboboxConfiguration {
  /** Escape-hatch extra classes on the `<input>`, appended after the primitive's own. */
  readonly class?: string;
  readonly disabled?: boolean;
  /** Visually hides the label (`sr-only`) while keeping it in the accessibility tree, for dense
   * inline/toolbar layouts where a visible label would crowd the row. */
  readonly hideLabel?: boolean;
  /** Required accessible label, rendered as an associated `<label>`. */
  readonly label: string;
  /** Form field name. The committed option `value` (never the visible label or an in-progress query)
   * is submitted under it. A non-empty `name` attribute on the tag takes precedence; without one this
   * name is copied there. */
  readonly name?: string;
  /** Text shown, and spoken, when nothing matches the query. Default: the `empty` message. */
  readonly noMatchLabel?: string;
  /** Called with the chosen option's `value` when the user chooses it. */
  readonly onChange?: (value: string) => void;
  readonly options: readonly ComboboxOption[];
  readonly placeholder?: string;
  readonly testId?: string;
  /** The currently-selected option value (controlled). */
  readonly value?: string;
}

// SC 1.4.12 Text Spacing (AA): a fixed `h-10`, for the same reason as
// `packages/view/src/forms/form-associated-element.ts`'s `formClasses.input` (same shared-class
// family): this sizes a native `<input role="combobox">`, which never wraps its own value, so a
// taller SC 1.4.12 line box has nothing to vertically clip.
const inputBase =
  'font-[family-name:inherit] flex h-10 w-full rounded-control border border-border-control bg-surface px-3 py-2 text-base md:text-sm text-app-fg placeholder:text-text-soft focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';
// The toggle button lies over the end of the input, which keeps that much padding free. It follows the
// input in the row, so it stays at the input's end when `class` makes the input narrower. The arrow is
// drawn with borders, like the option's check mark, so forced colors keep it.
const toggleBase =
  "-ms-10 flex w-10 shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-text-muted before:block before:size-2 before:-translate-y-0.5 before:rotate-45 before:border-r-2 before:border-b-2 before:border-current before:content-[''] disabled:cursor-not-allowed disabled:opacity-50";
const listboxBase =
  'z-overlay max-h-60 overflow-auto rounded-control border border-border bg-surface py-1 text-sm shadow-overlay';
// The selected option has a check mark, drawn as in `selectItemClass` (`@statebloom/ui/select`): a
// medium weight alone looks like the regular one in a font without it, and forced colors leave
// nothing else. Every row keeps the space, so the labels line up. The highlighted row's tint is close
// to the list's surface in every theme; the thin outline is what has 3:1 (WCAG 1.4.11).
const optionBase =
  "flex cursor-pointer items-center gap-2 px-3 py-2 text-app-fg transition-colors duration-fast ease-standard before:block before:h-2.5 before:w-1.5 before:shrink-0 before:-translate-y-0.5 before:rotate-45 before:content-[''] data-[highlighted]:bg-accent-soft data-[highlighted]:text-accent-soft-text data-[highlighted]:outline-solid data-[highlighted]:outline-1 data-[highlighted]:-outline-offset-1 data-[highlighted]:outline-focus-ring data-[selected]:font-medium data-[selected]:before:border-r-2 data-[selected]:before:border-b-2 data-[selected]:before:border-current forced-colors:data-[highlighted]:outline-solid forced-colors:data-[highlighted]:outline-2 forced-colors:data-[highlighted]:-outline-offset-2 forced-colors:data-[highlighted]:[outline-color:Highlight] data-[disabled]:cursor-not-allowed data-[disabled]:text-text-muted data-[disabled]:data-[highlighted]:bg-surface-muted data-[disabled]:data-[highlighted]:text-text-muted forced-colors:data-[disabled]:text-[GrayText]";

// ── Scope compared with reference implementations ─────────────────────────────────────────────────
// Compared against Base UI's, Zag.js's, and Ark UI's combobox implementations (all MIT-licensed;
// only the interaction shape was studied, no source copied):
//
//   [1] Scroll-into-view for the active option: implemented (#scrollActiveIntoView, called from
//       #openList). On a long filtered list keyboard nav could otherwise move the highlight off-screen
//       with no visual feedback.
//   [2] Blur / unmatched-query reconciliation: implemented (#onBlur → #reconcileQuery). On focus-out
//       the query is restored to the selected option's label, or cleared when nothing is selected.
//   [3] Multi-select (`multiple`/chips): not supported. Every consumer commits exactly one `value: string`.
//   [4] Async/remote data source: not supported. Every consumer builds `options` synchronously.
//   [5] Grouping/sections: not supported. Consumer option sets are flat.
//   [6] Virtualization: not supported. At most {@link MAX_RENDERED_OPTIONS} matches are rendered, then
//       one "N more" row that is not an option; typing narrows the list. The filter result is
//       memoized per (query, options identity) and a single delegated `click` handler serves every
//       option, so a keystroke over thousands of options filters once and binds no per-option
//       closures. Keyboard navigation stays within the rendered options; the announced count is the
//       full match count.
//   [7] `allowCustomValue`/freeSolo: not supported. Every consumer picks from an existing set.
//   [8] Explicit clear affordance: not supported; blur reconciliation restores a clean state.
//   [9] `aria-autocomplete="list"` (manual selection) is deliberate. Typing filters and highlights the
//       first match but never auto-commits until the user explicitly selects.

/** Most options rendered at once. The rows after it collapse into one "N more" row. */
const MAX_RENDERED_OPTIONS = 100;

const NO_OPTIONS: readonly ComboboxOption[] = [];

const comboboxText: MessageSource<ComboboxMessages & ControlMessages> =
  /* @__PURE__ */ messageSource(
    {
      combobox: {
        empty: 'No matches',
        more: (count) => `${count} more`,
        results: (count) => (count === 1 ? '1 result' : `${count} results`),
      },
    },
    formMessageSource
  );

const stopEvent = (event: Event): void => event.stopPropagation();

let comboboxSeq = 0;

/** The combobox element: a text input filtering a listbox of `ComboboxConfiguration.options`, which
 * commits the chosen option's `value`. Register it with {@link defineCombobox}. */
export class ComboboxElement extends /* @__PURE__ */ formControl(HTMLElementBase) {
  /** Observed so that a host's `name` or `required` written later takes effect at once. */
  public static readonly observedAttributes: readonly string[] = ['name', 'required'];

  readonly #baseId = `sb-combobox-${(comboboxSeq += 1)}`;
  readonly #messages = new InstanceMessages(comboboxText, () => {
    if (this.#config === null) return;
    if (this.#status !== '') this.#scheduleStatus();
    this.#renderView();
  });
  #config: ComboboxConfiguration | null = null;
  #query = '';
  /** Whether the user has edited the text since it last named the selection: only then it filters. */
  #edited = false;
  #open = false;
  #disposeOutside: Dispose | null = null;
  /** Index into the *filtered* option list; -1 when nothing is active. */
  #activeIndex = -1;
  #value = '';
  /** What a form reset restores: the first configured value until a host writes a default. */
  #default: string | undefined;
  /** Whether the value was written, chosen or restored since it last showed the default. */
  #changed = false;
  /** The text of the live region: empty until the debounce settles, and again once the list closes. */
  #status = '';
  #statusTimer: ReturnType<typeof setTimeout> | null = null;
  // Filter memo: one keystroke asks for the matches from the key handler, the template and the
  // status timer, so the result is kept per (query, options identity). `options` is readonly, so an
  // in-place edit is not a supported way to change it; assign a new array.
  #filterOptions: readonly ComboboxOption[] | null = null;
  #filterQuery = '';
  #filterResult: readonly ComboboxOption[] = [];
  #lowerLabels: readonly string[] = [];
  #lowerLabelsFor: readonly ComboboxOption[] | null = null;

  readonly #anchor = new AnchorController(null, {
    floating: () => this.querySelector<HTMLElement>('[data-combobox-listbox]'),
    offset: 4,
    placement: 'bottom-start',
    reference: () => this.querySelector<HTMLElement>('[data-combobox-input]'),
  });

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<ComboboxMessages & ControlMessages> | undefined {
    return this.#messages.override;
  }

  public set messages(messages: Partial<ComboboxMessages & ControlMessages> | undefined) {
    this.#messages.override = messages;
  }

  /** The value of the selected option, or `''` for none. Writing it selects that option, drops text
   * the user was typing and leaves {@link defaultValue} alone. */
  public get value(): string {
    return this.#value;
  }

  public set value(value: string) {
    this.#changed = true;
    this.#show(String(value ?? ''));
  }

  /** What a form reset restores, and what shows until something changes the value. */
  public get defaultValue(): string {
    return this.#default ?? '';
  }

  public set defaultValue(value: string) {
    this.#default = String(value ?? '');
    if (!this.#changed) this.#show(this.#default);
  }

  /** Select `value` outside a user gesture. The text field is written directly as well: a form reset
   * has already blanked it, and lit skips a field whose bound value did not change. */
  #show(value: string): void {
    this.#value = value;
    if (this.#config === null) return;
    this.#closeList();
    this.#query = this.#selectedLabel();
    this.#edited = false;
    this.#renderView();
    const input = this.querySelector<HTMLInputElement>('[data-combobox-input]');
    if (input !== null && input.value !== this.#query) input.value = this.#query;
  }

  /** The label of the selected option, or `''`. */
  #selectedLabel(): string {
    return this.#config?.options.find((option) => option.value === this.#value)?.label ?? '';
  }

  public set configuration(config: ComboboxConfiguration) {
    const previous = this.#config;
    const previousLabel = previous?.options.find((o) => o.value === this.#value)?.label ?? null;
    const previousValue = this.#value;
    const highlighted = this.#filtered()[this.#activeIndex]?.value;
    this.#config = config;
    if (config.value !== undefined) {
      if (previous !== null && config.value !== this.#value) this.#changed = true;
      this.#value = config.value;
    }
    if (previous === null) this.#default ??= config.value ?? '';
    // A control disabled while its list is open must not keep an interactive list.
    if (this.#isInert()) this.#closeList();
    // Reflect the controlled selection into the query when it changes externally (including to
    // empty/unmatched, or when the selected option disappears), but leave an in-progress search query
    // alone on unrelated configuration updates.
    const selected = config.options.find((option) => option.value === this.#value);
    if (
      previous === null ||
      this.#value !== previousValue ||
      (selected?.label ?? null) !== previousLabel
    ) {
      this.#query = selected ? selected.label : '';
      this.#edited = false;
    }
    // The highlight follows its option, not its position, so Enter never commits a neighbour. A new
    // value takes the highlight to itself.
    if (this.#open) {
      this.#activeIndex = this.#indexOf(this.#value === previousValue ? highlighted : this.#value);
    }
    this.#renderView();
    const pending = this.takePendingState();
    if (pending !== null) this.restoreFormState(pending.state);
  }

  public get configuration(): ComboboxConfiguration | null {
    return this.#config;
  }

  public attributeChangedCallback(name: string): void {
    if ((name !== 'name' || this.hostWroteName()) && this.#config) this.#renderView();
  }

  /** Whether the user can do nothing here. */
  #isInert(): boolean {
    return this.#config?.disabled === true || this.isDisabled();
  }

  protected override configuredControl(): ConfiguredControl {
    return this.#config ?? {};
  }

  protected override get formReady(): boolean {
    return this.#config !== null;
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.querySelector<HTMLElement>('[data-combobox-input]');
  }

  protected override formSubmission(): FormSubmission {
    if (this.#config === null) return { state: null, value: null };
    this.submitName();
    return { state: this.#value, value: this.#isInert() ? null : this.#value };
  }

  protected override formViolation(): ConstraintViolation | null {
    return this.#config === null || this.#value !== ''
      ? null
      : this.missingValue(this.#config.label, this.#messages.text);
  }

  protected override formDisabledChanged(): void {
    if (this.#config === null) return;
    if (this.#isInert()) this.#closeList();
    this.#renderView();
  }

  protected override resetFormValue(): void {
    this.value = this.defaultValue;
    this.#changed = false;
  }

  protected override restoreFormState(state: string | null): void {
    if (state !== null) this.value = state;
  }

  public connectedCallback(): void {
    setDefaultDisplay(this, 'block');
    this.#messages.connect();
    upgradeProperties(this, ['messages', 'configuration']);
    this.upgradeFormProperties();
    if (this.#config) this.#renderView();
  }

  public disconnectedCallback(): void {
    this.#messages.disconnect();
    // Come back closed, like the menus (which re-init closed on connect). Left `true`, `#open` would
    // make the next `#openList` skip reinstalling the outside listener disposed below, so the list
    // could no longer be dismissed by an outside press. `connectedCallback` re-renders closed.
    this.#open = false;
    this.#activeIndex = -1;
    // WebKit sends no `blur` when a focused field is removed, so text being edited is settled here.
    this.#edited = false;
    this.#query = this.#selectedLabel();
    this.#cancelStatus();
    this.#disposeOutside?.();
    this.#disposeOutside = null;
    this.#anchor.stop();
  }

  /** Speak the match count once the user pauses: the live region is always in the DOM, and only its
   * text changes, which is what a screen reader announces (SC 4.1.3). Reset on every call so a burst
   * of keystrokes is one announcement of the final count. */
  #scheduleStatus(): void {
    this.#cancelStatus();
    this.#statusTimer = setTimeout(() => {
      this.#statusTimer = null;
      const config = this.#config;
      if (!config || !this.#open) return;
      const count = this.#filtered().length;
      const { text } = this.#messages;
      this.#status = count === 0 ? (config.noMatchLabel ?? text.empty) : text.results(count);
      this.#renderView();
    }, RESULTS_ANNOUNCE_DELAY_MS);
  }

  #cancelStatus(): void {
    if (this.#statusTimer !== null) clearTimeout(this.#statusTimer);
    this.#statusTimer = null;
    this.#status = '';
  }

  /** Options whose label contains what the user typed (case-insensitive). An empty query, or a field
   * the user has not edited, shows all. Memoized per (query, options identity); never mutate the result. */
  #filtered(): readonly ComboboxOption[] {
    const config = this.#config;
    if (!config) return [];
    const query = this.#edited ? this.#query.trim().toLowerCase() : '';
    const { options } = config;
    if (this.#filterOptions === options && this.#filterQuery === query) return this.#filterResult;
    let result = options;
    if (query !== '') {
      // Lowercase each label once per options array, not once per keystroke.
      if (this.#lowerLabelsFor !== options) {
        this.#lowerLabels = options.map((option) => option.label.toLowerCase());
        this.#lowerLabelsFor = options;
      }
      const labels = this.#lowerLabels;
      result = options.filter((_, index) => labels[index]!.includes(query));
    }
    this.#filterOptions = options;
    this.#filterQuery = query;
    this.#filterResult = result;
    return result;
  }

  /** The matches that are rendered, and navigable, for `filtered`. */
  #renderedCount(filtered: readonly ComboboxOption[]): number {
    return Math.min(filtered.length, MAX_RENDERED_OPTIONS);
  }

  /** The index of the rendered match with `value`: -1 when it is not rendered, `fallback` when
   * nothing matches it. */
  #indexOf(value: string | undefined, fallback = -1): number {
    const index = this.#filtered().findIndex((option) => option.value === value);
    if (index < 0) return fallback;
    return index < MAX_RENDERED_OPTIONS ? index : -1;
  }

  /** The index to highlight on opening: the selection an unedited field shows, else `fallback`. */
  #currentIndex(fallback: number): number {
    return this.#edited ? fallback : this.#indexOf(this.#value, fallback);
  }

  #openList(activeIndex: number): void {
    if (this.#isInert()) return;
    if (!this.#open) {
      this.#open = true;
      this.#disposeOutside ??= listenOutsidePointer(
        (target) => this.contains(target),
        () => this.#closeList()
      );
      // Subscribe positioning once per closed→open transition, not on every highlight move.
      this.#activeIndex = activeIndex;
      this.#scheduleStatus();
      this.#renderView();
      // Out of flow before the first measurement, with no stylesheet needed: measured in flow, the
      // listbox is as wide as its container and the first placement is computed from that width.
      // CSSOM writes, never a `style` attribute, which a strict `style-src` CSP blocks.
      const listbox = this.querySelector<HTMLElement>('[data-combobox-listbox]');
      if (listbox) {
        listbox.style.position = 'fixed';
        listbox.style.margin = '0';
      }
      this.#anchor.start();
      this.#scrollActiveIntoView();
      return;
    }
    this.#activeIndex = activeIndex;
    this.#renderView();
    this.#scrollActiveIntoView();
  }

  /** Keep the keyboard-highlighted option within the scrollable listbox viewport as nav moves it
   * (item [1] above). */
  #scrollActiveIntoView(): void {
    if (!this.#open || this.#activeIndex < 0) return;
    scrollActiveIntoView(
      this.querySelector<HTMLElement>('[data-combobox-listbox] [data-highlighted]')
    );
  }

  #closeList(): void {
    if (!this.#open) return;
    this.#open = false;
    this.#activeIndex = -1;
    this.#cancelStatus();
    this.#disposeOutside?.();
    this.#disposeOutside = null;
    this.#anchor.stop();
    this.#renderView();
  }

  #selectOption(option: ComboboxOption): void {
    if (this.#isInert() || option.disabled === true) return;
    const changed = option.value !== this.#value;
    this.#value = option.value;
    this.#changed = true;
    this.#query = option.label;
    this.#edited = false;
    this.#closeList();
    this.#renderView();
    const report = (): void => this.#config?.onChange?.(option.value);
    if (changed) reportChoice(this, report);
    else report();
    this.querySelector<HTMLInputElement>('[data-combobox-input]')?.focus();
  }

  /** Restore the input text to a valid state: the selected option's label, or empty when nothing is
   * selected (item [2] above). Called on focus-out so a dangling unmatched query never lingers. */
  #reconcileQuery(): void {
    if (!this.#config) return;
    const resolved = this.#selectedLabel();
    this.#edited = false;
    if (this.#query === resolved) return;
    this.#query = resolved;
    this.#renderView();
  }

  /** Whether the filled field has had the focus, or a press on it is about to give it. */
  #visited = false;

  /**
   * On the first focus of a filled field, writes its value again (#470). When a script or the label
   * gives the focus, WebKit puts the caret back without saying that this came with the focus, and
   * VoiceOver says "Berlin" over the label. After the rewrite it reads the whole field. This event
   * comes before WebKit restores the selection, so there the field reports none yet; an engine that
   * has already placed the caret after the text is left alone. An `autofocus` field has no such
   * problem: its caret is placed by the browser's own focusing steps. A focus while the field was empty
   * does not count: once it is filled, the label is cut off as on a first focus.
   */
  readonly #onFocus = (event: FocusEvent): void => {
    const input = event.currentTarget as HTMLInputElement;
    const { autofocus, selectionEnd, value } = input;
    if (this.#visited || value === '') return;
    this.#visited = true;
    if (autofocus || selectionEnd !== 0) return;
    input.value = '';
    input.value = value;
  };

  /** A press places the caret itself. */
  readonly #onMousedown = (): void => {
    this.#visited = true;
  };

  /** Leaving the field, or the button a screen reader can focus. The list is kept out of the Tab order
   * because an engine makes a scrolling list a Tab stop by itself. */
  readonly #onBlur = (event: FocusEvent): void => {
    // A blur that hands focus to a node still inside this element (e.g. interacting with the listbox)
    // is not a real focus-out: leave the open list and in-progress query alone.
    const next = event.relatedTarget as Node | null;
    if (next && this.contains(next)) return;
    this.#closeList();
    this.#reconcileQuery();
  };

  /** Removing a focused list blurs it too, in some engines, in the middle of the render that closes
   * it: only a blur of an open list is a focus-out. */
  readonly #onListBlur = (event: FocusEvent): void => {
    if (this.#open) this.#onBlur(event);
  };

  readonly #onInput = (event: Event): void => {
    // Typing filters. The element reports when the value changes, which is on a choice.
    event.stopPropagation();
    this.#query = (event.currentTarget as HTMLInputElement).value;
    this.#edited = true;
    // Typing (re)opens the list; highlight the first match, or nothing when there are none.
    const hasMatches = this.#filtered().length > 0;
    this.#openList(hasMatches ? 0 : -1);
    this.#scheduleStatus();
  };

  /** A click on the field, also the one a click on its label makes. An open list is left as it is. */
  readonly #onClick = (): void => {
    if (!this.#open) this.#openList(this.#currentIndex(-1));
  };

  readonly #onToggleClick = (): void => {
    this.querySelector<HTMLInputElement>('[data-combobox-input]')?.focus();
    if (this.#open) this.#closeList();
    else this.#openList(this.#currentIndex(-1));
  };

  // Option `<li>`s are not focusable, so a `mousedown` on one would otherwise move focus away from
  // the input (`relatedTarget: null`), and `#onBlur` treats that as a genuine focus-out: closing the
  // list and reconciling the query synchronously, which tears the `<ul>` out of the DOM before
  // `mouseup`/`click` fires. Calling `preventDefault()` on the listbox's `mousedown` stops the
  // browser from moving focus at all, so no blur fires and the subsequent `click` still reaches
  // `#onListClick` (`preventDefault` on `mousedown` does not suppress `click`). `mousedown` (not
  // `pointerdown`) because its default action is what moves focus, and preventing it here doesn't
  // interfere with touch-scrolling a long listbox. The toggle button uses it too: the arrow keys work
  // only on the input, and a blur would close the list before the button's `click` toggles it.
  readonly #keepFocus = (event: MouseEvent): void => event.preventDefault();

  /** One delegated handler for every option: the option's position is its `data-index`. */
  readonly #onListClick = (event: MouseEvent): void => {
    const list = event.currentTarget as HTMLElement;
    const row = (event.target as Element).closest('[data-index]');
    // A `data-index` on an ancestor of the listbox (a virtual-list row) is not one of our options.
    if (!row || !list.contains(row)) return;
    const filtered = this.#filtered();
    const index = Number(row.getAttribute('data-index'));
    const option = index < this.#renderedCount(filtered) ? filtered[index] : undefined;
    if (option) this.#selectOption(option);
  };

  readonly #onKeydown = (event: KeyboardEvent): void => {
    // The Enter/Arrow keydown that drives an IME composition is not a command to the list.
    if (event.isComposing || event.keyCode === 229) return;
    if (hasCommandModifier(event) && !isListAltArrow(event, this.#open)) return;
    const filtered = this.#filtered();
    const count = this.#renderedCount(filtered);
    // Only a rendered option: a configuration update can leave the index past the cap.
    const active = this.#activeIndex < count ? filtered[this.#activeIndex] : undefined;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!this.#open) {
          this.#openList(this.#currentIndex(count > 0 ? 0 : -1));
        } else {
          this.#openList(clampedStep(this.#activeIndex, 1, count));
        }
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!this.#open) {
          this.#openList(this.#currentIndex(count - 1));
        } else if (event.altKey) {
          if (active) this.#selectOption(active);
          // A disabled option is refused above, and this key closes regardless.
          this.#closeList();
        } else {
          this.#openList(clampedStep(this.#activeIndex, -1, count));
        }
        break;
      case 'Enter': {
        if (this.#open && active) {
          event.preventDefault();
          this.#selectOption(active);
        }
        break;
      }
      case 'Escape':
        if (this.#open) {
          event.preventDefault();
          this.#closeList();
        }
        break;
      default:
        break;
    }
  };

  #template(): TemplateResult {
    const config = this.#config;
    if (!config) return html`${nothing}`;
    // A closed list renders no options, so it does not filter.
    const filtered = this.#open ? this.#filtered() : NO_OPTIONS;
    const capped = filtered.length > MAX_RENDERED_OPTIONS;
    const visible = capped ? filtered.slice(0, MAX_RENDERED_OPTIONS) : filtered;
    const listboxId = `${this.#baseId}-listbox`;
    // Only an index that names a rendered option: ArrowUp on an empty list steps from -1 to 0, and a
    // `configuration` update can shrink the list under a stale index; either would point at no element.
    const activeId =
      this.#open && this.#activeIndex >= 0 && this.#activeIndex < visible.length
        ? `${this.#baseId}-opt-${this.#activeIndex}`
        : nothing;
    const disabled = this.#isInert();
    const required = this.required;

    return html`
      <label
        class=${cx(config.hideLabel ? visuallyHiddenClass() : 'text-sm font-semibold text-app-fg')}
        for=${this.#baseId}
      >
        ${config.label}${required ? html`<span aria-hidden="true"> *</span>` : nothing}
      </label>
      <div class="flex">
        <input
          aria-activedescendant=${activeId}
          aria-autocomplete="list"
          aria-controls=${listboxId}
          aria-expanded=${this.#open ? 'true' : 'false'}
          aria-haspopup="listbox"
          aria-required=${ifDefined(required ? 'true' : undefined)}
          autocomplete="off"
          class=${cx(inputBase, 'min-w-0 pe-10', config.class)}
          data-combobox-input
          data-testid=${config.testId ?? nothing}
          ?disabled=${disabled}
          id=${this.#baseId}
          placeholder=${ifDefined(config.placeholder)}
          role="combobox"
          type="text"
          .value=${this.#query}
          @blur=${this.#onBlur}
          @change=${stopEvent}
          @click=${this.#onClick}
          @focus=${this.#onFocus}
          @input=${this.#onInput}
          @keydown=${this.#onKeydown}
          @mousedown=${this.#onMousedown}
        />
        <button
          aria-controls=${listboxId}
          aria-expanded=${this.#open ? 'true' : 'false'}
          aria-label=${config.label}
          class=${toggleBase}
          data-combobox-toggle
          ?disabled=${disabled}
          tabindex="-1"
          type="button"
          @blur=${this.#onBlur}
          @click=${this.#onToggleClick}
          @mousedown=${this.#keepFocus}
        ></button>
      </div>
      <div aria-live="polite" class=${visuallyHiddenClass()} data-combobox-status role="status">
        ${this.#status}
      </div>
      ${
        this.#open
          ? html`<ul
              aria-label=${config.label}
              class=${listboxBase}
              data-combobox-listbox
              data-state="open"
              id=${listboxId}
              role="listbox"
              tabindex="-1"
              @blur=${this.#onListBlur}
              @click=${this.#onListClick}
              @mousedown=${this.#keepFocus}
            >
              ${
                filtered.length === 0
                  ? // Hidden from assistive technology: a listbox may hold only options, and the live
                    // region says the same.
                    html`<li aria-hidden="true" class="px-3 py-2 text-text-soft">
                      ${config.noMatchLabel ?? this.#messages.text.empty}
                    </li>`
                  : visible.map((option, index) => {
                      const isActive = index === this.#activeIndex;
                      const isSelected = option.value === this.#value;
                      return html`<li
                        aria-disabled=${ifDefined(option.disabled ? 'true' : undefined)}
                        aria-posinset=${capped ? index + 1 : nothing}
                        aria-selected=${isSelected ? 'true' : 'false'}
                        aria-setsize=${capped ? filtered.length : nothing}
                        class=${optionBase}
                        data-index=${index}
                        ?data-disabled=${option.disabled}
                        ?data-highlighted=${isActive}
                        ?data-selected=${isSelected}
                        id=${`${this.#baseId}-opt-${index}`}
                        role="option"
                      >
                        ${option.label}
                      </li>`;
                    })
              }
              ${
                capped
                  ? html`<li
                      class="px-3 py-2 text-text-soft"
                      data-combobox-more
                      role="presentation"
                    >
                      ${this.#messages.text.more(filtered.length - visible.length)}
                    </li>`
                  : nothing
              }
            </ul>`
          : nothing
      }
    `;
  }

  #renderView(): void {
    render(this.#template(), this);
    this.syncForm();
    if (!this.#wrapperBuilt) this.#buildWrapper();
  }

  #wrapperBuilt = false;

  /**
   * Has WebKit build the wrapper around the text of a filled field before its first focus, as
   * `sb-input` does (#467). For a field that Safari can fill by itself, such as a city, it otherwise
   * builds it for its AutoFill button once the field has the focus, and selects the text again:
   * VoiceOver says "Berlin selected" over the label. A `list` that names nothing builds the wrapper,
   * which stays. Not while the field has the focus, where it would select again too, and not over a
   * `list` the app set on the field.
   */
  #buildWrapper(): void {
    const input = this.querySelector<HTMLInputElement>('[data-combobox-input]');
    if (!input?.value || input.matches(':focus') || input.hasAttribute('list')) return;
    this.#wrapperBuilt = true;
    input.setAttribute('list', 'none');
    input.removeAttribute('list');
  }
}

/** StateBloom's default tag for the combobox (the `sb-*` prefix, ADR-0006 §2). A host registers
 * under another tag by passing it to {@link defineCombobox}. */
export const COMBOBOX_DEFAULT_TAG = 'sb-combobox';

/**
 * Register {@link ComboboxElement} under `tag` (default {@link COMBOBOX_DEFAULT_TAG}).
 * Caller-invoked, so importing the module has no registration side-effect and stays
 * tree-shake-safe. Guarded + idempotent via `defineElement`.
 */
export function defineCombobox(tag: `${string}-${string}` = resolveTag('combobox')): void {
  defineElement(tag, ComboboxElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-combobox': ComboboxElement;
  }
}
