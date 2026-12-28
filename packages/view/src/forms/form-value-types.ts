// The types of a `defineView` field (`form-value.ts`). Apart from it, so that `define-view-types.ts`
// can name them and `defineView` still loads no form code.
import type { OutsideLabel } from '../outside-label.js';
import type { ReadonlySignal } from '../signals.js';
import type { FormControlElement } from './form-control.js';
import type { InputSource } from './value-events.js';

/** What `formValue()` takes: the type of the value, by its default, and how it becomes text. */
export interface FormValueOptions<T> {
  /**
   * A selector for the control inside: what takes focus, clicks on a `<label>` of the element, and the
   * browser's message about a failed constraint. The first match counts. Default: the first `input`,
   * `select`, `textarea`, `button` or element with a `tabindex`.
   */
  readonly control?: string;
  /** The value without a `value` attribute, a `defaultValue` or a change. */
  readonly default: T;
  /** Whether a `required` field with this value counts as not filled in. Default: `''`, `null` and an
   * empty array do. */
  isEmpty?(value: T): boolean;
  /**
   * Read the `value` attribute, and what {@link stringify} stored. Throw for text that is no value. A
   * string or a number has a conversion of its own, the one of `props`; any other type needs both.
   */
  parse?(text: string): T;
  /** The value as text: what the browser stores for the Back button, and what the form submits unless
   * {@link submit} says otherwise. */
  stringify?(value: T): string;
  /** What the form gets under the element's name: text, `null` for no entry, or a `FormData` whose
   * entries name themselves. */
  submit?(value: T, name: string): FormData | string | null;
}

/** Text and numbers convert by themselves. A choice such as `'sm' | 'lg'` does not: any text can come. */
export type ValueConversion<T> = [T] extends [string]
  ? string extends T
    ? unknown
    : RequiredConversion<T>
  : [T] extends [number]
    ? number extends T
      ? unknown
      : RequiredConversion<T>
    : RequiredConversion<T>;
interface RequiredConversion<T> {
  parse(text: string): T;
  stringify(value: T): string;
}

/** What `formValue()` returns, for the `formAssociated` option of `defineView`. */
export interface FormAssociation<T> {
  /** Called by `defineView` with the class it generated; returns the one to register. */
  extend(View: CustomElementConstructor, definition: object): CustomElementConstructor;
  readonly options: FormValueOptions<T>;
}

/** A constraint the value fails. */
export interface FieldViolation {
  /** A selector for the element inside the browser points at, where that is not the field's control. */
  readonly anchor?: string;
  /** The `ValidityState` flags that are true, for example `{ rangeOverflow: true }`. */
  readonly flags: ValidityStateFlags;
  /** The text the browser shows. */
  readonly message: string;
}

/** `host.field` in the `state()` of a form-associated view. */
export interface FormField<T> {
  /** The user committed the value: fire `change`, unless it is what it was at the last commit. */
  change(): void;
  /** The user chose a value in one step, as in a list or on a checkbox: {@link input}, then
   * {@link change}. */
  choose(value: T): void;
  /** What a form reset restores. */
  readonly defaultValue: ReadonlySignal<T>;
  /** Whether the field is disabled, by itself or by a `<fieldset>` around it. */
  readonly disabled: ReadonlySignal<boolean>;
  /**
   * The user is changing the value: store it and fire `input`. Nothing happens when it is the value
   * already or the field is disabled. Pass the platform's event, whose `data`, `inputType` and
   * `isComposing` the new one takes over.
   */
  input(value: T, original?: Event | InputSource): void;
  /** The `<label>` elements outside that point at the element. The template puts their text on the
   * control, which the browser does not do for a control inside. */
  readonly label: ReadonlySignal<OutsideLabel | undefined>;
  /** Run `listener` after a form reset, for state beside the value. */
  onReset(listener: () => void): void;
  /** Run `listener` after the browser restored a value (Back, a reopened tab, autofill). */
  onRestore(listener: () => void): void;
  /** Whether the element has the `required` attribute. An empty value then fails by itself. */
  readonly required: ReadonlySignal<boolean>;
  /** Write the value from code. No event fires. */
  set(value: T): void;
  /** Say which constraint the value fails, or `null`. The function runs again when a signal it reads
   * changes. The last one given counts. */
  validate(violation: () => FieldViolation | null): void;
  /** The current value. */
  readonly value: ReadonlySignal<T>;
}

/** The members of a native control that a form-associated view has. */
export interface FormViewMembers<T> extends Pick<
  FormControlElement,
  | 'checkValidity'
  | 'disabled'
  | 'form'
  | 'labels'
  | 'name'
  | 'reportValidity'
  | 'required'
  | 'setCustomValidity'
  | 'validationMessage'
  | 'validity'
  | 'willValidate'
> {
  /** What a form reset restores. The `value` attribute sets it. */
  defaultValue: T;
  /** The current value. A write replaces what the user entered and fires nothing. */
  value: T;
}

/** What `state()` finds on the host of a form-associated view, beside the members of
 * `DefineViewHost`. */
export interface FormViewHost<T> extends FormViewMembers<T> {
  readonly field: FormField<T>;
}
