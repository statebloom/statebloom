// Checkbox primitive: a box that is on, off or mixed, `<sb-checkbox>`. It styles an
// `<input type="checkbox">` the author wrote, or renders one `<button type="button" role="checkbox">` and
// submits through `ElementInternals` (ADR-0041 §4). A sibling of `switch.ts`, whose header has what they
// share (the `<button>`, `name` on the tag, `required`, the events). Design reasoning:
// packages/ui/DESIGN.md, "checkbox.ts".
//
// Pattern: WAI-ARIA APG "Checkbox" (https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/), including
// the mixed state.
//
// Keyboard:
//   Space    toggle.
//   Enter    does not toggle; it submits the associated form as on a native checkbox, by a click on its
//            default button, or with `requestSubmit()` when it has none. This differs from `switch.ts`.
//            It does nothing while the box or the default button is disabled, or during IME composition.
//            Modifier keys do not change it.
//
// Rules:
//   - Activating a mixed box always gives `checked=true` and clears `indeterminate`, as a native checkbox
//     does. A form reset brings the mixed state back that the user resolved.
//   - `indeterminate` never affects what the form gets.
//   - Card layout: only the rendered form has it, since it needs markup around the control.
import {
  type ControlAdditions,
  declaredElement,
  declareElement,
  elementFactory,
  type ElementOptions,
} from '@statebloom/view/element';
import {
  type ConstraintViolation,
  formControl,
  formMessageSource,
  type FormSubmission,
} from '@statebloom/view/forms';
import type { ControlMessages, MessageSource } from '@statebloom/view/messages';
import {
  defineElement,
  html,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { composeDescribedBy } from './aria.js';
import { authoredBoxClass, checkboxMarkup, handleCheckboxKey } from './checkbox-markup.js';
import { cn } from './cn.js';
import { authoredFieldClass, fieldErrorMessage } from './field-label.js';
import { TARGET_ROW_CLASS } from './target-size.js';

const checkboxMessages: MessageSource<ControlMessages> = formMessageSource;

/** What `<sb-checkbox>` and `checkbox()` take. */
export const checkboxDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:inline-flex',
  props: {
    /** The text beside the box, and its name. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name. */
    hideLabel: false,
    /** Ids of the elements that name the box, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the box. */
    describedby: { type: 'string' },
    /** Shown under the box while `invalid` is set, and announced when it appears. */
    errorMessage: { type: 'string' },
    /** Marks the box as invalid. The page decides when. */
    invalid: false,
    /** The name the form submits `value` under. */
    name: { default: '', reflect: true },
    /** What the form submits while the box is checked. */
    value: 'on',
    /** The box has to be checked for its form to be valid. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    /** Whether the box is checked. The attribute sets `defaultChecked`, which a form reset restores. */
    checked: { default: false, defaultProperty: 'defaultChecked' },
    /** The label beside the box, or a card around both that is one click target. */
    layout: { type: ['card', 'inline'], default: 'inline' },
  },
  properties: {
    /** Shows neither on nor off, as a "select all" over a mixed list. The next activation checks the box. */
    indeterminate: false as boolean,
  },
  events: { input: 'native', change: 'native' },
  current: ['indeterminate'],
  formValue: 'checked',
  messages: checkboxMessages,
  rootClass: true,
  control: {
    authored: 'input[type="checkbox"]',
    markup: '<label>… <input type="checkbox"></label>',
    native: ['name', 'value', 'required', 'disabled', 'checked', 'indeterminate'],
    rendered: '[role="checkbox"]',
  },
});

/** `'inline'` (label and box side by side) or `'card'` (the whole card is the label and the click
 * target). It changes no role, key or form behavior. */
export type CheckboxLayout = ElementOptions<typeof checkboxDeclaration>['layout'];

let checkboxSeq = 0;

/**
 * `<sb-checkbox>`: a checkbox for a form, in one of two forms.
 *
 * ```html
 * <sb-checkbox><label><input type="checkbox" name="terms" required> I accept</label></sb-checkbox>
 * <sb-checkbox label="I accept" name="terms" required></sb-checkbox>
 * ```
 *
 * In the first the author writes a native checkbox, which owns its state, its events and its form
 * value; the element gives it its look and adds the error. In the second the element renders the box,
 * submits `value` under `name` while it is checked, and fires `input` and `change` from the tag after
 * the user toggled it. `checked` and `indeterminate` read and write the state in both.
 */
export class CheckboxElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(checkboxDeclaration))
{
  readonly #checkboxId = `sb-checkbox-${(checkboxSeq += 1)}`;
  /** The box's name, for the validity message. */
  #name = '';
  /** Whether the user resolved a mixed state that a form reset brings back. */
  #wasMixed = false;

  /** `'checkbox'`, as on the native control. */
  public get type(): 'checkbox' {
    return 'checkbox';
  }

  /** The checkbox an author wrote owns its state, validity and submission. */
  protected override get authoredControl(): HTMLInputElement | null {
    return this.control as HTMLInputElement | null;
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.focusTarget;
  }

  protected override formDisabledChanged(): void {
    if (this.isActive) this.syncForm();
    this.requestUpdate();
  }

  protected override resetFormValue(): void {
    this.resetValues();
    if (this.#wasMixed) this.indeterminate = true;
  }

  // Off has a state of its own, as in `switch.ts`. A restored box is not mixed.
  protected override restoreFormState(state: string | null): void {
    if (state === null && !this.isActive) return;
    this.checked = state === 'on';
    this.indeterminate = false;
  }

  protected override formSubmission(): FormSubmission {
    const { checked } = this;
    return this.control === null
      ? { state: checked ? 'on' : 'off', value: checked ? this.value : null }
      : { state: null, value: null };
  }

  protected override formViolation(): ConstraintViolation | null {
    return this.checked ? null : this.missingValue(this.#name, this.text, 'checked');
  }

  protected override optionChanged(name: string): void {
    if (name === 'indeterminate') this.#wasMixed = false;
    if (this.isActive) this.syncForm();
  }

  protected override updated(): void {
    this.toggleAttribute(
      'data-invalid',
      this.control === null ? this.invalid : this.control.hasAttribute('data-invalid')
    );
    this.syncForm();
  }

  protected override decorateTag(): { readonly class: string } {
    // The error message wraps onto its own line under the control.
    const authored = this.authoredControl !== null;
    return {
      class: cn('sb:flex-wrap', authored && authoredFieldClass),
    };
  }

  protected override decorate(): ControlAdditions {
    const errorId = this.#errorId;
    return {
      attributes: { 'aria-invalid': this.invalid ? 'true' : undefined },
      class: cn(authoredBoxClass, this.rootClass),
      content: this.#error(errorId),
      describedBy: [this.describedby, errorId],
      labelClass: `sb:inline-flex sb:items-center sb:gap-2 sb:text-sm sb:font-semibold sb:text-app-fg ${TARGET_ROW_CLASS}`,
    };
  }

  protected override template(): TemplateResult {
    const { checked, indeterminate, label, labelledby } = this;
    const outside =
      label === undefined && labelledby === undefined ? this.outsideLabel() : undefined;
    this.#name = label ?? outside?.text ?? '';
    const errorId = this.#errorId;
    return html`
      ${checkboxMarkup({
        autofocus: this.autofocus,
        class: this.rootClass,
        describedBy: composeDescribedBy(this.describedby, errorId),
        disabled: this.isDisabled(),
        hideLabel: this.hideLabel,
        id: this.#checkboxId,
        invalid: this.invalid,
        label,
        labelledby,
        layout: this.layout,
        onKeydown: this.#onKeydown,
        onToggle: this.#toggle,
        outside,
        required: this.required,
        state: indeterminate ? 'indeterminate' : checked ? 'checked' : 'unchecked',
        testId: this.testId,
      })}
      ${this.#error(errorId)}
    `;
  }

  /** The id of the error text, while it shows. */
  get #errorId(): string | undefined {
    return this.invalid && this.errorMessage ? `${this.#checkboxId}-error` : undefined;
  }

  #error(id: string | undefined): TemplateResult | typeof nothing {
    return id === undefined ? nothing : fieldErrorMessage(id, this.errorMessage!, 'sb:basis-full');
  }

  readonly #toggle = (): void => {
    if (this.isDisabled()) return;
    const mixed = this.indeterminate;
    const wasMixed = this.#wasMixed || mixed;
    this.checked = mixed || !this.checked;
    this.indeterminate = false;
    this.#wasMixed = wasMixed;
    this.emit('input');
    this.emit('change');
  };

  readonly #onKeydown = (event: KeyboardEvent): void => {
    handleCheckboxKey(event, this.#toggle, this.isDisabled() ? null : this.form);
  };
}

/**
 * `<sb-checkbox>` for a lit template. `onChange` and `onInput` receive the new state:
 *
 * ```ts
 * checkbox({ checked: accepted(), label: 'I accept', onChange: (on) => accepted.set(on) });
 * ```
 */
export const checkbox = /* @__PURE__ */ elementFactory(CheckboxElement, 'checkbox');

/** StateBloom's default tag for the checkbox (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag
 * to {@link defineCheckbox} to register under another. */
export const CHECKBOX_DEFAULT_TAG = 'sb-checkbox';

/**
 * Register {@link CheckboxElement} under `tag` (default {@link CHECKBOX_DEFAULT_TAG}). Registration
 * is caller-invoked rather than a module-load side effect, so the module stays tree-shakeable;
 * mirrors @statebloom/view's `defineTooltip()`/`defineMenu()`. Guarded and idempotent via
 * `defineElement` (the form-associated variant is required; see the file header).
 */
export function defineCheckbox(tag: `${string}-${string}` = resolveTag('checkbox')): void {
  defineElement(tag, CheckboxElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-checkbox': CheckboxElement;
  }
}
