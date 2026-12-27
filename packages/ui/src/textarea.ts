// Multiline sibling of the Input primitive, `<sb-textarea>`: it styles a `<textarea>` the author wrote,
// or renders one from its attributes (ADR-0041 §4). The rules at the top of `input.ts` hold here too.
//
// It is a separate element and not a `multiline` flag on `<sb-input>`: no `type` of an input has a
// meaning once text wraps, a textarea has `rows`, and the two are sized differently.
import {
  type ControlAdditions,
  declaredElement,
  declareElement,
  elementFactory,
  type ElementOptions,
  type TextOption,
} from '@statebloom/view/element';
import { formControl, type FormSubmission } from '@statebloom/view/forms';
import {
  defineElement,
  html,
  ifDefined,
  live,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { composeDescribedBy } from './aria.js';
import type { AutocompleteToken } from './autocomplete.js';
import { cn } from './cn.js';
import { fieldNotes, ownFieldLabel } from './field-label.js';
import { isSecretAutocomplete } from './secret-autocomplete.js';
import { TypedCommit } from './typed-commit.js';

/** What `<sb-textarea>` and `textarea()` take. */
export const textareaDeclaration = /* @__PURE__ */ declareElement({
  display: 'block',
  props: {
    /** The visible `<label>` of the field, and its name. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name, for a dense layout. */
    hideLabel: false,
    /** Ids of the elements that name the field, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the field. */
    describedby: { type: 'string' },
    /** Help that is always there, under the field and in its description. */
    hint: { type: 'string' },
    /** Shown under the field while `invalid` is set, and announced when it appears. */
    errorMessage: { type: 'string' },
    /** Marks the field as invalid. The page decides when; say why with `errorMessage`. */
    invalid: false,
    /** The name the form submits the text under. */
    name: { default: '', reflect: true },
    /** The text in the field. The attribute sets `defaultValue`, which a form reset restores. */
    value: { default: '', defaultProperty: 'defaultValue' },
    /** The form needs a text here. Shows a ` *` after the label. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    /** The lines of text it is high to start with. The browser takes 2. */
    rows: { type: 'number' },
    /** Least height, padding and type size. */
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
    placeholder: { type: 'string' },
    /** What the browser may fill in: `on`, `off` or an autofill token such as `street-address`. */
    autocomplete: { type: 'string' } as TextOption<AutocompleteToken>,
    /** The browser refuses text past this length and says nothing, so state the limit in `hint`. */
    maxLength: { type: 'number', attribute: 'maxlength' },
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  rootClass: true,
  control: {
    authored: 'textarea',
    markup: '<label>… <textarea></textarea></label>',
    native: [
      'name',
      'value',
      'required',
      'disabled',
      'rows',
      'placeholder',
      'autocomplete',
      'maxLength',
    ],
    rendered: 'textarea',
  },
});

/** One size scale everywhere (§1), the same steps as `input`'s `size`: padding and type size match
 * an `<sb-input>` of the same size, and the starting height floor grows with it (`md` keeps the
 * 110px floor). */
export type TextareaSize = ElementOptions<typeof textareaDeclaration>['size'];

// SC 1.4.12 (Text Spacing, AA): `min-h-*`, never a fixed `h-*`. This contrasts with
// `input.ts`'s `inputBase`, which stays a fixed `h-*` because a native `<input>` never wraps its own
// content. That reasoning does not transfer here: a `<textarea>` exists to hold multi-line, wrapping
// content, so a fixed height is the failure mode SC 1.4.12 cares about (content clipped by a container
// too short for its own wrapped text). The `min-h` floor matches
// `packages/view/src/forms/form-associated-element.ts`'s `formClasses.textarea` (`min-h-[110px]`), so
// this primitive's default starting height matches the hand-rolled textareas built on `formClasses`,
// using this file's own bridged-utility naming (`bg-surface`, `text-app-fg`, …) rather than
// `formClasses`' `[color:var(--…)]` form, as `input.ts` does.
const textareaBase =
  'font-[family-name:inherit] flex w-full resize-y rounded-control border bg-surface text-app-fg placeholder:text-text-soft focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';

// size → starting floor, padding and type size (the `md` floor is the `formClasses` match above).
// Every size is 16px below `md` (`text-base`): iOS Safari zooms the page when a focused field
// computes under 16px. `sm` and `md` step down to `text-sm` from `md` up.
const textareaSizes: Record<TextareaSize, string> = {
  sm: 'min-h-20 px-3 py-1 text-base md:text-sm',
  md: 'min-h-[110px] px-3 py-2 text-base md:text-sm',
  lg: 'min-h-36 px-4 py-2.5 text-base',
};

// As in `input.ts`'s forced-colors channel: `border-style: dashed` is never color-adjusted, so it stays
// the invalid signal even when the color channel collapses.
const borderClass = (invalid: boolean): string =>
  invalid ? 'border-2 border-destructive forced-colors:border-dashed' : 'border-border-control';

let textareaSeq = 0;

/**
 * `<sb-textarea>`: a text field of several lines for a form, in one of two forms.
 *
 * ```html
 * <sb-textarea hint="Markdown works"><label>Notes <textarea name="notes"></textarea></label></sb-textarea>
 * <sb-textarea hint="Markdown works" label="Notes" name="notes"></sb-textarea>
 * ```
 *
 * In the first the author writes the `<textarea>`, which owns its text, its events and its form value;
 * the element styles it and adds the hint and the error. In the second the element renders the field,
 * submits the text under `name`, and fires `input` while the user types and `change` when the text is
 * committed.
 */
export class TextareaElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(textareaDeclaration))
{
  readonly #textareaId = `sb-textarea-${(textareaSeq += 1)}`;
  readonly #typed = new TypedCommit();
  /** Set for good once `autocomplete` named a secret, as in `input.ts`. */
  #secret = false;

  /** `'textarea'`, as on the native control. */
  public get type(): 'textarea' {
    return 'textarea';
  }

  /** The `<textarea>` an author wrote owns its text, validity and submission. */
  protected override get authoredControl(): HTMLTextAreaElement | null {
    return this.control as HTMLTextAreaElement | null;
  }

  /** The browser validates the `<textarea>` inside, whoever wrote it. */
  protected override get validatedControl(): HTMLTextAreaElement | null {
    return this.focusTarget as HTMLTextAreaElement | null;
  }

  protected override formDisabledChanged(): void {
    this.requestUpdate();
  }

  // The browser empties the inner field before it tells the element, so the text is written again even
  // when `value` did not change.
  protected override resetFormValue(): void {
    this.resetValues();
    this.#syncTextarea();
  }

  protected override restoreFormState(state: string | null): void {
    if (state !== null && !this.#holdsSecret()) this.value = state;
  }

  protected override autofillFormValue(text: string): void {
    this.value = text;
  }

  protected override formSubmission(): FormSubmission {
    if (this.control !== null) return { state: null, value: null };
    const { value } = this;
    return { state: this.#holdsSecret() ? null : value, value };
  }

  #holdsSecret(): boolean {
    this.#secret ||= isSecretAutocomplete(this.autocomplete);
    return this.#secret;
  }

  protected override constrainOption(name: string, value: unknown): unknown {
    // A native field without a `maxlength` says -1.
    return name === 'maxLength' && (value as number) < 0 ? undefined : value;
  }

  protected override optionChanged(): void {
    if (this.isActive) this.#syncTextarea();
  }

  /** Bring the text and the constraints of the rendered field up to date, and tell the form. */
  #syncTextarea(): void {
    const textarea = this.control === null ? this.validatedControl : null;
    if (textarea !== null) {
      const { required, value } = this;
      const disabled = this.isDisabled();
      if (textarea.required !== required) textarea.required = required;
      if (textarea.disabled !== disabled) textarea.disabled = disabled;
      if (textarea.value !== value) textarea.value = value;
    }
    this.syncForm();
  }

  protected override updated(): void {
    this.toggleAttribute(
      'data-invalid',
      this.control === null ? this.invalid : this.control.hasAttribute('data-invalid')
    );
    this.syncForm();
  }

  protected override decorate(): ControlAdditions {
    const { content, errorId, hintId } = fieldNotes(this.#textareaId, this);
    return {
      attributes: { 'aria-invalid': this.invalid ? 'true' : undefined },
      // `font-normal`: a CSS reset lets a control inherit the weight of the `<label>` around it.
      class: cn(
        textareaBase,
        'font-normal',
        textareaSizes[this.size],
        borderClass(this.invalid),
        this.rootClass
      ),
      content,
      describedBy: [this.describedby, hintId, errorId],
      labelClass: 'block text-sm font-semibold text-app-fg',
    };
  }

  protected override template(): TemplateResult {
    const { invalid, labelledby } = this;
    // The types are written out because lit-analyzer cannot read the ones derived from the declaration.
    const {
      autocomplete,
      maxLength,
      placeholder,
      rows,
    }: {
      readonly autocomplete: string | undefined;
      readonly maxLength: number | undefined;
      readonly placeholder: string | undefined;
      readonly rows: number | undefined;
    } = this;
    const id = this.#textareaId;
    const { ariaLabel, ariaLabelledby, label } = ownFieldLabel(
      id,
      this,
      labelledby === undefined && this.label === undefined ? this.outsideLabel() : undefined
    );
    const { content: notes, errorId, hintId } = fieldNotes(id, this);
    return html`
      ${label}
      <textarea
        aria-describedby=${composeDescribedBy(this.describedby, hintId, errorId) ?? nothing}
        aria-invalid=${invalid ? 'true' : 'false'}
        aria-label=${ariaLabel ?? nothing}
        aria-labelledby=${ariaLabelledby ?? nothing}
        autocomplete=${ifDefined(autocomplete)}
        class=${cn(textareaBase, textareaSizes[this.size], borderClass(invalid), this.rootClass)}
        data-testid=${this.testId ?? nothing}
        ?autofocus=${this.autofocus}
        ?disabled=${this.isDisabled()}
        id=${id}
        maxlength=${ifDefined(maxLength)}
        placeholder=${ifDefined(placeholder)}
        ?required=${this.required}
        rows=${ifDefined(rows)}
        .value=${live(this.value)}
        @blur=${this.#onCommit}
        @change=${this.#onCommit}
        @input=${this.#onInput}
      ></textarea>
      ${notes}
    `;
  }

  readonly #onInput = (event: InputEvent): void => {
    event.stopPropagation();
    const before = this.value;
    this.value = (event.currentTarget as HTMLTextAreaElement).value;
    this.#typed.edit(this, before, () => this.emit('input', event));
  };

  readonly #onCommit = (event: Event): void => {
    event.stopPropagation();
    if (this.#typed.take(this)) this.emit('change');
  };
}

/** `<sb-textarea>` for a lit template. `onInput` and `onChange` receive the text. */
export const textarea = /* @__PURE__ */ elementFactory(TextareaElement, 'textarea');

/** StateBloom's default tag for the textarea (the `sb-*` prefix, ADR-0006 §2). Pass an explicit
 * tag to {@link defineTextarea} to register under another. */
export const TEXTAREA_DEFAULT_TAG = 'sb-textarea';

/**
 * Register {@link TextareaElement} under `tag` (default {@link TEXTAREA_DEFAULT_TAG}). Like
 * `input.ts`'s `defineInput()`: caller-invoked and tree-shake-safe (guarded and idempotent via
 * `defineElement`).
 */
export function defineTextarea(tag: `${string}-${string}` = resolveTag('textarea')): void {
  defineElement(tag, TextareaElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-textarea': TextareaElement;
  }
}
