// `formControl(Base)`: the members a native form control has, for a form-associated custom element
// (ADR-0041 §3 and §4). A form library, a test or a page script that reads `name`, `form`, `validity`
// or `labels` from an `<input>` finds them on the element too.
//
// What an element adds itself: its current value and default (`value` and `defaultValue`, or `checked`
// and `defaultChecked`), because their types differ, and `type` where a native control has one.
//
// How it is used:
//   - The element calls `syncForm()` in the same call as every change of its value or constraints, so
//     `new FormData(form)` and `form.checkValidity()` are right at once. `syncForm()` asks
//     `formSubmission()` and `formViolation()`.
//   - The browser's reset, restore and disabled callbacks arrive as `resetFormValue()`,
//     `restoreFormState()` and `formDisabledChanged()`.
//   - `authoredControl` is a native control the author wrote inside the tag. It owns its name, value,
//     validity and submission, so the members read and write it and the element submits nothing.
//   - `validatedControl` is a native control the element rendered whose constraints are the element's
//     (`<input required>`). The browser validates it, so its validity is read and not repeated: a form
//     would otherwise count and report one failure twice.
//
// How it is built: the members of `FormControlElement` are copied onto a class between `Base` and the
// element, except those `Base` already has. So a base that declares `name` or `disabled` as an option
// keeps its own accessor, the mixin needs no knowledge of any base class, and an element that does not
// use it loads nothing. A copied member can use neither `super` nor a `#private` field; per-element
// data lives in a `WeakMap`.
import { HTMLElementBase } from '../html-element-base.js';
import { upgradeProperties } from '../upgrade-properties.js';
import type { ControlMessages } from '../messages.js';
import { untrack } from '../signals.js';
import { formMessageSource } from './form-text.js';

/** A constraint-validation failure a control reports through `ElementInternals` when its own
 * rendered markup cannot (a `role="checkbox"` button has no native `required`). */
export interface ConstraintViolation {
  /** The element a browser's validation bubble points at and focuses; the control's own focusable
   * element when omitted. */
  readonly anchor?: HTMLElement | undefined;
  /** The `ValidityState` flags that are true, for example `{ valueMissing: true }`. */
  readonly flags: ValidityStateFlags;
  /** The message the browser shows for the failure. */
  readonly message: string;
}

/** A native control inside an element. */
export type NativeFormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** What a control hands its form. */
export interface FormSubmission {
  /** What the browser keeps for the Back button and a restored session. `null` stores nothing, and
   * Chromium does not call the restore callback for it, so an empty choice needs a state of its own. */
  readonly state: string | null;
  /** The entry under the element's `name`, entries that name themselves, or `null` for none. */
  readonly value: FormData | string | null;
}

/** Name and constraints an element takes from somewhere other than its attributes. */
export interface ConfiguredControl {
  readonly disabled?: boolean | undefined;
  readonly name?: string | undefined;
  readonly required?: boolean | undefined;
}

type FormInternals = Pick<
  ElementInternals,
  | 'checkValidity'
  | 'form'
  | 'labels'
  | 'reportValidity'
  | 'setFormValue'
  | 'setValidity'
  | 'validationMessage'
  | 'validity'
  | 'willValidate'
>;

const VALID: ValidityState = {
  badInput: false,
  customError: false,
  patternMismatch: false,
  rangeOverflow: false,
  rangeUnderflow: false,
  stepMismatch: false,
  tooLong: false,
  tooShort: false,
  typeMismatch: false,
  valid: true,
  valueMissing: false,
};

/**
 * Stands in for `ElementInternals` in a simulated DOM, which has no `attachInternals()` (happy-dom) or
 * one without the form members (jsdom). It keeps tests deterministic there; every browser has the real
 * one.
 */
class SimulatedInternals implements FormInternals {
  readonly #host: HTMLElement;
  #anchor: HTMLElement | undefined;
  validationMessage = '';
  validity: ValidityState = VALID;
  readonly willValidate = true;

  constructor(host: HTMLElement) {
    this.#host = host;
  }

  get form(): HTMLFormElement | null {
    return this.#host.closest('form');
  }

  get labels(): NodeList {
    return this.#host.ownerDocument.createDocumentFragment().childNodes;
  }

  checkValidity(): boolean {
    return this.validity.valid;
  }

  reportValidity(): boolean {
    if (!this.validity.valid) this.#anchor?.focus();
    return this.validity.valid;
  }

  setFormValue(): void {}

  setValidity(flags: ValidityStateFlags = {}, message = '', anchor?: HTMLElement): void {
    this.validity = { ...VALID, ...flags, valid: !Object.values(flags).some(Boolean) };
    this.validationMessage = message;
    this.#anchor = anchor;
  }
}

/** What the mixin remembers about one element. */
interface ControlState {
  /** Set with `setCustomValidity()` and not handed to a native control. */
  customError: string;
  internals?: ElementInternals | null;
  /** The `name` attribute is a copy of the configured name, written by this file. */
  nameReflected: boolean;
  /** True while this file writes the attribute, so the change it causes is not the host's. */
  nameWriting: boolean;
  pending: { readonly state: string | null } | null;
  /** Whether the element reports a failure now, so that a valid control costs no call. */
  reported: boolean;
  simulated?: SimulatedInternals;
}

const controlStates = new WeakMap<HTMLElement, ControlState>();

function stateOf(host: HTMLElement): ControlState {
  let state = controlStates.get(host);
  if (state === undefined) {
    state = {
      customError: '',
      nameReflected: false,
      nameWriting: false,
      pending: null,
      reported: false,
    };
    controlStates.set(host, state);
  }
  return state;
}

/** `internals` when it can take part in a form, and a stand-in otherwise. */
function formInternalsOf(host: HTMLElement, internals: ElementInternals | null): FormInternals {
  if (
    typeof internals?.setFormValue === 'function' &&
    typeof internals.setValidity === 'function'
  ) {
    return internals;
  }
  return (stateOf(host).simulated ??= new SimulatedInternals(host));
}

/** Between the element a stored state belongs to and the state itself. */
const OWNER_END = '\u001f';

const NOT_CONFIGURED: ConfiguredControl = {};

/** The members a host can write before the tag is defined, in the order they are applied again. */
const FORM_PROPERTIES = [
  'name',
  'disabled',
  'required',
  'defaultValue',
  'defaultChecked',
  'value',
  'checked',
];

/**
 * What {@link formControl} adds to an element. The public members mean what they mean on a native
 * control; the protected ones are what the element answers or calls.
 */
export abstract class FormControlElement extends HTMLElementBase {
  /** The name the value is submitted under. Reflects the `name` attribute. */
  public get name(): string {
    const control = this.authoredControl;
    if (control !== null) return control.name;
    return this.getAttribute('name') || (this.configuredControl().name ?? '');
  }

  public set name(value: string) {
    const control = this.authoredControl;
    if (control === null) this.setAttribute('name', value);
    else control.name = value;
  }

  /** Whether the element has the `disabled` attribute; setting it writes the attribute. As on a
   * native control, a disabled ancestor `<fieldset>` does not show here. */
  public get disabled(): boolean {
    return this.authoredControl?.disabled ?? this.hasAttribute('disabled');
  }

  public set disabled(value: boolean) {
    const control = this.authoredControl;
    if (control === null) this.toggleAttribute('disabled', Boolean(value));
    else control.disabled = value;
  }

  /** Whether the form needs a value here. Setting it writes the `required` attribute. */
  public get required(): boolean {
    return (
      this.authoredControl?.required ??
      (this.hasAttribute('required') || this.configuredControl().required === true)
    );
  }

  public set required(value: boolean) {
    const control = this.authoredControl;
    if (control === null) this.toggleAttribute('required', Boolean(value));
    else control.required = value;
  }

  /** The form the element belongs to, or `null`. */
  public get form(): HTMLFormElement | null {
    return (this.authoredControl ?? formInternalsOf(this, this.internals)).form;
  }

  /** The `<label>` elements of the element. */
  public get labels(): NodeList {
    const labels = (this.authoredControl ?? formInternalsOf(this, this.internals)).labels;
    return labels ?? this.ownerDocument.createDocumentFragment().childNodes;
  }

  /** Which constraints the value fails. */
  public get validity(): ValidityState {
    return this.validation.validity;
  }

  /** The text the browser shows for a failed constraint, or `''`. */
  public get validationMessage(): string {
    return this.validation.validationMessage;
  }

  /** Whether the element takes part in validation: `false` while it is disabled. */
  public get willValidate(): boolean {
    return this.configuredControl().disabled !== true && this.validation.willValidate;
  }

  /** Whether the value satisfies its constraints. Fires `invalid` when it does not. */
  public checkValidity(): boolean {
    return this.validation.checkValidity();
  }

  /** {@link checkValidity}, and the browser shows the failure to the user. */
  public reportValidity(): boolean {
    return this.validation.reportValidity();
  }

  /** Make the element invalid with `message`, or lift that with `''`. */
  public setCustomValidity(message: string): void {
    const state = stateOf(this);
    const control = this.validatedControl;
    state.customError = control === null ? String(message) : '';
    if (control === null) this.syncValidity();
    else control.setCustomValidity(message);
  }

  // ── Platform callbacks ─────────────────────────────────────────────────────

  // The argument is not used: when the attribute is removed while the element upgrades, WebKit reports
  // `false` and then a stale `true`. `isDisabled()` asks the element.
  public formDisabledCallback(_disabled: boolean): void {
    this.formDisabledChanged();
  }

  public formResetCallback(): void {
    this.resetFormValue();
  }

  /** The browser hands back the state of {@link formSubmission} (Back, a restored session), or text to
   * fill in (`mode` is `'autocomplete'`). A state that comes before the element can hold a value waits
   * for {@link takePendingState}. */
  public formStateRestoreCallback(
    state: File | FormData | string | null,
    mode: 'autocomplete' | 'restore'
  ): void {
    // An authored control is restored by the browser itself.
    if ((state !== null && typeof state !== 'string') || this.authoredControl !== null) return;
    if (this.formReady && mode === 'autocomplete' && state !== null) {
      this.autofillFormValue(state);
      return;
    }
    stateOf(this).pending = { state };
    if (!this.formReady) return;
    const own = this.takePendingState();
    if (own !== null) this.restoreFormState(own.state);
  }

  // ── What the element answers ───────────────────────────────────────────────

  /** The element's one `ElementInternals`, or `null` where there is none. A base that attaches it
   * already has this member, or the element overrides it: a second `attachInternals()` throws. */
  protected get internals(): ElementInternals | null {
    const state = stateOf(this);
    if (state.internals === undefined) {
      state.internals = typeof this.attachInternals === 'function' ? this.attachInternals() : null;
    }
    return state.internals;
  }

  /** The native control an author wrote inside the tag, which owns everything about the form. */
  protected get authoredControl(): NativeFormControl | null {
    return null;
  }

  /** The native control whose constraints are the element's. */
  protected get validatedControl(): NativeFormControl | null {
    return this.authoredControl;
  }

  /** The element inside that takes focus: where the browser points for a failed constraint. */
  protected get formAnchor(): HTMLElement | null {
    return null;
  }

  /** The name and constraints of the element's options object, under the attributes. */
  protected configuredControl(): ConfiguredControl {
    return NOT_CONFIGURED;
  }

  /** What the element submits now. */
  protected formSubmission(): FormSubmission {
    return { state: null, value: null };
  }

  /** The constraint the value fails, or `null`. Not asked while {@link validatedControl} answers. */
  protected formViolation(): ConstraintViolation | null {
    return null;
  }

  /** Whether the element can hold a value yet. */
  protected get formReady(): boolean {
    return true;
  }

  /** The form was reset: show the default. */
  protected resetFormValue(): void {}

  /** Show what a stored state stands for. */
  protected restoreFormState(_state: string | null): void {}

  /** Show text the browser fills in. The default reads it as a stored state. */
  protected autofillFormValue(text: string): void {
    this.restoreFormState(text);
  }

  /** The element was disabled or enabled, by itself or by a `<fieldset>`. */
  protected formDisabledChanged(): void {
    this.syncForm();
  }

  // ── What the element calls ─────────────────────────────────────────────────

  /** Whether the element is disabled by its own `disabled` attribute or by an ancestor
   * `<fieldset disabled>`. An element renders and guards its controls by this, since
   * {@link disabled} leaves the fieldset out. `configuration.disabled` is not included. */
  protected isDisabled(): boolean {
    // The attribute too: a simulated DOM may not match `:disabled` on a custom element.
    return this.disabled || this.matches(':disabled');
  }

  /** Hand the form the value and the validity as they are now. */
  protected syncForm(): void {
    this.syncSubmission();
    this.syncValidity();
  }

  /** Hand the form the value as it is now. */
  protected syncSubmission(): void {
    const { state, value } = this.formSubmission();
    formInternalsOf(this, this.internals).setFormValue(
      value,
      state === null ? null : `${this.stateOwner}${OWNER_END}${state}`
    );
  }

  /** Whose state it is. Firefox can hand an element the state of another one in the form when controls
   * were rendered since it was stored, and a switch must not take the choice of the switch beside it. */
  private get stateOwner(): string {
    return `${this.localName} ${this.name}`;
  }

  /** Hand the form the validity as it is now. */
  protected syncValidity(): void {
    const state = stateOf(this);
    const control = this.validatedControl;
    if (control !== null && state.customError !== '') {
      // Set before the control was there.
      control.setCustomValidity(state.customError);
      state.customError = '';
    }
    const violation = control === null ? this.formViolation() : null;
    if (violation === null && state.customError === '') {
      if (state.reported) formInternalsOf(this, this.internals).setValidity({});
      state.reported = false;
      return;
    }
    const anchor = violation?.anchor ?? this.formAnchor;
    formInternalsOf(this, this.internals).setValidity(
      { ...violation?.flags, ...(state.customError !== '' && { customError: true }) },
      state.customError || violation!.message,
      // An anchor outside the element throws, and a render may have replaced this one.
      anchor !== null && this.contains(anchor) ? anchor : undefined
    );
    state.reported = true;
  }

  /** The failure of a `required` control with no value, for {@link formViolation}. Without a `label`
   * the message uses the name the page gives the element. As on a native control, a disabled one
   * misses nothing. */
  protected missingValue(
    label = '',
    messages: ControlMessages = untrack(() => formMessageSource.read()),
    member: 'checked' | 'value' = 'value'
  ): ConstraintViolation | null {
    if (!this.required || this.isDisabled() || this.configuredControl().disabled === true) {
      return null;
    }
    return {
      flags: { valueMissing: true },
      message:
        messages.invalid(label || this.outsideName(), { message: '', path: [member] }) ||
        messages.validationSummary,
    };
  }

  /** The name the page gives the element from outside: its `aria-label`, else its labels' text. */
  private outsideName(): string {
    const label = this.getAttribute('aria-label');
    if (label !== null) return label;
    return Array.from(this.labels, ({ textContent }) => textContent?.trim() ?? '').join(' ');
  }

  /** The state the browser restored before the element could hold a value, once. One that belongs to
   * another element is dropped. */
  protected takePendingState(): { readonly state: string | null } | null {
    const own = stateOf(this);
    const { pending } = own;
    own.pending = null;
    const [owner, ...state] = pending?.state?.split(OWNER_END) ?? [];
    if (state.length === 0) return pending;
    return owner === this.stateOwner ? { state: state.join(OWNER_END) } : null;
  }

  /**
   * The name the entries carry, or `''` for none. A non-empty `name` attribute the host wrote wins;
   * otherwise the configured name is copied onto the tag, because the platform submits under the
   * attribute. An empty `name=""` submits nothing on the platform, so it counts as no name.
   */
  protected submitName(): string {
    const state = stateOf(this);
    const current = this.getAttribute('name') ?? '';
    if (!state.nameReflected && current !== '') return current;
    const name = this.configuredControl().name ?? '';
    if (name === '' ? state.nameReflected : current !== name) {
      state.nameWriting = true;
      if (name === '') this.removeAttribute('name');
      else this.setAttribute('name', name);
      state.nameWriting = false;
    }
    state.nameReflected = name !== '';
    return name;
  }

  /** Call from `attributeChangedCallback` for `name`: whether the host made the change, and not
   * {@link submitName}. Such a name stays in charge until the host changes it again. */
  protected hostWroteName(): boolean {
    const state = stateOf(this);
    if (state.nameWriting) return false;
    state.nameReflected = false;
    return true;
  }

  /** Apply the form members a host wrote before the tag was defined; see `upgrade-properties.ts`. */
  protected upgradeFormProperties(): void {
    upgradeProperties(this, FORM_PROPERTIES);
  }

  /** Where the validity is read. */
  private get validation(): FormInternals | NativeFormControl {
    return this.validatedControl ?? formInternalsOf(this, this.internals);
  }
}

/** The class {@link formControl} returns: `Base` with the members of a form control. */
export type FormControlClass<B> = B &
  // oxlint-disable-next-line typescript/no-explicit-any -- the shape TypeScript requires of a mixin
  (abstract new (...args: any[]) => FormControlElement) & { readonly formAssociated: true };

/**
 * Give the elements that extend `Base` the members of a native form control. See the file header for
 * what an element then answers and calls.
 *
 * ```ts
 * class RatingElement extends formControl(HTMLElement) {
 *   #value = '';
 *   get value(): string {
 *     return this.#value;
 *   }
 *   set value(value: string) {
 *     this.#value = value;
 *     this.syncForm();
 *   }
 *   protected override formSubmission() {
 *     return { state: this.#value, value: this.#value };
 *   }
 * }
 * ```
 */
// oxlint-disable-next-line typescript/no-explicit-any -- as above
export function formControl<B extends abstract new (...args: any[]) => HTMLElement>(
  Base: B
): FormControlClass<B> {
  abstract class Control extends (Base as unknown as typeof HTMLElement) {
    static readonly formAssociated = true;
  }
  const members = Object.getOwnPropertyDescriptors(FormControlElement.prototype);
  for (const [name, member] of Object.entries(members)) {
    if (!(name in Base.prototype)) Object.defineProperty(Control.prototype, name, member);
  }
  return Control as unknown as FormControlClass<B>;
}
