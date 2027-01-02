// Headless compound RadioGroup, following ADR-0010's "native compound parts" convention in the same
// shape as `overlays/select.ts`:
//
//   <sb-radio-group aria-label="Plan" value=${v} name="plan" @change=${onChange}>
//     <sb-radio value="a">Alpha</sb-radio>
//     <sb-radio value="b">Beta</sb-radio>
//   </sb-radio-group>
//
// The author may write the radios: `<sb-radio><label><input type="radio" name="plan" …> Alpha</label></sb-radio>`
// (ADR-0041 §4). They own the value, keys, validity and submission. The Root reads and writes them and
// submits nothing, and each `<sb-radio>` around one has no role of its own and only shows its state.
//
// Root-level, not an overlay: a radio group has no popover or anchoring, so it lives at the package
// root and is exported from the main barrel.
//
// Parts and context (ADR-0010, design-system-authoring.md §5d): the Root (`RadioGroupElement`) owns
// all state and provides it through one `ContextProvider` over `RADIO_GROUP_CONTEXT`, a stable handle
// whose reactive fields are `ReadonlySignal`s. Each `RadioElement` registers once on connect and
// re-syncs its `aria-checked`/`tabindex`/custom states through its own `effect()`.
//
// Pattern: WAI-ARIA APG "Radio Group". `role="radiogroup"` on the Root, `role="radio"` +
// `aria-checked` on each radio. Roving tabindex: exactly one radio has `tabindex="0"` (the checked
// one, or the first enabled one when nothing is checked); every other radio has `tabindex="-1"`.
//
// Keyboard (stated for LTR):
//   ArrowDown / ArrowRight   focus and select the next enabled radio (wraps)
//   ArrowUp / ArrowLeft      focus and select the previous enabled radio (wraps)
//   Space                    select the focused radio
// Under `dir=rtl` the horizontal pair inverts; the vertical pair and Space never do (see
// `text-direction.ts` and design-system-authoring.md §5j). Disabled radios (their own `disabled` or
// the group's) are skipped by arrows and reject click/Space.
//
// Keys reach the model only from a radio or its decorative content (an icon, a label span). A control
// placed in the group outside the radios keeps its own keys, and so does an editable control nested
// inside a radio (an `input`, `textarea`, `select`, `contenteditable` region or form-associated custom
// element, see `editable-control.ts`): its keys and clicks neither select the radio nor move focus.
//
// The keyboard model is hand-rolled here: `RovingTabindexController` can write a radiogroup's roles,
// but its arrows only move focus and stop at the ends, while a radiogroup's also check, and wrap.
//
// The Root is form-associated: the selected value is submitted under its `name` through
// `ElementInternals.setFormValue`, as native radios do only while a registered, enabled radio carries
// it; `value` stays as written, and so does the state the platform restores. The members of a native
// control (`form`, `validity`, `required`, …) come from `forms/form-control.ts`. It fires `input` and `change` when the user selects another radio.
//
// A `<label>` of the Root names the group, unless it has `aria-label` or `aria-labelledby`, and a click on
// it focuses the radio that holds the tab stop.
//
// Imports only sibling `@statebloom/view` modules. Its one text of its own, for a missing choice, comes
// from the message catalog.
// Rationale and trade-offs: packages/view/DESIGN.md, `radio-group.ts`.
import { authoredTagCheck } from './authored-tag-check.js';
import { CompoundHostElement } from './compound-host-element.js';
import { reflectAttribute } from './reflect-attribute.js';
import { ContextConsumer, ContextProvider, createContext, type Context } from './context.js';
import { defineElement, getTagPrefix } from './define-element.js';
import { inDocumentOrder, itemContaining } from './compound-items.js';
import { isInsideEditableControl } from './editable-control.js';
import { enabledNeighbor } from './enabled-neighbor.js';
import { hasCommandModifier } from './modifier-keys.js';
import { LabelName, OutsideLabelWatch, takeLabelClick } from './outside-label.js';
import {
  effect,
  readonly,
  signal,
  type Dispose,
  type ReadonlySignal,
  type Signal,
} from './signals.js';
import {
  type ConstraintViolation,
  formControl,
  type FormSubmission,
} from './forms/form-control.js';
import { formMessageSource } from './forms/form-text.js';
import { reportChoice } from './forms/value-events.js';
import { type ControlMessages, InstanceMessages } from './messages.js';
import { cancelParserWait, isBeingParsed, waitForParser } from './parser-wait.js';
import { resolveTextDirection } from './text-direction.js';
/** A registered radio, as the Root sees it — its current value and disabled state, and the DOM node
 * (for DOM-order sorting during arrow navigation). Supplied by `RadioElement` on registration. */
export interface RadioItemHandle {
  readonly disabled: () => boolean;
  readonly element: HTMLElement;
  readonly value: () => string;
}

/**
 * The compound RadioGroup's shared state + callbacks, provided by the Root over
 * {@link RADIO_GROUP_CONTEXT} and consumed by the `radio` part. The reactive fields are
 * {@link ReadonlySignal}s so the part re-syncs by reading them inside its own `effect()`; the
 * callbacks are stable, Root-bound methods a part invokes to drive state (registration, selection).
 * This is the entire seam between the Root and its parts.
 */
export interface RadioGroupContext {
  /** Whether the whole group is disabled (the Root's own `disabled` attribute). A radio combines this
   * with its own `disabled` attribute. */
  readonly disabled: ReadonlySignal<boolean>;
  /** Whether `value` is currently selected (untracked point read — pair with `selectedValue` in an
   * effect for reactivity). */
  isSelected(value: string): boolean;
  /** A registered radio's own `disabled` or `value` attribute changed; the Root recomputes the roving
   * tab stop and what it submits. Call from an attribute callback, never from inside an effect. */
  itemDisabledChanged(): void;
  /** Register a radio with the Root; returns an unregister to call on the radio's disconnect. */
  registerItem(handle: RadioItemHandle): () => void;
  /** Commit a selection. Emits `change`. */
  select(value: string): void;
  /** The currently selected value, or `null` when nothing is selected. */
  readonly selectedValue: ReadonlySignal<string | null>;
  /** The value of the radio that is the group's single roving tab stop (`tabindex="0"`): the selected
   * value, or — when nothing is selected — the first enabled radio's value. `null` when there is no
   * enabled radio yet. */
  readonly tabStopValue: ReadonlySignal<string | null>;
}

/** The context key the `radio` part requests. A `Symbol` gives it unique identity; the phantom brand
 * types the value both sides agree on (see `createContext`). */
export const RADIO_GROUP_CONTEXT: Context<RadioGroupContext> = createContext<RadioGroupContext>(
  Symbol('sb-radio-group-context')
);

/** Show on an `<sb-radio>` the state of the radio the author wrote inside it. */
const mirrorAuthored = Symbol('mirrorAuthored');

/**
 * The RadioGroup root. Owns state, provides {@link RADIO_GROUP_CONTEXT}, owns keyboard (roving
 * tabindex; APG radiogroup arrow/Space model), and is form-associated. Renders nothing itself; its
 * light-DOM children (the `radio` parts) are the view.
 */
export class RadioGroupElement extends /* @__PURE__ */ formControl(CompoundHostElement) {
  // Reactive state (all mutations happen from user events or item registration, never from inside
  // an effect, so no `ReactiveCycleError` is possible).
  readonly #selectedSig: Signal<string | null> = signal<string | null>(null);
  readonly #tabStopSig: Signal<string | null> = signal<string | null>(null);
  readonly #disabledSig: Signal<boolean> = signal(false);
  // The authored default a native `form.reset()` restores: the `value` attribute, captured on first
  // connect (covers a programmatic `.value` set before connection) and refreshed whenever the
  // attribute changes. Later programmatic `.value` writes do not redefine it (native `defaultValue`).
  // `undefined`: not captured yet. `null`: captured, nothing selected.
  #defaultValue: string | null | undefined = undefined;
  /** Whether the selection was written, picked or restored since it last showed the default. */
  #changed = false;
  /** The authored `value` attribute has been consumed (first connect). */
  #initialised = false;

  readonly #items = new Set<RadioItemHandle>();
  #contextProvider: ContextProvider<RadioGroupContext> | null = null;
  readonly #labelName = new LabelName();
  readonly #labels = new OutsideLabelWatch(this, () => this.#nameFromLabel());
  readonly #messages = new InstanceMessages<ControlMessages>(formMessageSource, () =>
    this.syncValidity()
  );

  readonly #context: RadioGroupContext = {
    disabled: readonly(this.#disabledSig),
    isSelected: (value) => this.#selectedSig.peek() === value,
    itemDisabledChanged: () => {
      this.#recomputeTabStop();
      this.syncForm();
    },
    registerItem: (handle) => this.#registerItem(handle),
    select: (value) => this.#select(value),
    selectedValue: readonly(this.#selectedSig),
    tabStopValue: readonly(this.#tabStopSig),
  };

  public static get observedAttributes(): readonly string[] {
    return ['value', 'disabled', 'name', 'required'];
  }

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<ControlMessages> | undefined {
    return this.#messages.override;
  }

  public set messages(messages: Partial<ControlMessages> | undefined) {
    this.#messages.override = messages;
  }

  /** The selected value (empty string ⇒ nothing selected). Writing it leaves {@link defaultValue}
   * alone. */
  public get value(): string {
    const radios = this.#authoredRadios();
    if (radios.length > 0) return radios.find((radio) => radio.checked)?.value ?? '';
    return this.#selectedSig.peek() ?? '';
  }

  public set value(next: string) {
    const radios = this.#authoredRadios();
    if (radios.length > 0) {
      for (const radio of radios) radio.checked = radio.value === next;
      this.#mirror();
      return;
    }
    this.#changed = true;
    this.#show(next === '' ? null : next);
  }

  /** What a form reset restores, and what shows until something changes the selection. The `value`
   * attribute sets it too. */
  public get defaultValue(): string {
    const radios = this.#authoredRadios();
    if (radios.length > 0) return radios.find((radio) => radio.defaultChecked)?.value ?? '';
    return this.#defaultValue ?? '';
  }

  public set defaultValue(next: string) {
    const radios = this.#authoredRadios();
    if (radios.length > 0) {
      for (const radio of radios) radio.defaultChecked = radio.value === next;
      this.#mirror();
      return;
    }
    this.#defaultValue = next === '' ? null : next;
    if (!this.#changed) this.#show(this.#defaultValue);
  }

  /** Select `value` without a `change` event. */
  #show(value: string | null): void {
    this.#selectedSig.set(value);
    this.#recomputeTabStop();
    this.syncForm();
  }

  /** The value the element contributes to a form under its `name` attribute: the selected value, or
   * `null` when nothing is selected or no registered, enabled radio carries it. Exposed for tests and
   * introspection (as Select's `formValue`). */
  public get formValue(): string | null {
    const selected = this.#selectedSig.peek();
    if (selected === null || this.#authoredRadios().length > 0) return null;
    for (const item of this.#items) {
      if (item.value() === selected && !item.disabled()) return selected;
    }
    return null;
  }

  // A write reaches every radio the author wrote, not only the one the form members read.

  public override get name(): string {
    return super.name;
  }

  public override set name(next: string) {
    const radios = this.#authoredRadios();
    if (radios.length === 0) super.name = next;
    else for (const radio of radios) radio.name = next;
  }

  public override get disabled(): boolean {
    return super.disabled;
  }

  public override set disabled(next: boolean) {
    const radios = this.#authoredRadios();
    if (radios.length === 0) super.disabled = next;
    else for (const radio of radios) radio.disabled = next;
    this.#mirror();
  }

  public override get required(): boolean {
    const radios = this.#authoredRadios();
    return radios.length === 0 ? super.required : radios.some((radio) => radio.required);
  }

  public override set required(next: boolean) {
    const radios = this.#authoredRadios();
    if (radios.length === 0) super.required = next;
    else for (const radio of radios) radio.required = next;
  }

  /** The `<label>` elements that name the group. A radio inside it has its own. */
  public override get labels(): NodeList {
    if (this.authoredControl === null) return super.labels;
    return this.internals?.labels ?? this.ownerDocument.createDocumentFragment().childNodes;
  }

  /** Of the radios the author wrote, the checked one or else the first: the platform gives each radio of
   * a group the validity of the group. */
  protected override get authoredControl(): HTMLInputElement | null {
    const radios = this.#authoredRadios();
    return radios.find((radio) => radio.checked) ?? radios[0] ?? null;
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    // The authored `value` seeds the first connect only; a later re-insertion must keep a
    // selection the user (or `value = ''`) cleared rather than resurrect the attribute.
    if (!this.#initialised) {
      this.#initialised = true;
      this.upgradeProperties('messages');
      this.upgradeFormProperties();
      const attrValue = this.getAttribute('value');
      if (attrValue !== null && attrValue !== '' && this.#selectedSig.peek() === null) {
        this.#selectedSig.set(attrValue);
      }
    }
    if (this.#defaultValue === undefined) this.#defaultValue = this.#selectedSig.peek();
    this.#syncDisabled();
    this.ariaDefaults.set('role', 'radiogroup');
    // Provide the context before children connect (they dispatch `context-request` from their own
    // `connectedCallback`, which runs after this one in tree order; see context.ts's light-DOM note).
    if (!this.#contextProvider) {
      this.#contextProvider = new ContextProvider<RadioGroupContext>(
        this,
        () => this,
        RADIO_GROUP_CONTEXT,
        this.#context
      );
    }
    this.addEventListener('keydown', this.#onKeydown);
    this.addEventListener('change', this.#mirror);
    this.addEventListener('click', this.#onLabelClick, true);
    this.#messages.connect();
    this.connectHost();
    this.#recomputeTabStop();
    this.syncForm();
    this.#nameFromLabel();
    const control = this.authoredControl;
    if (control !== null) {
      authoredTagCheck?.(this, control, ['name', 'value', 'required', 'disabled']);
    }
  }

  public disconnectedCallback(): void {
    this.removeEventListener('keydown', this.#onKeydown);
    this.removeEventListener('change', this.#mirror);
    this.removeEventListener('click', this.#onLabelClick, true);
    this.#labels.disconnect();
    this.#messages.disconnect();
    this.disconnectHost();
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'value') {
      this.#defaultValue = value === null || value === '' ? null : value;
      this.#show(this.#defaultValue);
    } else if (name === 'disabled') {
      this.#syncDisabled();
    } else {
      if (name === 'required') {
        if (value === null) this.removeAttribute('aria-required');
        else this.setAttribute('aria-required', 'true');
      }
      this.syncForm();
    }
  }

  protected override formDisabledChanged(): void {
    this.#syncDisabled();
  }

  /** Restores the authored default, without a user `change` event. */
  protected override resetFormValue(): void {
    // The platform may reset the author's radios after this callback.
    queueMicrotask(this.#mirror);
    this.#changed = false;
    this.#show(this.#defaultValue ?? null);
  }

  /** The state is the selected value, even while it is not submitted, or `''`. */
  protected override restoreFormState(state: string | null): void {
    this.value = state ?? '';
  }

  // One handle: `attachInternals()` may be called at most once per element, and the writer of the ARIA
  // defaults has it.
  protected override get internals(): ElementInternals | null {
    return this.ariaDefaults.internals;
  }

  protected override get formAnchor(): HTMLElement | null {
    const stop = this.#tabStopSig.peek();
    return this.#enabledItems().find((item) => item.value() === stop)?.element ?? null;
  }

  protected override formSubmission(): FormSubmission {
    // The author's radios submit and are restored by themselves.
    if (this.authoredControl !== null) return { state: null, value: null };
    return { state: this.value, value: this.formValue };
  }

  protected override pageShown(): void {
    this.#mirror();
  }

  protected override formViolation(): ConstraintViolation | null {
    return this.formValue === null ? this.missingValue('', this.#messages.text) : null;
  }

  #nameFromLabel(): void {
    this.#labelName.write(this, this.#labels.read(this.labels));
  }

  // Focus alone, on the radio that holds the tab stop: a label of the group chooses nothing.
  readonly #onLabelClick = (event: MouseEvent): void => {
    if (takeLabelClick(this, event) && !this.#disabledSig.peek()) {
      (this.authoredControl ?? this.formAnchor)?.focus();
    }
  };

  #syncDisabled(): void {
    this.#disabledSig.set(this.isDisabled());
    this.syncForm();
    this.#mirror();
  }

  #authoredRadios(): HTMLInputElement[] {
    return [...this.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter(
      (radio) => radio.closest(this.localName) === this
    );
  }

  readonly #mirror = (): void => {
    for (const radio of this.querySelectorAll<RadioElement>('[data-radio]'))
      radio[mirrorAuthored]?.();
  };

  /** Registered radios in DOM order. */
  #orderedItems(): RadioItemHandle[] {
    return inDocumentOrder(this.#items);
  }

  #enabledItems(): RadioItemHandle[] {
    return this.#orderedItems().filter((item) => !item.disabled());
  }

  /** The radio that `node` is in; see {@link itemContaining}. */
  #itemAt(node: EventTarget | null): RadioItemHandle | undefined {
    return itemContaining(this.#items, node);
  }

  #recomputeTabStop(): void {
    const selected = this.#selectedSig.peek();
    // Only a registered, enabled radio carrying the selected value can hold the tab stop. A value
    // that matches no radio (stale, or its radio was removed) or a disabled match falls through to
    // the first enabled radio; each registration recomputes, so first render converges.
    const selectedItem = this.#orderedItems().find((item) => item.value() === selected);
    if (selectedItem && !selectedItem.disabled()) {
      this.#tabStopSig.set(selectedItem.value());
      return;
    }
    this.#tabStopSig.set(this.#enabledItems()[0]?.value() ?? null);
  }

  #registerItem(handle: RadioItemHandle): () => void {
    this.#items.add(handle);
    this.#recomputeTabStop();
    this.syncForm();
    return () => {
      this.#items.delete(handle);
      this.#recomputeTabStop();
      this.syncForm();
    };
  }

  #select(value: string): void {
    this.#changed = true;
    if (this.#selectedSig.peek() === value) return;
    this.#show(value);
    reportChoice(this);
  }

  /** Move from `origin` to the next enabled radio in `direction`, wrapping at the ends — selecting AND
   * focusing the destination in one stroke, per APG radiogroup (checked state follows arrow focus). */
  #moveSelection(origin: RadioItemHandle, direction: -1 | 1): void {
    const item = enabledNeighbor(this.#orderedItems(), origin, direction);
    if (!item) return;
    this.#select(item.value());
    item.element.focus();
  }

  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (this.#disabledSig.peek() || hasCommandModifier(event)) return;
    // Only keys on one of this root's own radios are handled; a nested input, textarea or button,
    // and an editable control inside a radio, keep their own keys (typing, caret movement,
    // activation).
    const origin = this.#itemAt(event.target);
    if (origin === undefined) return;
    // The horizontal pair inverts under `dir=rtl` (the next radio is the visually-left one); the
    // vertical pair never does, because `direction` mirrors the inline axis only. Resolved
    // per-keystroke off the element; see `text-direction.ts`'s header.
    const inline = resolveTextDirection(this) === 'rtl' ? -1 : 1;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.#moveSelection(origin, 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.#moveSelection(origin, -1);
        break;
      case 'ArrowRight':
        event.preventDefault();
        this.#moveSelection(origin, inline);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        this.#moveSelection(origin, inline === 1 ? -1 : 1);
        break;
      case ' ': {
        event.preventDefault();
        if (!origin.disabled()) this.#select(origin.value());
        break;
      }
      default:
        break;
    }
  };
}

/**
 * A single radio. `role="radio"` plus `aria-checked`; registers with the Root so the Root knows the
 * radio set and order, and exposes `:state(checked)`/`:state(disabled)` custom states. Click and
 * Space (bubbled to the Root, which owns keyboard) select; the Root's roving-tabindex model drives
 * this radio's `tabindex`.
 *
 * Around a radio the author wrote it does none of that: it has no role and no tab stop, and its states
 * follow that radio.
 */
export class RadioElement extends CompoundHostElement {
  #groupContext: RadioGroupContext | null = null;
  /** Sees a script disable the author's radio, which fires no event. */
  #disabling: MutationObserver | undefined;
  #disposeEffect: Dispose | undefined = undefined;
  #unregister: (() => void) | undefined = undefined;
  // The radio's own `disabled` attribute as a signal, so the sync effect re-runs when it flips.
  readonly #ownDisabledSig: Signal<boolean> = signal(false);
  // The radio's own `value` attribute as a signal, so the sync effect re-runs when it changes.
  readonly #valueSig: Signal<string> = signal('');

  constructor() {
    super();
    // One-shot read (subscribe:false): the provided handle is stable, so a subscription would never
    // re-fire. The callback runs synchronously during `connectHost()` below (inside this element's
    // own `connectedCallback`), or from a microtask once a Root defined later starts providing (see
    // context.ts). Neither is inside an effect, so it is safe to mutate Root state there.
    new ContextConsumer<RadioGroupContext>(
      this,
      () => this,
      RADIO_GROUP_CONTEXT,
      (value) => this.#receive(value),
      { subscribe: false }
    );
  }

  public static get observedAttributes(): readonly string[] {
    return ['value', 'disabled'];
  }

  /** The value the group selects this radio by, from the `value` attribute or a write; not
   * reflected. */
  public get value(): string {
    return this.#valueSig.peek();
  }

  public set value(next: string) {
    this.#setValue(String(next ?? ''));
  }

  /** Whether this radio is disabled: mirrors its own `disabled` boolean attribute. A disabled group
   * disables it without setting this. */
  public get disabled(): boolean {
    return this.hasAttribute('disabled');
  }

  public set disabled(next: boolean) {
    reflectAttribute(this, 'disabled', next);
  }

  public connectedCallback(): void {
    this.upgradeProperties('value', 'disabled');
    // Whether the author wrote a radio inside is known at the end tag.
    if (!isBeingParsed(this)) this.connectHost();
    else waitForParser(this, () => this.isConnected && this.connectHost());
  }

  public disconnectedCallback(): void {
    cancelParserWait(this);
    this.#disposeEffect?.();
    this.#disposeEffect = undefined;
    this.removeEventListener('click', this.#onClick);
    this.#unregister?.();
    this.#unregister = undefined;
    this.disconnectHost();
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'value') {
      this.#setValue(value ?? '');
    } else if (name === 'disabled') {
      this.#ownDisabledSig.set(value !== null);
      this.#groupContext?.itemDisabledChanged();
    }
  }

  #setValue(value: string): void {
    this.#valueSig.set(value);
    this.#groupContext?.itemDisabledChanged();
  }

  [mirrorAuthored](): void {
    const input = this.#authoredRadio();
    if (input === null) return;
    this.customStates.set('checked', input.checked);
    this.customStates.set('disabled', input.matches(':disabled'));
  }

  #authoredRadio(): HTMLInputElement | null {
    return this.querySelector<HTMLInputElement>('input[type="radio"]');
  }

  #receive(context: RadioGroupContext): void {
    const input = this.#authoredRadio();
    if (input !== null) {
      this.setAttribute('data-radio', '');
      this.#disabling ??= new MutationObserver(() => this[mirrorAuthored]());
      this.#disabling.observe(input, { attributeFilter: ['disabled'] });
      this[mirrorAuthored]();
      return;
    }
    this.#groupContext = context;
    this.#ownDisabledSig.set(this.hasAttribute('disabled'));
    this.ariaDefaults.set('role', 'radio');
    this.setAttribute('data-radio', '');
    this.addEventListener('click', this.#onClick);
    this.#unregister = context.registerItem({
      disabled: () => this.hasAttribute('disabled'),
      element: this,
      value: () => this.value,
    });
    this.#disposeEffect = effect(() => this.#sync(context));
  }

  #sync(context: RadioGroupContext): void {
    const value = this.#valueSig();
    const checked = context.selectedValue() === value;
    const isTabStop = context.tabStopValue() === value;
    const groupDisabled = context.disabled();
    const disabled = groupDisabled || this.#ownDisabledSig();
    this.ariaDefaults.set('aria-checked', checked ? 'true' : 'false');
    // `aria-disabled` (own or group), not just `:state(disabled)`: axe-core and assistive technology
    // read the ARIA attribute to know an element is inactive, and neither can read a custom state.
    // Always set explicitly to "true"/"false" (never removed) so a re-enabled radio has an
    // unambiguous state.
    this.ariaDefaults.set('aria-disabled', disabled ? 'true' : 'false');
    // A disabled radio drops out of the tab order and arrow navigation, as `sb-tabs` does; see
    // `accordion.ts`'s `AccordionTriggerElement.sync` for the tradeoff.
    this.setAttribute('tabindex', isTabStop && !disabled ? '0' : '-1');
    // Custom states, not `data-checked`/`data-disabled` attributes. A radio is a real custom
    // element, so its state lives on the private `internals.states` handle and is styled
    // `:state(checked)` / `:state(disabled)`, which page script cannot forge.
    this.customStates.set('checked', checked);
    this.customStates.set('disabled', disabled);
  }

  readonly #onClick = (event: Event): void => {
    // A click in an editable control nested in this radio belongs to that control.
    if (isInsideEditableControl(event.target, this)) return;
    const context = this.#groupContext;
    if (!context) return;
    if (this.hasAttribute('disabled') || context.disabled.peek()) return;
    context.select(this.value);
    this.focus();
  };
}

/** StateBloom's default tag for the RadioGroup root (the `sb-*` prefix, ADR-0006 §2). The `radio`
 * part follows the same prefix (`sb-radio`). */
export const RADIO_GROUP_DEFAULT_TAG = 'sb-radio-group';

/**
 * Register the RadioGroup family under `<prefix>-radio-group` and `<prefix>-radio` (default prefix
 * `sb`). The compound analog of `defineSelect(prefix)`: a compound primitive registers a family
 * of tags, so it takes a prefix rather than a single tag string. Guarded and idempotent via
 * `defineElement`.
 */
export function defineRadioGroup(prefix: string = getTagPrefix()): void {
  defineElement(`${prefix}-radio-group`, RadioGroupElement);
  defineElement(`${prefix}-radio`, RadioElement);
}

// The default-prefix tags (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-radio': RadioElement;
    'sb-radio-group': RadioGroupElement;
  }
}
