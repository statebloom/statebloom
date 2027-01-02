// Headless compound Select (listbox-in-a-popover): a family of coordinated custom elements the
// consumer authors declaratively, built on the context protocol (`context.ts`). It is the reference
// implementation of ADR-0010's "native compound parts" convention. Rationale (the parts + context
// convention, why no `asChild`) is in packages/view/DESIGN.md.
//
//   <label for="greek">Letter</label>
//   <sb-select id="greek" value=${v} @change=${onChange}>
//     <sb-select-trigger>Choose…</sb-select-trigger>
//     <sb-select-content>
//       <sb-select-item value="a">Alpha</sb-select-item>
//       <sb-select-item value="b">Beta</sb-select-item>
//     </sb-select-content>
//   </sb-select>
//
// In place of the parts the author may write a `<select>`, in a `<label>` or not (ADR-0041 §4). It stays a
// native select: it owns its value, validity and submission, and the root only reads and writes it.
//
// Pattern: WAI-ARIA APG listbox + Select-Only Combobox
// (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/examples/combobox-select-only/). The trigger has
// `aria-haspopup="listbox"` / `aria-expanded` / `aria-controls`; the content is `role="listbox"`
// (+ `aria-multiselectable` in multiple mode); each item is `role="option"` + `aria-selected`.
// Keys: type-ahead, ArrowUp/Down, PageUp/PageDown (ten items, clamped at the ends), Home/End,
// Enter/Space select, Alt+ArrowDown/Up opens a closed list, Alt+ArrowUp selects and closes an open
// one (every other Alt, Ctrl or Meta chord is left alone), Escape closes without selecting, and Tab
// selects the highlighted option and lets focus move on (APG select-only combobox, and a native
// `<select>` on Windows). In a multiple select, Tab and Alt+ArrowUp only close: toggling a value is
// Enter/Space or a click, so leaving the control never changes the selection. A disabled option can be
// highlighted by the keyboard, and by type-ahead in an open list, but nothing selects it: Enter and
// Space leave the list open, Tab and Alt+ArrowUp close it, and type-ahead on a closed single select
// (which selects) matches enabled options only (APG, "Focusability of disabled controls").
//
// Invariants:
//   - The children of every part stay as the author wrote them. The trigger shows the selected label from
//     a shadow root of its own.
//   - The root (`SelectElement`) owns all state and provides it through one `ContextProvider` over
//     `SELECT_CONTEXT`: a stable handle whose reactive fields are `ReadonlySignal`s.
//   - Parts own only their own DOM (role, aria-*, `:state()`). A part never reaches into a sibling;
//     the root never reaches into a part's private state; the context handle is the only seam.
//   - The root owns keyboard and focus. DOM focus stays on the trigger and the active option is
//     tracked with `aria-activedescendant`, not roving tabindex. Positioning goes through the owned
//     `AnchorController` only.
//   - A `<label>` of the root names the trigger and the list, unless they have `aria-label` or
//     `aria-labelledby`, and a click on it focuses the trigger.
//   - Form-associated: a single select submits its value under `name`; a multiple select appends one
//     `FormData` entry per selected value (requires a non-empty `name`). Renaming or removing `name`,
//     or toggling `multiple`, updates the submitted entries at once. As a native `<select>`, the form
//     gets only values that a registered, enabled item carries; `value`/`values` stay as written.
//   - A disabled root is inert (no typeahead, keys, pointer selection or highlight); disabling an
//     open select closes it; the trigger gets `aria-disabled` and leaves the tab order, and
//     re-enabling restores the authored tabindex.
//   - Imports only sibling `@statebloom/view` modules. Its one text of its own, for a missing choice,
//     comes from the message catalog; the placeholder and item labels are the consumer's light-DOM
//     content.
import { AnchorController } from '../anchor-controller.js';
import { authoredTagCheck } from '../authored-tag-check.js';
import { reflectAttribute } from '../reflect-attribute.js';
import { inDocumentOrder } from '../compound-items.js';
import { CompoundHostElement } from '../compound-host-element.js';
import { ContextConsumer, ContextProvider, createContext, type Context } from '../context.js';
import { defineElement, getTagPrefix } from '../define-element.js';
import {
  type ConstraintViolation,
  formControl,
  type FormSubmission,
} from '../forms/form-control.js';
import { formMessageSource } from '../forms/form-text.js';
import { reportChoice } from '../forms/value-events.js';
import { type ControlMessages, InstanceMessages } from '../messages.js';
import { hasCommandModifier, isListAltArrow } from '../modifier-keys.js';
import {
  LabelName,
  OutsideLabelWatch,
  takeLabelClick,
  type OutsideLabel,
} from '../outside-label.js';
import {
  batch,
  computed,
  effect,
  readonly,
  signal,
  untrack,
  type Computed,
  type Dispose,
  type ReadonlySignal,
  type Signal,
} from '../signals.js';
import { scrollActiveIntoView } from './list-active-index.js';
import { isPointerAction } from './pointer-highlight.js';
import { listenOutsidePointer } from './popover-visibility.js';
import { TypeAhead } from '../type-ahead.js';

/** A registered item, as the root sees it: its current value, resolved label, and DOM node (for
 * scroll-into-view and DOM-order sorting). Supplied by `SelectItemElement` on registration. */
export interface SelectItemHandle {
  readonly disabled: () => boolean;
  readonly element: HTMLElement;
  readonly label: () => string;
  readonly value: () => string;
}

/**
 * The compound Select's shared state + callbacks, provided by the root over {@link SELECT_CONTEXT}
 * and consumed by every part. The reactive fields are {@link ReadonlySignal}s so a part re-syncs by
 * reading them inside its own `effect()`; the callbacks are stable, root-bound methods a part invokes
 * to drive state (registration, selection, open/close, highlight). This is the entire seam between the
 * root and its parts; nothing else crosses it.
 */
export interface SelectContext {
  /** The content listbox's id (`aria-controls` target): the author's, else a generated one. Reading it
   * in an effect tracks it. */
  readonly contentId: string; // parse-once-exempt: DOM element id (aria-controls target), not a domain identifier.
  /** Whether the root is effectively disabled. While `true` the root refuses to open, select or
   * highlight, so a part reads this to expose accurate disabled semantics. */
  readonly disabled: ReadonlySignal<boolean>;
  /** Move the keyboard highlight (does not select). */
  highlight(value: string | null): void;
  /** The keyboard-highlighted option's value, or `null` when nothing is highlighted. */
  readonly highlighted: ReadonlySignal<string | null>;
  /** Whether `value` is currently selected (untracked point read; pair with `selectedValues` in an
   * effect for reactivity). */
  isSelected(value: string): boolean;
  /** A registered item's own `disabled` attribute changed; the root recomputes what it submits.
   * Call from an attribute callback, never from inside an effect. */
  itemDisabledChanged(): void;
  /** Bumped whenever the registered item set changes, so a part deriving from labels/membership
   * (e.g. the trigger's displayed label) re-runs once late-registering items arrive. */
  readonly itemsVersion: ReadonlySignal<number>;
  /** The resolved label for a selected value, from the registered item set (untracked point read). */
  labelOf(value: string): string | undefined;
  /** True in multiple-selection mode (`aria-multiselectable`, no auto-close on select). Reading it in
   * an effect tracks it. */
  readonly multiple: boolean;
  /** Whether the listbox popover is open. */
  readonly open: ReadonlySignal<boolean>;
  /** The DOM id for a given option value (for `aria-activedescendant` + the option's own id): the
   * author's id on that option, else a generated one. */
  optionId(value: string): string;
  /** What the `<label>`s of the root say, for the trigger and the content to take as their name. */
  readonly outsideLabel: ReadonlySignal<OutsideLabel | undefined>;
  /** Register the content element (the anchored floating listbox); returns an unregister. */
  registerContent(element: HTMLElement): () => void;
  /** Register an item with the Root; returns an unregister to call on the item's disconnect. */
  registerItem(handle: SelectItemHandle): () => void;
  /** Register the trigger element (for anchoring + focus); returns an unregister. */
  registerTrigger(element: HTMLElement): () => void;
  /** Whether the form needs a choice, for `aria-required` on the trigger. */
  readonly required: ReadonlySignal<boolean>;
  /** Commit a selection (single: replace + close; multiple: toggle + stay open). Fires `input` and
   * `change`. */
  select(value: string): void;
  /** The selected values as a set, for a part that tests membership in an effect. */
  readonly selectedSet: ReadonlySignal<ReadonlySet<string>>;
  /** The selected values, in selection order (single mode holds 0 or 1). */
  readonly selectedValues: ReadonlySignal<readonly string[]>;
  /** Open or close the listbox (the root orchestrates anchoring/focus/aria as a side effect). */
  setOpen(next: boolean): void;
  /** The trigger's id (target of labelling wiring): the author's, else a generated one. Reading it in
   * an effect tracks it. */
  readonly triggerId: string; // parse-once-exempt: DOM element id (labelling-wiring target), not a domain identifier.
}

/** The context key parts request. A `Symbol` gives it unique identity; the phantom brand types the
 * value both sides agree on (see `createContext`). */
export const SELECT_CONTEXT: Context<SelectContext> = createContext<SelectContext>(
  Symbol('sb-select-context')
);

/** Items PageUp and PageDown move the highlight by (the APG listbox and select-only combobox value). */
const PAGE_SIZE = 10;

let selectSeq = 0;

/** An id this module generated. A clone of a select, or a part moved to another one, carries such an
 * id; it is replaced, and any other id is the author's and is kept. */
const GENERATED_ID = /^sb-select-\d+-(?:content|option-\d+|trigger)$/;

const isDisabled = (option: HTMLElement): boolean => option.hasAttribute('disabled');

function claimId(part: HTMLElement, generated: string): void {
  if (part.id === generated || (part.id !== '' && !GENERATED_ID.test(part.id))) return;
  part.id = generated;
}

/**
 * The Select root. Owns state, provides {@link SELECT_CONTEXT}, owns keyboard/focus, hosts the
 * {@link AnchorController}, and is form-associated. Renders nothing itself: its light-DOM children
 * (the parts) are the view.
 */
export class SelectElement extends /* @__PURE__ */ formControl(CompoundHostElement) {
  readonly #baseId = `sb-select-${(selectSeq += 1)}`;

  // Reactive state (all mutations happen from user events or item registration, never from inside an
  // effect, so no `ReactiveCycleError` is possible).
  readonly #openSig: Signal<boolean> = signal(false);
  readonly #selectedSig: Signal<readonly string[]> = signal<readonly string[]>([]);
  readonly #selectedSet: Computed<ReadonlySet<string>> = computed(
    () => new Set(this.#selectedSig())
  );
  readonly #highlightedSig: Signal<string | null> = signal<string | null>(null);
  readonly #itemsVersionSig: Signal<number> = signal(0);
  // The root's effective disabled state: the single guard every interaction path reads.
  readonly #disabledSig: Signal<boolean> = signal(false);
  readonly #triggerIdSig: Signal<string> = signal(`${this.#baseId}-trigger`);
  readonly #contentIdSig: Signal<string> = signal(`${this.#baseId}-content`);
  readonly #requiredSig: Signal<boolean> = signal(false);
  readonly #outsideLabelSig: Signal<OutsideLabel | undefined> = signal<OutsideLabel | undefined>(
    undefined
  );
  readonly #labels = new OutsideLabelWatch(this, () => this.#readOutsideLabel());
  readonly #messages = new InstanceMessages<ControlMessages>(formMessageSource, () =>
    this.syncValidity()
  );
  // The authored default a native `form.reset()` restores: the `value` attribute, captured on first
  // connect (covers `.value`/`.values` set before connection) and refreshed whenever the attribute
  // changes. Later programmatic writes do not redefine it (native `defaultValue` semantics).
  #defaultValues: readonly string[] | undefined = undefined;
  /** Whether the selection was written, picked or restored since it last showed the default. */
  #changed = false;

  readonly #multipleSig: Signal<boolean> = signal(false);
  readonly #items = new Set<SelectItemHandle>();
  // The registered items by value, in registration order; more than one only when the author repeats a
  // value.
  readonly #itemsByValue = new Map<string, SelectItemHandle[]>();
  readonly #optionIds = new Map<string, string>();
  /** The registered items in DOM order, until one registers or leaves; a moved item does both. */
  #ordered: readonly SelectItemHandle[] | null = null;
  #reconcilePending = false;
  #trigger: HTMLElement | null = null;
  #content: HTMLElement | null = null;
  readonly #typeAhead = new TypeAhead();
  #contextProvider: ContextProvider<SelectContext> | null = null;

  readonly #context: SelectContext = this.#createContext();

  #disposeOutside: Dispose | null = null;
  readonly #anchor = new AnchorController(this, {
    floating: () => this.#content,
    offset: 4,
    placement: 'bottom-start',
    reference: () => this.#trigger,
  });

  #createContext(): SelectContext {
    const triggerId = this.#triggerIdSig;
    const contentId = this.#contentIdSig;
    const multiple = this.#multipleSig;
    return {
      get multiple() {
        return multiple();
      },
      open: readonly(this.#openSig),
      selectedSet: this.#selectedSet,
      selectedValues: readonly(this.#selectedSig),
      highlighted: readonly(this.#highlightedSig),
      itemsVersion: readonly(this.#itemsVersionSig),
      get triggerId() {
        return triggerId();
      },
      get contentId() {
        return contentId();
      },
      disabled: readonly(this.#disabledSig),
      required: readonly(this.#requiredSig),
      outsideLabel: readonly(this.#outsideLabelSig),
      optionId: (value) => this.#optionId(value),
      isSelected: (value) => this.#selectedSet.peek().has(value),
      itemDisabledChanged: () => this.syncForm(),
      labelOf: (value) => this.#itemOf(value)?.label(),
      registerItem: (handle) => this.#registerItem(handle),
      registerTrigger: (element) => this.#registerTrigger(element),
      registerContent: (element) => this.#registerContent(element),
      setOpen: (next) => this.#setOpen(next),
      select: (value) => this.#select(value),
      highlight: (value) => {
        if (!this.#disabledSig.peek()) this.#highlightedSig.set(value);
      },
    };
  }

  public static get observedAttributes(): readonly string[] {
    return ['value', 'multiple', 'disabled', 'name', 'required'];
  }

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<ControlMessages> | undefined {
    return this.#messages.override;
  }

  public set messages(messages: Partial<ControlMessages> | undefined) {
    this.#messages.override = messages;
  }

  /** The kind of native `<select>` this is. */
  public get type(): 'select-multiple' | 'select-one' {
    return this.multiple ? 'select-multiple' : 'select-one';
  }

  /** The selected value (empty string ⇒ nothing selected). In multiple mode use {@link values}. */
  public get value(): string {
    return this.authoredControl?.value ?? this.#selectedSig.peek()[0] ?? '';
  }

  public set value(next: string) {
    this.values = next === '' ? [] : [next];
  }

  /** What a form reset restores, and what shows until something changes the selection. The `value`
   * attribute sets it too. */
  public get defaultValue(): string {
    const control = this.authoredControl;
    if (control === null) return this.#defaultValues?.[0] ?? '';
    return [...control.options].find((option) => option.defaultSelected)?.value ?? '';
  }

  public set defaultValue(next: string) {
    const control = this.authoredControl;
    if (control !== null) {
      for (const option of control.options) option.defaultSelected = option.value === next;
      return;
    }
    this.#defaultValues = next === '' ? [] : [next];
    if (!this.#changed) this.#show(this.#defaultValues);
  }

  /** The selection set: the multiple-mode analog of {@link value}. */
  public get values(): readonly string[] {
    const control = this.authoredControl;
    if (control === null) return this.#selectedSig.peek();
    return Array.from(control.selectedOptions, (option) => option.value);
  }

  public set values(next: readonly string[]) {
    const control = this.authoredControl;
    if (control !== null) {
      // A single select takes a value; `''` that no option has selects none.
      if (!control.multiple) control.value = next[0] ?? '';
      else for (const option of control.options) option.selected = next.includes(option.value);
      return;
    }
    this.#changed = true;
    this.#show([...next]);
  }

  /** Select `values` without a `change` event. */
  #show(values: readonly string[]): void {
    this.#selectedSig.set(values);
    this.syncForm();
  }

  public get multiple(): boolean {
    return this.authoredControl?.multiple ?? this.#multipleSig.peek();
  }

  public set multiple(next: boolean) {
    const control = this.authoredControl;
    if (control === null) this.#setMultiple(next);
    else control.multiple = next;
  }

  /** The value the element contributes to a form: the single value (or `null`), or a `FormData` of
   * `name=value` entries in multiple mode (`null` when the `name` is absent or empty, as the platform
   * submits nothing for it). Only a value that a registered, enabled item carries is included.
   * Exposed for tests + introspection. */
  public get formValue(): FormData | string | null {
    return this.authoredControl === null ? this.#computeFormValue() : null;
  }

  /** The `<select>` the author wrote in place of the parts. */
  protected override get authoredControl(): HTMLSelectElement | null {
    return this.querySelector<HTMLSelectElement>(':scope > select, :scope > label > select');
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    // A property written before the element was defined wins over the attribute the upgrade has
    // already applied.
    this.upgradeProperties('messages', 'multiple');
    this.upgradeFormProperties();
    this.upgradeProperties('values');
    this.#syncDisabled();
    // Without a `value` attribute, the selection held at first connect is the reset default.
    this.#defaultValues ??= [...this.#selectedSig.peek()];
    // Provide the context before children connect (they dispatch `context-request` from their own
    // `connectedCallback`, which runs after this one in tree order; see context.ts's light-DOM note).
    if (!this.#contextProvider) {
      this.#contextProvider = new ContextProvider<SelectContext>(
        this,
        () => this,
        SELECT_CONTEXT,
        this.#context
      );
    }
    this.addEventListener('keydown', this.#onKeydown);
    this.addEventListener('focusout', this.#onFocusout);
    this.addEventListener('click', this.#onLabelClick, true);
    this.#messages.connect();
    this.connectHost();
    this.syncForm();
    this.#readOutsideLabel();
    const control = this.authoredControl;
    if (control !== null) {
      authoredTagCheck?.(this, control, ['name', 'value', 'required', 'disabled', 'multiple']);
    }
  }

  public disconnectedCallback(): void {
    this.removeEventListener('keydown', this.#onKeydown);
    this.removeEventListener('focusout', this.#onFocusout);
    this.removeEventListener('click', this.#onLabelClick, true);
    this.#labels.disconnect();
    this.#messages.disconnect();
    // Come back closed, like the combobox. Left `true`, `#openSig` would make the next
    // `#setOpen(true)` early-return without reinstalling the outside listener that closing disposes.
    this.#close();
    this.#typeAhead.reset();
    this.disconnectHost();
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'value') {
      this.#defaultValues = value === null || value === '' ? [] : [value];
      this.#show(this.#defaultValues);
    } else if (name === 'multiple') {
      // Not the accessor: during an upgrade an own `multiple` property still shadows it.
      this.#setMultiple(value !== null);
    } else if (name === 'disabled') {
      this.#syncDisabled();
    } else if (name === 'name') {
      // A multiple select names its own entries, so they are rebuilt under the new name.
      this.syncForm();
    } else {
      this.#requiredSig.set(value !== null);
      this.syncForm();
    }
  }

  protected override formDisabledChanged(): void {
    this.#syncDisabled();
  }

  /** Restores the authored default selection, without a user `change` event. */
  protected override resetFormValue(): void {
    this.#changed = false;
    this.#show([...(this.#defaultValues ?? [])]);
  }

  /** The state is the selected value (`''` for none), or in multiple mode the selection as a JSON
   * array. Values no enabled item carries are kept but not submitted. No `change` event. */
  protected override restoreFormState(state: string | null): void {
    if (state === null) return;
    let next: unknown = state === '' ? [] : [state];
    if (this.#multipleSig.peek()) {
      try {
        next = JSON.parse(state);
      } catch {
        return;
      }
    }
    if (!Array.isArray(next) || !next.every((value) => typeof value === 'string')) return;
    this.values = next;
  }

  // One handle: `attachInternals()` may be called at most once per element, and the writer of the ARIA
  // defaults has it.
  protected override get internals(): ElementInternals | null {
    return this.ariaDefaults.internals;
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.#trigger;
  }

  protected override formSubmission(): FormSubmission {
    // The restorable state is the raw selection, kept while it is not submitted.
    const selected = this.#selectedSig.peek();
    return {
      state: this.#multipleSig.peek() ? JSON.stringify(selected) : (selected[0] ?? ''),
      value: this.formValue,
    };
  }

  protected override formViolation(): ConstraintViolation | null {
    return this.#selectedSig.peek().some((value) => this.#isSubmittable(value))
      ? null
      : this.missingValue('', this.#messages.text);
  }

  #readOutsideLabel(): void {
    this.#outsideLabelSig.set(this.#labels.read(this.labels));
  }

  // Focus alone, as a label does for a native `<select>`.
  readonly #onLabelClick = (event: MouseEvent): void => {
    if (takeLabelClick(this, event) && !this.#disabledSig.peek()) {
      (this.authoredControl ?? this.#trigger)?.focus();
    }
  };

  #setMultiple(next: boolean): void {
    this.#multipleSig.set(next);
    // The mode decides the submitted shape (one value, or one entry per value).
    this.syncForm();
  }

  /** Recompute the effective disabled state (own attribute or inherited form-disabled). Becoming
   * disabled while open makes the root inert at once: the listbox closes and its open-state resources
   * (outside listener, anchor, highlight, type-ahead run) are released without moving focus; the
   * user did not ask to leave the trigger. */
  #syncDisabled(): void {
    const disabled = this.isDisabled();
    this.#disabledSig.set(disabled);
    this.syncForm();
    if (!disabled) return;
    this.#close();
    this.#typeAhead.reset();
  }

  /** The registered item carrying `value`. */
  #itemOf(value: string): SelectItemHandle | undefined {
    return this.#itemsByValue.get(value)?.[0];
  }

  #optionId(value: string): string {
    const current = this.#itemOf(value)?.element.id ?? '';
    if (current !== '' && !GENERATED_ID.test(current)) return current;
    let id = this.#optionIds.get(value);
    if (id === undefined) {
      id = `${this.#baseId}-option-${this.#optionIds.size}`;
      this.#optionIds.set(value, id);
    }
    return id;
  }

  /** Registered items in DOM order. */
  #orderedItems(): readonly SelectItemHandle[] {
    return (this.#ordered ??= inDocumentOrder(this.#items));
  }

  #registerItem(handle: SelectItemHandle): () => void {
    this.#items.add(handle);
    this.#ordered = null;
    // An item re-registers when its value changes, so the key it was added under is fixed here.
    const value = handle.value();
    const sameValue = this.#itemsByValue.get(value);
    if (sameValue) sameValue.push(handle);
    else this.#itemsByValue.set(value, [handle]);
    // Bump so a part deriving from the item set (the trigger's label) re-syncs. Safe: registration
    // runs in the item's `connectedCallback` (its one-shot context callback), never inside an effect.
    this.#itemsVersionSig.set(this.#itemsVersionSig.peek() + 1);
    // Only an item carrying a selected value can change what is submitted.
    if (this.#selectedSet.peek().has(value)) this.syncForm();
    return () => {
      this.#items.delete(handle);
      this.#ordered = null;
      const remaining = this.#itemsByValue.get(value)?.filter((item) => item !== handle) ?? [];
      if (remaining.length > 0) this.#itemsByValue.set(value, remaining);
      else this.#itemsByValue.delete(value);
      this.#itemsVersionSig.set(this.#itemsVersionSig.peek() + 1);
      if (this.#selectedSet.peek().has(value)) this.syncForm();
      this.#scheduleReconcile();
    };
  }

  /** After an item leaves, drop any selected value no registered item carries any more, so the form
   * value and the trigger label cannot disagree (the trigger shows the placeholder for an
   * unresolvable value), and likewise the highlight, so `aria-activedescendant` names no removed
   * option. Deferred to a microtask because a keyed re-order or a move of the
   * whole select unregisters and re-registers its items synchronously within the same task; only a
   * value still unmatched afterwards is really gone. No `change` event: this is not a user commit. */
  #scheduleReconcile(): void {
    if (this.#reconcilePending) return;
    this.#reconcilePending = true;
    queueMicrotask(() => {
      this.#reconcilePending = false;
      if (!this.isConnected) return;
      const highlighted = this.#highlightedSig.peek();
      if (highlighted !== null && !this.#itemsByValue.has(highlighted)) {
        this.#highlightedSig.set(null);
      }
      const selected = this.#selectedSig.peek();
      const kept = selected.filter((value) => this.#itemsByValue.has(value));
      if (kept.length === selected.length) return;
      this.#show(kept);
    });
  }

  #registerTrigger(element: HTMLElement): () => void {
    this.#trigger = element;
    this.#triggerIdSig.set(element.id);
    return () => {
      if (this.#trigger !== element) return;
      this.#trigger = null;
      this.#triggerIdSig.set(`${this.#baseId}-trigger`);
    };
  }

  #registerContent(element: HTMLElement): () => void {
    this.#content = element;
    this.#contentIdSig.set(element.id);
    return () => {
      if (this.#content !== element) return;
      this.#content = null;
      this.#contentIdSig.set(`${this.#baseId}-content`);
    };
  }

  #setOpen(next: boolean): void {
    if (next && this.#disabledSig.peek()) return;
    if (this.#openSig.peek() === next) return;
    // Set the signal first: the content part's own effect makes it visible synchronously (signal
    // writes flush effects eagerly outside `batch`), so the AnchorController below measures a visible
    // element; `ComboboxElement.#openList` uses the same render-then-anchor order.
    this.#openSig.set(next);
    if (next) {
      // Highlight the first selected item, else the first item, disabled or not.
      const selected = this.#selectedSig.peek().find((value) => this.#itemsByValue.has(value));
      const start = selected ?? this.#orderedItems()[0]?.value() ?? null;
      this.#highlightedSig.set(start);
      this.#disposeOutside ??= listenOutsidePointer(
        (target) => this.contains(target),
        () => this.#close()
      );
      this.#anchor.start();
      this.#scrollHighlightedIntoView();
    } else {
      this.#close();
      this.#trigger?.focus();
    }
  }

  /** Close the list and release what only an open one holds, leaving focus where it is. Escape, a
   * choice and the trigger give focus back to the trigger through `#setOpen(false)`; a close because
   * focus or a press went elsewhere must not. */
  #close(): void {
    this.#openSig.set(false);
    this.#highlightedSig.set(null);
    this.#disposeOutside?.();
    this.#disposeOutside = null;
    this.#anchor.stop();
  }

  #select(value: string): void {
    if (this.#disabledSig.peek()) return;
    // A disabled (or no longer registered) item is inert for every caller, like the pointer path.
    const item = this.#itemOf(value);
    if (item === undefined || item.disabled()) return;
    const current = this.#selectedSig.peek();
    this.#changed = true;
    // The form value is synchronized before `change`, so a handler reads and submits the new choice.
    if (this.#multipleSig.peek()) {
      const nextValues = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value];
      batch(() => {
        this.#selectedSig.set(nextValues);
        this.#highlightedSig.set(value);
      });
      this.syncForm();
      reportChoice(this);
      // Multiple keeps the listbox open (APG multi-select); anchor stays live.
    } else {
      // Re-picking the already-selected value only closes: a native `<select>` emits no second
      // `change` for it.
      const unchanged = current.length === 1 && current[0] === value;
      if (!unchanged) {
        this.#show([value]);
        reportChoice(this);
      }
      this.#setOpen(false);
    }
  }

  #scrollHighlightedIntoView(): void {
    const value = this.#highlightedSig.peek();
    if (value === null) return;
    scrollActiveIntoView(this.#itemOf(value)?.element ?? null);
  }

  #moveHighlight(delta: number): void {
    const items = this.#orderedItems();
    if (items.length === 0) return;
    const current = this.#highlightedSig.peek();
    const index = items.findIndex((item) => item.value() === current);
    // A highlight no item carries (e.g. the item was removed) has no position: ArrowDown starts from
    // before the first item so it lands on it.
    const from = index < 0 ? (delta > 0 ? -1 : 0) : index;
    const nextIndex = Math.max(0, Math.min(from + delta, items.length - 1));
    this.#highlightedSig.set(items[nextIndex]?.value() ?? null);
    this.#scrollHighlightedIntoView();
  }

  #highlightEdge(edge: 'first' | 'last'): void {
    const items = this.#orderedItems();
    if (items.length === 0) return;
    const item = edge === 'first' ? items[0] : items.at(-1);
    this.#highlightedSig.set(item?.value() ?? null);
    this.#scrollHighlightedIntoView();
  }

  #typeaheadMatch(event: KeyboardEvent): void {
    const items = this.#orderedItems();
    const open = this.#openSig.peek();
    // On a closed single select a match is selected, so a disabled item cannot be one.
    const selects = !open && !this.#multipleSig.peek();
    const from = open ? this.#highlightedSig.peek() : (this.#selectedSig.peek()[0] ?? null);
    const index = this.#typeAhead.match(
      event,
      items.map((item) => item.element),
      items.findIndex((item) => item.value() === from),
      selects ? isDisabled : undefined
    );
    const match = index === null ? undefined : items[index]?.value();
    if (match === undefined) return;
    if (selects) {
      this.#select(match);
      return;
    }
    this.#setOpen(true);
    this.#highlightedSig.set(match);
    this.#scrollHighlightedIntoView();
  }

  /** Close the list from a key that leaves it: a single select commits the highlighted option first
   * (APG select-only combobox: Tab and Alt+ArrowUp), a multiple select only closes. */
  #commitAndClose(): void {
    const highlighted = this.#highlightedSig.peek();
    if (!this.#multipleSig.peek() && highlighted !== null) this.#select(highlighted);
    // `#select` refuses a disabled item without closing; already closed, this does nothing.
    this.#setOpen(false);
  }

  readonly #onKeydown = (event: KeyboardEvent): void => {
    // A disabled root is inert to the keyboard: no open, navigate, select or typeahead. A native
    // `<select>` has its own keys.
    if (this.#disabledSig.peek() || this.authoredControl !== null) return;
    const open = this.#openSig.peek();
    // Option+Tab moves focus in Safari, so Tab still commits and closes.
    if (event.key !== 'Tab' && hasCommandModifier(event) && !isListAltArrow(event, open)) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) this.#setOpen(true);
        else this.#moveHighlight(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) this.#setOpen(true);
        else if (!event.altKey) this.#moveHighlight(-1);
        // A held chord that just opened the list must not choose from it.
        else if (!event.repeat) this.#commitAndClose();
        break;
      case 'PageDown':
        if (open) {
          event.preventDefault();
          this.#moveHighlight(PAGE_SIZE);
        }
        break;
      case 'PageUp':
        if (open) {
          event.preventDefault();
          this.#moveHighlight(-PAGE_SIZE);
        }
        break;
      case 'Home':
        if (open) {
          event.preventDefault();
          this.#highlightEdge('first');
        }
        break;
      case 'End':
        if (open) {
          event.preventDefault();
          this.#highlightEdge('last');
        }
        break;
      case 'Enter':
      case ' ': {
        // Space in a running type-ahead search is a search character, not a select (APG note).
        if (event.key === ' ' && this.#typeAhead.takes(event)) {
          event.preventDefault();
          this.#typeaheadMatch(event);
          break;
        }
        event.preventDefault();
        // One press acts once: a held key would choose from the list it has just opened.
        if (event.repeat) break;
        if (!open) {
          this.#setOpen(true);
          break;
        }
        const highlighted = this.#highlightedSig.peek();
        if (highlighted !== null) this.#select(highlighted);
        break;
      }
      case 'Escape':
        if (open) {
          event.preventDefault();
          this.#setOpen(false);
        }
        break;
      case 'Tab':
        // Never prevented: focus leaves naturally. The highlighted option is committed first, so
        // tabbing away from an open list keeps the choice the user navigated to.
        if (open) this.#commitAndClose();
        break;
      default:
        if (event.key.length === 1) {
          event.preventDefault();
          this.#typeaheadMatch(event);
        }
        break;
    }
  };

  readonly #onFocusout = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    if (next && this.contains(next)) return; // focus stayed inside the compound
    if (this.#openSig.peek()) this.#close();
  };

  /** Whether a registered, enabled item carries `value`, the condition for submitting it. */
  #isSubmittable(value: string): boolean {
    return this.#itemsByValue.get(value)?.some((item) => !item.disabled()) ?? false;
  }

  /** A single select hands the platform its value, which it submits under the host `name` (none for
   * an absent or empty `name`). A multiple select names its own entries, so it reads `name` here and,
   * like the platform, submits nothing under an absent or empty one. */
  #computeFormValue(): FormData | string | null {
    const selected = this.#selectedSig.peek();
    if (this.#multipleSig.peek()) {
      const name = this.getAttribute('name');
      if (name === null || name === '') return null;
      const submitted = selected.filter((value) => this.#isSubmittable(value));
      if (submitted.length === 0) return null;
      const data = new FormData();
      for (const value of submitted) data.append(name, value);
      return data;
    }
    const value = selected[0];
    return value !== undefined && this.#isSubmittable(value) ? value : null;
  }
}

/**
 * A part base: a {@link CompoundHostElement} that grabs {@link SELECT_CONTEXT} once on connect and,
 * when a root answered, runs a subclass `sync(context)` inside an `effect()` so it re-syncs whenever
 * the signals it reads change. Registration + one-time wiring go in `onContext(context)`.
 */
abstract class SelectPartElement extends CompoundHostElement {
  #partContext: SelectContext | null = null;
  readonly #labelName = new LabelName();
  #disposeEffect: Dispose | undefined = undefined;
  #cleanup: (() => void) | undefined = undefined;

  constructor() {
    super();
    // One-shot read (subscribe:false): the provided handle is stable, so a subscription would never
    // re-fire. The callback runs synchronously during `connectHost()` below (inside this element's
    // own `connectedCallback`), or from a microtask once a root defined later starts providing (see
    // context.ts). Neither is inside an effect, so it is safe to mutate root state there.
    new ContextConsumer<SelectContext>(
      this,
      () => this,
      SELECT_CONTEXT,
      (value) => this.#receive(value),
      { subscribe: false }
    );
  }

  public connectedCallback(): void {
    this.connectHost();
  }

  public disconnectedCallback(): void {
    this.#disposeEffect?.();
    this.#disposeEffect = undefined;
    this.#cleanup?.();
    this.#cleanup = undefined;
    this.disconnectHost();
  }

  #receive(value: SelectContext): void {
    this.#partContext = value;
    this.#cleanup = this.onContext(value) ?? undefined;
    this.#disposeEffect = effect(() => this.sync(value));
  }

  /** The consumed context, or `null` when this part has no Select root ancestor. */
  protected get context(): SelectContext | null {
    return this.#partContext;
  }

  /** Take the name of the root's `<label>`s, unless the author named this part. */
  protected nameFromLabel(label: OutsideLabel | undefined): void {
    this.#labelName.write(this, label);
  }

  /** One-time wiring when the context resolves (registration, static aria). Return an optional
   * cleanup run on disconnect (e.g. an unregister). */
  protected onContext(_context: SelectContext): (() => void) | void {}

  /** Re-run inside an effect on every relevant signal change: set this part's reactive DOM state. */
  protected abstract sync(context: SelectContext): void;
}

/**
 * The trigger button. Opens/closes the listbox, shows the current selection's label (falling back to
 * its authored light-DOM text as the placeholder), and carries the APG select-only-combobox aria
 * wiring. DOM focus lives here the whole time. Exposes `:state(open)`, `:state(disabled)` (the root
 * is disabled) and `:state(placeholder)` (no selected value resolves to a label).
 *
 * The children stay the author's (ADR-0041 §4), so `textContent` is the placeholder whatever is
 * selected; read `value` on the `<sb-select>`. What shows is an open shadow root, the only one in this
 * package, because CSS cannot hide a text node: the author's elements in two slots, and between them the
 * label, in the place of the author's text. It holds no style and nothing with a role: everything else is on
 * the tag itself (ADR-0017).
 */
export class SelectTriggerElement extends SelectPartElement {
  readonly #beforeLabel: HTMLSlotElement = document.createElement('slot');
  /** The selected label, or a copy of the author's text. Never the author's text in a slot: Firefox sends
   * no touch event for a tap on slotted text. */
  readonly #labelNode: Text = document.createTextNode('');
  readonly #afterLabel: HTMLSlotElement = document.createElement('slot');
  #placeholder = '';
  /** The selected label, or `null` while there is none. */
  #label: string | null = null;
  readonly #childObserver = new MutationObserver(() => this.#readChildren());
  // The author's own `tabindex` (or `null`), restored when the root is re-enabled. Read on the first
  // connect only: from then on the attribute holds what `sync` wrote.
  #authoredTabindex: string | null | undefined = undefined;
  #labelText: Computed<string | null> | undefined = undefined;

  constructor() {
    super();
    this.attachShadow({ mode: 'open', slotAssignment: 'manual' }).append(
      this.#beforeLabel,
      this.#labelNode,
      this.#afterLabel
    );
  }

  public override connectedCallback(): void {
    this.#readChildren();
    this.#childObserver.observe(this, { characterData: true, childList: true, subtree: true });
    super.connectedCallback();
  }

  public override disconnectedCallback(): void {
    this.#childObserver.disconnect();
    super.disconnectedCallback();
  }

  /** Slot the author's elements around the first text there is, and take the text as the placeholder. */
  #readChildren(): void {
    const before: Element[] = [];
    const after: Element[] = [];
    let text = '';
    for (const node of this.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) text += (node as Text).data;
      else if (node.nodeType === Node.ELEMENT_NODE) {
        (text.trim() === '' ? before : after).push(node as Element);
      }
    }
    // A simulated DOM has no manual slots.
    this.#beforeLabel.assign?.(...before);
    this.#afterLabel.assign?.(...after);
    this.#placeholder = text.trim();
    this.#showLabel();
  }

  #showLabel(): void {
    const text = this.#label ?? this.#placeholder;
    if (this.#labelNode.data !== text) this.#labelNode.data = text;
  }

  protected override onContext(context: SelectContext): () => void {
    if (this.#authoredTabindex === undefined) {
      this.#authoredTabindex = this.getAttribute('tabindex');
    }
    // Static aria/role + focusability (APG "Select-Only Combobox": the trigger is the combobox).
    this.ariaDefaults.set('role', 'combobox');
    this.setAttribute('aria-haspopup', 'listbox');
    this.setAttribute('data-select-trigger', '');
    claimId(
      this,
      untrack(() => context.triggerId)
    );
    this.addEventListener('click', this.#onClick);
    const unregister = context.registerTrigger(this);
    // Show the selected label(s), or the authored placeholder when nothing is selected. In multiple
    // mode the trigger reflects every selected value, comma-joined in selection order, so it does not
    // look frozen after the first pick while the selection keeps changing. Single mode holds 0-or-1
    // values, so the same join renders the one selected label. A computed, so a highlight move does
    // not read every selected label again.
    const labelText = computed(() => {
      context.itemsVersion(); // late-registering items resolve a label
      context.open(); // an option's text can change in place (a language switch) without a signal
      const labels: string[] = [];
      for (const value of context.selectedValues()) {
        const label = context.labelOf(value);
        if (label !== undefined) labels.push(label);
      }
      return labels.length > 0 ? labels.join(', ') : null;
    });
    this.#labelText = labelText;
    return () => {
      this.removeEventListener('click', this.#onClick);
      this.#labelText = undefined;
      labelText.dispose();
      unregister();
    };
  }

  protected override sync(context: SelectContext): void {
    const open = context.open();
    const highlighted = context.highlighted();
    this.nameFromLabel(context.outsideLabel());
    // The content connects after the trigger and may bring its own id.
    this.setAttribute('aria-controls', context.contentId);
    this.ariaDefaults.set('aria-expanded', open ? 'true' : 'false');
    // A disabled root is exposed as `aria-disabled` and leaves the tab order (the radio group's and a
    // native `<select disabled>`'s policy); re-enabling restores the authored tabindex (or `0`).
    const disabled = context.disabled();
    this.ariaDefaults.set('aria-disabled', disabled ? 'true' : 'false');
    if (context.required()) this.setAttribute('aria-required', 'true');
    else this.removeAttribute('aria-required');
    this.setAttribute('tabindex', disabled ? '-1' : (this.#authoredTabindex ?? '0'));
    // `:state(open)` instead of a `data-state` attribute; presence-only, so `closed` is the absence of
    // `open` and is styled by the base rule.
    this.customStates.set('open', open);
    if (open && highlighted !== null) {
      this.setAttribute('aria-activedescendant', context.optionId(highlighted));
    } else {
      this.removeAttribute('aria-activedescendant');
    }
    const label = this.#labelText?.() ?? null;
    // `aria-disabled` is not a styling seam (ADR-0008), so both get a custom state.
    this.customStates.set('disabled', disabled);
    this.customStates.set('placeholder', label === null);
    this.#label = label;
    this.#showLabel();
  }

  readonly #onClick = (): void => {
    const context = this.context;
    if (!context) return;
    context.setOpen(!context.open.peek());
  };
}

/**
 * The listbox popover. `role="listbox"` (+ `aria-multiselectable` in multiple mode), positioned by
 * the root's AnchorController, hidden when closed. Preventing the default on `mousedown` keeps DOM
 * focus on the trigger when an option is clicked (same rationale as the combobox's listbox).
 */
export class SelectContentElement extends SelectPartElement {
  protected override onContext(context: SelectContext): () => void {
    this.ariaDefaults.set('role', 'listbox');
    this.setAttribute('data-select-content', '');
    claimId(
      this,
      untrack(() => context.contentId)
    );
    this.style.position = 'fixed';
    this.style.margin = '0';
    this.addEventListener('mousedown', this.#onMousedown);
    const unregister = context.registerContent(this);
    return () => {
      this.removeEventListener('mousedown', this.#onMousedown);
      unregister();
    };
  }

  protected override sync(context: SelectContext): void {
    const open = context.open();
    this.hidden = !open;
    this.nameFromLabel(context.outsideLabel());
    // `:state(open)` instead of `data-state`. `hidden` stays the functional channel.
    this.customStates.set('open', open);
    if (context.multiple) this.setAttribute('aria-multiselectable', 'true');
    else this.removeAttribute('aria-multiselectable');
  }

  // Keep focus on the trigger: a mousedown on the (non-focusable) listbox would otherwise blur the
  // trigger and the root's focusout handler would close before the option's click lands.
  readonly #onMousedown = (event: MouseEvent): void => {
    event.preventDefault();
  };
}

/**
 * A single option. `role="option"` + `aria-selected`, registers with the root so the root knows the
 * option set/order, and exposes `:state(selected)`/`:state(disabled)` custom states plus the
 * ADR-0008 `data-highlighted` attribute (see `sync` for why that one stays an attribute). Click
 * selects; moving the pointer over it, or pressing it, highlights.
 */
export class SelectItemElement extends SelectPartElement {
  // The item's own `disabled` attribute as a signal, so `sync` re-runs when it flips.
  readonly #ownDisabledSig: Signal<boolean> = signal(false);
  // The item's own `value` attribute as a signal, so `id`/`aria-selected` follow an in-place change
  // (a non-keyed lit `map()` reuses the node for a different option).
  readonly #valueSig: Signal<string> = signal('');
  // Per-item derived booleans: the shared `selectedValues`/`highlighted` signals change on every
  // move, but each item only cares whether its own value is (de)selected/highlighted, so a highlight
  // move re-runs `sync` for the two rows that flip rather than for all N.
  #isSelected: Computed<boolean> | undefined = undefined;
  #isHighlighted: Computed<boolean> | undefined = undefined;
  #reregister: (() => void) | undefined = undefined;

  public static get observedAttributes(): readonly string[] {
    return ['value', 'disabled'];
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'disabled') {
      this.#ownDisabledSig.set(value !== null);
      this.context?.itemDisabledChanged();
    } else if (name === 'value') {
      this.#setValue(value ?? '');
    }
  }

  /** The value the select submits for this option, from the `value` attribute or a write; not
   * reflected. */
  public get value(): string {
    return this.#valueSig.peek();
  }

  public set value(next: string) {
    this.#setValue(String(next ?? ''));
  }

  // The root resolves labels by registered value: re-register so its label/selection view follows.
  #setValue(value: string): void {
    this.#valueSig.set(value);
    this.#reregister?.();
  }

  /** Whether this option is disabled: mirrors the `disabled` boolean attribute. */
  public get disabled(): boolean {
    return this.hasAttribute('disabled');
  }

  public set disabled(next: boolean) {
    reflectAttribute(this, 'disabled', next);
  }

  #label(): string {
    return (this.textContent ?? '').trim();
  }

  protected override onContext(context: SelectContext): () => void {
    this.upgradeProperties('value', 'disabled');
    this.ariaDefaults.set('role', 'option');
    this.#ownDisabledSig.set(this.hasAttribute('disabled'));
    this.setAttribute('data-select-item', '');
    this.addEventListener('click', this.#onClick);
    this.addEventListener('pointermove', this.#onPointer);
    this.addEventListener('pointerdown', this.#onPointer);
    const handle: SelectItemHandle = {
      disabled: () => this.hasAttribute('disabled'),
      element: this,
      label: () => this.#label(),
      value: () => this.value,
    };
    let unregister = context.registerItem(handle);
    this.#reregister = (): void => {
      unregister();
      unregister = context.registerItem(handle);
    };
    const isSelected = computed(() => context.selectedSet().has(this.#valueSig()));
    const isHighlighted = computed(() => context.highlighted() === this.#valueSig());
    this.#isSelected = isSelected;
    this.#isHighlighted = isHighlighted;
    return () => {
      this.removeEventListener('click', this.#onClick);
      this.removeEventListener('pointermove', this.#onPointer);
      this.removeEventListener('pointerdown', this.#onPointer);
      this.#reregister = undefined;
      this.#isSelected = undefined;
      this.#isHighlighted = undefined;
      isSelected.dispose();
      isHighlighted.dispose();
      unregister();
    };
  }

  protected override sync(context: SelectContext): void {
    const selected = this.#isSelected?.() ?? false;
    const highlighted = this.#isHighlighted?.() ?? false;
    claimId(this, context.optionId(this.#valueSig()));
    this.ariaDefaults.set('aria-selected', selected ? 'true' : 'false');
    // `:state(selected)`/`:state(disabled)` instead of `data-selected`/`data-disabled` attributes.
    //
    // `data-highlighted` stays an attribute on purpose. It is not this element's own state: it is the
    // root's roving highlight projected onto whichever option currently holds it, and the same
    // `data-[highlighted]:` selector is used by the menu/combobox/command families, whose items are
    // plain templated `<button>` children that cannot carry a custom state (`attachInternals()`
    // throws on a non-custom element). Changing it here alone would fork one styling vocabulary into
    // two. If those families become custom elements, `data-highlighted` moves with them.
    this.customStates.set('selected', selected);
    this.toggleAttribute('data-highlighted', highlighted);
    this.customStates.set('disabled', this.#ownDisabledSig());
    this.ariaDefaults.set('aria-disabled', this.#ownDisabledSig() ? 'true' : 'false');
  }

  readonly #onClick = (): void => {
    const context = this.context;
    if (!context || this.hasAttribute('disabled')) return;
    context.select(this.value);
  };

  readonly #onPointer = (event: PointerEvent): void => {
    const context = this.context;
    if (!context || this.hasAttribute('disabled') || !isPointerAction(event)) return;
    context.highlight(this.value);
  };
}

/** StateBloom's default tag for the Select root (the `sb-*` prefix, ADR-0006 §2). The parts follow
 * the same prefix (`sb-select-trigger`, …). */
export const SELECT_DEFAULT_TAG = 'sb-select';

/**
 * Register the Select family under `<prefix>-select`, `<prefix>-select-trigger`,
 * `<prefix>-select-content`, `<prefix>-select-item` (default prefix `sb`). The compound analog of
 * `defineCombobox`: a compound primitive registers a family of tags, so it takes a prefix rather than
 * a single tag string. Prefix-neutral by construction; equivalent to registering each `tag('select…')`
 * when the global prefix (`setTagPrefix`) matches. Guarded + idempotent via `defineElement`.
 */
export function defineSelect(prefix: string = getTagPrefix()): void {
  defineElement(`${prefix}-select`, SelectElement);
  defineElement(`${prefix}-select-trigger`, SelectTriggerElement);
  defineElement(`${prefix}-select-content`, SelectContentElement);
  defineElement(`${prefix}-select-item`, SelectItemElement);
}

// The default-prefix tags (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-select': SelectElement;
    'sb-select-content': SelectContentElement;
    'sb-select-item': SelectItemElement;
    'sb-select-trigger': SelectTriggerElement;
  }
}
