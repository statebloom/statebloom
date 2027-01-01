// Headless Combobox / searchable-select shell, `<sb-combobox>`. Like a form input it is stateful (query +
// open + active option), so, per D2, it is a real custom element, and `combobox()` returns its tag. It
// carries no domain concept: it takes a flat `{ value, label, disabled? }[]` as `options` and commits a
// selected `value` string. It has the attribute form only (ADR-0041 §4): no native control holds the same value.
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
import { AnchorController } from '../anchor-controller.js';
import { declaredElement } from '../declared-element.js';
import { setDefaultDisplay } from '../default-display.js';
import { defineElement, tag as resolveTag } from '../define-element.js';
import { declareElement } from '../element-declaration.js';
import { elementFactory } from '../element-factory.js';
import { hasCommandModifier, isListAltArrow } from '../modifier-keys.js';
import {
  clampedStep,
  RESULTS_ANNOUNCE_DELAY_MS,
  scrollActiveIntoView,
} from './list-active-index.js';
import {
  type ConstraintViolation,
  formControl,
  type FormSubmission,
} from '../forms/form-control.js';
import { formMessageSource } from '../forms/form-text.js';
import {
  type ComboboxMessages,
  type ControlMessages,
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

// As high as `formClasses.input`: a minimum, so the value is not cut (SC 1.4.12).
const inputBase =
  'sb:font-[family-name:inherit] sb:flex sb:min-h-[max(var(--sb-control-md,2.5rem),var(--sb-target-min,24px))] sb:w-full sb:rounded-control sb:border sb:border-border-control sb:bg-surface sb:px-3 sb:py-0.5 sb:text-base sb:md:text-sm sb:text-app-fg sb:placeholder:text-text-soft sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring sb:disabled:cursor-not-allowed sb:disabled:opacity-50';
// The toggle button lies over the end of the input, which keeps that much padding free. It follows the
// input in the row, so it stays at the input's end when `class` makes the input narrower. The arrow is
// drawn with borders, like the option's check mark, so forced colors keep it.
const toggleBase =
  "sb:-ms-10 sb:flex sb:w-10 sb:shrink-0 sb:cursor-pointer sb:items-center sb:justify-center sb:border-0 sb:bg-transparent sb:p-0 sb:text-text-muted sb:before:block sb:before:size-2 sb:before:-translate-y-0.5 sb:before:rotate-45 sb:before:border-r-2 sb:before:border-b-2 sb:before:border-current sb:before:content-[''] sb:enabled:active:translate-y-px sb:disabled:cursor-not-allowed sb:disabled:opacity-50";
/** A row of the list that is no option: the empty text and the count of the options not shown. */
const noteClass = 'sb:px-3 sb:py-2 sb:text-text-soft';
const listboxBase =
  'sb:z-overlay sb:max-h-60 sb:overflow-auto sb:rounded-control sb:border sb:border-border sb:bg-surface sb:m-0 sb:px-0 sb:py-1 sb:text-sm sb:shadow-overlay';
// The selected option has a check mark, drawn as in `selectItemClass` (`@statebloom/ui/select`): a
// medium weight alone looks like the regular one in a font without it, and forced colors leave
// nothing else. Every row keeps the space, so the labels line up. The highlighted row's tint is close
// to the list's surface in every theme; the thin outline is what has 3:1 (WCAG 1.4.11).
const optionBase =
  "sb:flex sb:min-h-[var(--sb-target-min,24px)] sb:cursor-pointer sb:items-center sb:gap-2 sb:px-3 sb:py-2 sb:text-app-fg sb:transition-colors sb:duration-fast sb:ease-standard sb:before:block sb:before:h-2.5 sb:before:w-1.5 sb:before:shrink-0 sb:before:-translate-y-0.5 sb:before:rotate-45 sb:before:content-[''] sb:active:bg-accent-soft sb:forced-colors:active:outline-solid sb:forced-colors:active:outline-2 sb:forced-colors:active:-outline-offset-2 sb:forced-colors:active:[outline-color:Highlight] sb:data-[highlighted]:bg-accent-soft sb:data-[highlighted]:text-accent-soft-text sb:data-[highlighted]:outline-solid sb:data-[highlighted]:outline-1 sb:data-[highlighted]:-outline-offset-1 sb:data-[highlighted]:outline-focus-ring sb:data-[selected]:font-medium sb:data-[selected]:before:border-r-2 sb:data-[selected]:before:border-b-2 sb:data-[selected]:before:border-current sb:forced-colors:data-[highlighted]:outline-solid sb:forced-colors:data-[highlighted]:outline-2 sb:forced-colors:data-[highlighted]:-outline-offset-2 sb:forced-colors:data-[highlighted]:[outline-color:Highlight] sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:text-text-muted sb:data-[disabled]:data-[highlighted]:bg-surface-muted sb:data-[disabled]:data-[highlighted]:text-text-muted sb:forced-colors:data-[disabled]:text-[GrayText]";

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

/** What `<sb-combobox>` and `combobox()` take. */
export const comboboxDeclaration = /* @__PURE__ */ declareElement({
  props: {
    /** The visible `<label>` of the field, and its name. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name, for a dense toolbar. */
    hideLabel: false,
    /** Ids of the elements that name the field, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the field. */
    describedby: { type: 'string' },
    /** The name the form submits the chosen option's `value` under. */
    name: { default: '', reflect: true },
    /** The `value` of the chosen option, or `''` for none. The attribute sets `defaultValue`, which a
     * form reset restores. Writing the property chooses that option and drops the text being typed. */
    value: { default: '', defaultProperty: 'defaultValue' },
    /** The form needs a choice here. Shows a ` *` after the label. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    placeholder: { type: 'string' },
    /** Shown and spoken when nothing matches the query. Default: the `empty` message. */
    emptyLabel: { type: 'string' },
  },
  properties: {
    /** The options, in display order. Assign a new array to change them. */
    options: undefined as readonly ComboboxOption[] | undefined,
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  messages: comboboxText,
  required: ['options'],
  // On the `<input>`.
  rootClass: true,
  control: { rendered: '[data-combobox-input]' },
});

const stopEvent = (event: Event): void => event.stopPropagation();

let comboboxSeq = 0;

/**
 * `<sb-combobox>`: a text field that filters a list of options, for a form.
 *
 * ```html
 * <sb-combobox label="City" name="city" required></sb-combobox>
 * ```
 *
 * Set `options` as a property. It submits the chosen option's `value` under `name`, never the text in
 * the field, and fires `input` and `change` when the user chooses another option.
 */
export class ComboboxElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(comboboxDeclaration))
{
  readonly #baseId = `sb-combobox-${(comboboxSeq += 1)}`;
  /** The options the state below was worked out for. */
  #options: readonly ComboboxOption[] = NO_OPTIONS;
  #query = '';
  /** Whether the user has edited the text since it last named the selection: only then it filters. */
  #edited = false;
  #open = false;
  #disposeOutside: Dispose | null = null;
  /** Index into the *filtered* option list; -1 when nothing is active. */
  #activeIndex = -1;
  /** The match count in the live region: `null` until the debounce settles, and once the list closes. */
  #announced: number | null = null;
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

  public override connectedCallback(): void {
    setDefaultDisplay(this, 'block');
    this.#options = this.options ?? NO_OPTIONS;
    this.#nameSelection();
    super.connectedCallback();
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    // Come back closed, like the menus (which re-init closed on connect). Left `true`, `#open` would
    // make the next `#openList` skip reinstalling the outside listener disposed below, so the list
    // could no longer be dismissed by an outside press. The render on connect shows it closed.
    // WebKit sends no `blur` when a focused field is removed, so text being edited is settled there.
    this.#open = false;
    this.#activeIndex = -1;
    this.#cancelStatus();
    this.#disposeOutside?.();
    this.#disposeOutside = null;
    this.#anchor.stop();
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.focusTarget;
  }

  protected override formSubmission(): FormSubmission {
    return { state: this.value, value: this.value };
  }

  protected override formViolation(): ConstraintViolation | null {
    // Without options nothing is rendered that the browser could point at.
    return this.options === undefined || this.value !== ''
      ? null
      : this.missingValue(this.label, this.text);
  }

  protected override formDisabledChanged(): void {
    // A control disabled while its list is open must not keep an interactive list.
    if (this.isDisabled()) this.#closeList();
    this.requestUpdate();
  }

  protected override resetFormValue(): void {
    this.resetValues();
    this.#showSelection();
  }

  protected override restoreFormState(state: string | null): void {
    if (state !== null) this.value = state;
  }

  protected override optionChanged(name: string): void {
    if (name === 'options') this.#takeOptions(this.options ?? NO_OPTIONS);
    else if (name === 'value' || name === 'defaultValue') this.#showSelection();
    else if (name === 'disabled') this.formDisabledChanged();
    if (this.isActive) this.syncForm();
  }

  protected override updated(): void {
    this.syncForm();
    if (!this.#wrapperBuilt) this.#buildWrapper();
  }

  /** The label of the chosen option, or `''`. */
  #selectedLabel(): string {
    const { value } = this;
    return this.#options.find((option) => option.value === value)?.label ?? '';
  }

  /** Have the text name the chosen option. */
  #nameSelection(): void {
    this.#query = this.#selectedLabel();
    this.#edited = false;
  }

  /** Show the chosen option in place of what the user was typing. The text field is written directly as
   * well: a form reset has already blanked it, and lit skips a field whose bound value did not change. */
  #showSelection(): void {
    this.#closeList();
    this.#nameSelection();
    const input = this.#input;
    if (input !== null && input.value !== this.#query) input.value = this.#query;
    this.requestUpdate();
  }

  #takeOptions(options: readonly ComboboxOption[]): void {
    const highlighted = this.#filtered()[this.#activeIndex]?.value;
    const label = this.#selectedLabel();
    this.#options = options;
    // The chosen option was renamed, went away or arrived. Otherwise text being typed is left alone.
    if (this.#selectedLabel() !== label) this.#nameSelection();
    if (!this.#open) return;
    const count = this.#filtered().length;
    // The highlight follows its option, not its position, so Enter never commits a neighbour. With
    // nothing highlighted before, a typed query highlights its first match, as typing does.
    if (highlighted !== undefined) this.#activeIndex = this.#indexOf(highlighted);
    else this.#activeIndex = this.#edited && count > 0 ? 0 : -1;
    // A pending announcement reads the count when it is made, and restarting it on every new array
    // could put it off for good.
    if (this.#statusTimer === null && count !== this.#announced) this.#scheduleStatus();
  }

  get #input(): HTMLInputElement | null {
    return this.querySelector<HTMLInputElement>('[data-combobox-input]');
  }

  /** Render what a user's action changed, before the action goes on. */
  #renderView(): void {
    this.requestUpdate();
    this.flushUpdate();
  }

  /** Speak the match count once the user pauses: the live region is always in the DOM, and only its
   * text changes, which is what a screen reader announces (SC 4.1.3). Reset on every call so a burst
   * of keystrokes is one announcement of the final count. */
  #scheduleStatus(): void {
    this.#cancelStatus();
    this.#statusTimer = setTimeout(() => {
      this.#statusTimer = null;
      if (!this.#open) return;
      this.#announced = this.#filtered().length;
      this.#renderView();
    }, RESULTS_ANNOUNCE_DELAY_MS);
  }

  #cancelStatus(): void {
    if (this.#statusTimer !== null) clearTimeout(this.#statusTimer);
    this.#statusTimer = null;
    this.#announced = null;
  }

  /** Options whose label contains what the user typed (case-insensitive). An empty query, or a field
   * the user has not edited, shows all. Memoized per (query, options identity); never mutate the result. */
  #filtered(): readonly ComboboxOption[] {
    const query = this.#edited ? this.#query.trim().toLowerCase() : '';
    const options = this.#options;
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
    return this.#edited ? fallback : this.#indexOf(this.value, fallback);
  }

  #openList(activeIndex: number): void {
    if (this.isDisabled()) return;
    if (!this.#open) {
      this.#open = true;
      this.#disposeOutside ??= listenOutsidePointer(
        (target) => this.contains(target),
        () => this.#dismiss()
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
    this.requestUpdate();
  }

  /** Close the list for a gesture of the user. */
  #dismiss(): void {
    this.#closeList();
    this.flushUpdate();
  }

  #selectOption(option: ComboboxOption): void {
    if (this.isDisabled() || option.disabled === true) return;
    const changed = option.value !== this.value;
    if (changed) this.value = option.value;
    else this.#showSelection();
    this.flushUpdate();
    if (changed) reportChoice(this);
    this.#input?.focus();
  }

  /** Restore the input text to a valid state: the selected option's label, or empty when nothing is
   * selected (item [2] above). Called on focus-out so a dangling unmatched query never lingers. */
  #reconcileQuery(): void {
    this.#edited = false;
    if (this.#query === this.#selectedLabel()) return;
    this.#nameSelection();
    this.#renderView();
  }

  /** Whether the filled field has had the focus, or a press on it is about to give it. */
  #visited = false;

  /**
   * On the first focus of a filled field, writes its value again (#470). When a script or the label
   * gives the focus, WebKit puts the caret back without saying that this came with the focus, and
   * VoiceOver says "Berlin" over the label. After the rewrite it reads the whole field. This event
   * comes before WebKit restores the selection, so there the field reports none yet, and a selection a
   * script has just set is restored over the write. Only WebKit is written to: Chromium also reports no
   * selection here while `select()` is focusing the field, and there the write discards what the script
   * selected, so `fill()` in a test or an extension appended to the text (#655). An `autofocus` field
   * has no such problem: its caret is placed by the browser's own focusing steps. A focus while the
   * field was empty does not count: once it is filled, the label is cut off as on a first focus.
   */
  readonly #onFocus = (event: FocusEvent): void => {
    const input = event.currentTarget as HTMLInputElement;
    const { autofocus, selectionEnd, value } = input;
    if (this.#visited || value === '') return;
    this.#visited = true;
    // Every WebKit browser, and no other, names Apple as its vendor.
    if (navigator.vendor !== 'Apple Computer, Inc.' || autofocus || selectionEnd !== 0) return;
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
    this.#dismiss();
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
    this.#input?.focus();
    if (this.#open) this.#dismiss();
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
    // Only a rendered option: new `options` can leave the index past the cap.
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
          this.#dismiss();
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
          this.#dismiss();
        }
        break;
      default:
        break;
    }
  };

  protected override template(): TemplateResult {
    // A closed list renders no options, so it does not filter.
    const filtered = this.#open ? this.#filtered() : NO_OPTIONS;
    const capped = filtered.length > MAX_RENDERED_OPTIONS;
    const visible = capped ? filtered.slice(0, MAX_RENDERED_OPTIONS) : filtered;
    const listboxId = `${this.#baseId}-listbox`;
    // Only an index that names a rendered option: ArrowUp on an empty list steps from -1 to 0, and a
    // new `options` can shrink the list under a stale index; either would point at no element.
    const activeId =
      this.#open && this.#activeIndex >= 0 && this.#activeIndex < visible.length
        ? `${this.#baseId}-option-${this.#activeIndex}`
        : nothing;
    const disabled = this.isDisabled();
    const text = this.text;
    const { describedby, hideLabel, label, labelledby, placeholder, required, testId } = this;
    const outside =
      label === undefined && labelledby === undefined ? this.outsideLabel() : undefined;
    const nameIds = labelledby ?? outside?.ids;
    // What the button and the list are called. The field has its own `<label>`, if there is one.
    const name = nameIds === undefined ? (label ?? outside?.text) : undefined;
    const emptyLabel = this.emptyLabel ?? text.empty;
    const announced = this.#announced;

    return html`
      ${
        label === undefined
          ? nothing
          : html`<label
              class=${hideLabel ? visuallyHiddenClass() : 'sb:text-sm sb:font-semibold sb:text-app-fg'}
              for=${this.#baseId}
            >
              ${label}${required ? html`<span aria-hidden="true"> *</span>` : nothing}
            </label>`
      }
      <div class="sb:flex">
        <input
          aria-activedescendant=${activeId}
          aria-autocomplete="list"
          aria-controls=${listboxId}
          aria-describedby=${ifDefined(describedby)}
          aria-expanded=${this.#open ? 'true' : 'false'}
          aria-haspopup="listbox"
          aria-label=${ifDefined(label === undefined ? name : undefined)}
          aria-labelledby=${ifDefined(nameIds)}
          aria-required=${ifDefined(required ? 'true' : undefined)}
          autocomplete="off"
          ?autofocus=${this.autofocus}
          class=${cx(inputBase, 'sb:min-w-0 sb:pe-10', this.rootClass)}
          data-combobox-input
          data-testid=${ifDefined(testId)}
          ?disabled=${disabled}
          id=${this.#baseId}
          placeholder=${ifDefined(placeholder)}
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
          aria-label=${ifDefined(name)}
          aria-labelledby=${ifDefined(nameIds)}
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
        ${announced === null ? '' : announced === 0 ? emptyLabel : text.results(announced)}
      </div>
      ${
        this.#open
          ? html`<ul
              aria-label=${ifDefined(name)}
              aria-labelledby=${ifDefined(nameIds)}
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
                    html`<li aria-hidden="true" class=${noteClass}>${emptyLabel}</li>`
                  : visible.map((option, index) => {
                      const isActive = index === this.#activeIndex;
                      const isSelected = option.value === this.value;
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
                        id=${`${this.#baseId}-option-${index}`}
                        role="option"
                      >
                        ${option.label}
                      </li>`;
                    })
              }
              ${
                capped
                  ? html`<li class=${noteClass} data-combobox-more role="presentation">
                      ${text.more(filtered.length - visible.length)}
                    </li>`
                  : nothing
              }
            </ul>`
          : nothing
      }
    `;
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
    const input = this.#input;
    if (!input?.value || input.matches(':focus') || input.hasAttribute('list')) return;
    this.#wrapperBuilt = true;
    input.setAttribute('list', 'none');
    input.removeAttribute('list');
  }
}

/**
 * `<sb-combobox>` for a lit template. `onChange` and `onInput` receive the chosen `value`:
 *
 * ```ts
 * combobox({ label: 'City', options: CITIES, value: city(), onChange: (value) => city.set(value) });
 * ```
 */
export const combobox = /* @__PURE__ */ elementFactory(ComboboxElement, 'combobox');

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
