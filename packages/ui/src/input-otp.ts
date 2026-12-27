// Input OTP: a one-time-code input drawn as N boxes over a single real `<input>`. Design reasoning
// (why not N inputs): packages/ui/DESIGN.md, "input-otp.ts". It has the attribute form only: the boxes
// need a positioned wrapper around the field, which an author's own `<input>` does not have.
//
// Architecture. Read this before touching the DOM shape below.
//   - Exactly one real `<input>` holds the whole value and carries the label, description,
//     `autocomplete="one-time-code"` and `inputmode`. It is the only accessible field and the only
//     Tab stop.
//   - The boxes are `aria-hidden="true"` `<span>`s that display characters of that value. The real
//     input sits on top (`absolute inset-0 z-raised`) and covers the whole box row, so every click
//     lands on it.
//   - The real input is never `opacity-0`, which would hide its focus ring. It is made invisible with
//     `border-0 bg-transparent text-base text-transparent caret-transparent` (`text-base`: a
//     focused field below 16px makes iOS Safari zoom the page) and keeps
//     `focus:ring-focus focus:ring-focus-ring` on the element that holds focus.
//   - Forced colors would repaint that transparent text over the boxes (Chromium), so the input opts
//     out with `forced-color-adjust-none` and names a system color for its focus outline itself.
//     `selection:*-transparent` keeps the native selection highlight off the boxes in every mode.
//   - Paste, auto-advance and Backspace are the native behaviour of that one input; there is no
//     focus-moving code. The highlighted boxes are derived from that input's own caret and selection
//     (`selectionchange`), which its transparent paint hides, and are display only.
//
// The element never stores or logs the code. It is submitted, but never handed to the browser as
// restorable form state, and a restored state is ignored. Chromium also keeps the text of the inner
// `<input>` and puts it back, so `pageShown()` empties the field again. The browser still writes the
// submission value to its session files, unless the owning form has `autocomplete="off"`.
import { declaredElement, declareElement, elementFactory } from '@statebloom/view/element';
import { formControl, type FormSubmission } from '@statebloom/view/forms';
import {
  defineElement,
  html,
  ifDefined,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { composeDescribedBy } from './aria.js';
import { cn } from './cn.js';
import { normalizeDigits } from './digits.js';
import { fieldNotes, ownFieldLabel } from './field-label.js';
import { TypedCommit } from './typed-commit.js';

/** What `<sb-input-otp>` and `inputOtp()` take. */
export const inputOtpDeclaration = /* @__PURE__ */ declareElement({
  display: 'block',
  props: {
    /** The visible `<label>` of the field, and its name. */
    label: { type: 'string' },
    /** Ids of the elements that name the field, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the field. */
    describedby: { type: 'string' },
    /** Help that is always there, under the boxes and in the field's description. */
    hint: { type: 'string' },
    /** Shown under the boxes while `invalid` is set, and announced when it appears. */
    errorMessage: { type: 'string' },
    /** Marks the field as invalid. The page decides when; say why with `errorMessage`. */
    invalid: false,
    /** The name the form submits the code under. */
    name: { default: '', reflect: true },
    /** The code. What is read has only ASCII digits, and at most `length` of them. The attribute sets
     * `defaultValue`, which a form reset restores. */
    value: { default: '', defaultProperty: 'defaultValue' },
    /** The form needs a code here. Shows a ` *` after the label. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    /** How many digits the code has, and how many boxes are drawn. Six is common for a login code. */
    length: 6,
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  // On the boxes. The real field has to stay invisible.
  rootClass: true,
  control: { rendered: 'input[id^="sb-input-otp-"]' },
});

/**
 * Turn every Unicode decimal digit of `raw` into its ASCII digit (an IME in full-width mode types
 * `１２３`), drop everything else, then truncate to `length`. The single sanitization rule for
 * both typed keystrokes and paste. There is no separate paste handler (see the file header): a
 * paste fires the same native `input` event a keystroke does, with `.value` already containing the
 * pasted text, so one function covers "reject a non-digit character", "strip whitespace/punctuation
 * out of a pasted, formatted code (`123 456`, `123-456`)", and "never exceed `length`" uniformly.
 */
function sanitizeCode(raw: string, length: number): string {
  return normalizeDigits(raw).replaceAll(/\D+/gu, '').slice(0, length);
}

/** The digits the caret (`start === end`) or selection of the real input spans, as box indices. */
interface OtpSelection {
  readonly end: number;
  readonly start: number;
}

/**
 * Whether the next keystroke edits the box at `index`: every selected box, or with a bare caret the
 * box the next digit lands in, clamped to the last box so the caret after a complete code still
 * highlights one.
 */
function isActiveBox(index: number, { end, start }: OtpSelection, length: number): boolean {
  return start < end ? index >= start && index < end : index === Math.min(start, length - 1);
}

// SC 1.4.12 (Text Spacing, AA): `min-h-12 min-w-10`, never a fixed `h-*`/`w-*`. Unlike `input.ts`'s
// real `<input>` (exempt because a native text field never wraps its own value), each box here is a
// plain `<span>`, a flowed-text container, holding a single character. That character can never wrap
// onto a second line, but the SC 1.4.12 line-height override (1.5x) still grows the line box a single
// line of text occupies, and a fixed height would clip that taller line, the same reason
// `date-picker.ts`'s trigger `<button>` uses `min-h-10` (see that file's comment). `min-w` is the
// equivalent floor for the width axis: SC 1.4.12's letter-spacing override (0.12em) adds trailing
// space after a lone character in most browser implementations, so a fixed width has the same latent
// clipping risk as a fixed height. `min-h-12 min-w-10` gives an initial size close to `input.ts`'s
// `h-10` while remaining a floor, never a ceiling, on both axes.
//
// Forced colors: "filled" is signalled by the character's own presence, not a color-only
// distinction, so it needs no forced-colors companion channel (unlike `date-picker.ts`'s day-cell
// selected state, whose only signal is a raw background color). "Active" (see `isActiveBox`)
// follows `date-picker.ts`'s idiom: an `outline` (a different rendered box, not a color-only cue)
// shown only while the real input has focus (`group-focus-within:`, gated on the `group relative`
// wrapper below), with an explicit `forced-colors:[outline-color:Highlight]` so it resolves to the
// platform's "this is the active thing" system color rather than disappearing with the rest of the
// author palette. "Invalid" matches `input.ts`/`textarea.ts`:
// `border-2 border-destructive forced-colors:border-dashed`; border-style is never color-adjusted,
// so it survives forced colors even though `border-destructive` itself does not. "Disabled" is only a
// muted text colour in normal colours, so forced colors add `GrayText` and a dotted border; an invalid
// disabled box stays dashed.
function otpBoxClass(options: {
  active: boolean;
  disabled: boolean;
  filled: boolean;
  invalid: boolean;
}): string {
  const { active, disabled, filled, invalid } = options;
  return cn(
    'flex min-h-12 min-w-10 items-center justify-center rounded-control border text-lg font-semibold tabular-nums',
    disabled
      ? 'border-border-control bg-surface text-text-muted forced-colors:[border-color:GrayText] forced-colors:[color:GrayText]'
      : filled
        ? 'border-border-strong bg-surface-muted text-app-fg'
        : 'border-border-control bg-surface text-app-fg',
    active &&
      !disabled &&
      'group-focus-within:outline group-focus-within:outline-focus group-focus-within:outline-offset-1 group-focus-within:outline-focus-ring forced-colors:group-focus-within:[outline-color:Highlight]',
    invalid && 'border-2 border-destructive forced-colors:border-dashed',
    disabled && !invalid && 'forced-colors:border-dotted'
  );
}

let inputOtpSeq = 0;

/**
 * `<sb-input-otp>`: a one-time code in one field, drawn as a box per digit.
 *
 * ```html
 * <sb-input-otp label="Code" name="code" hint="We sent it by email." required></sb-input-otp>
 * ```
 *
 * It takes typed, pasted and autofilled digits in any script and drops everything else. It submits the
 * code under `name`, fires `input` for every change and `change` when the field is left or takes Enter,
 * and is empty after Back.
 */
export class InputOtpElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(inputOtpDeclaration))
{
  /** Internal wiring for `<label for>` and `aria-describedby`, as in `input.ts`. */
  readonly #otpId = `sb-input-otp-${(inputOtpSeq += 1)}`;
  readonly #typed = new TypedCommit();

  /** The digits of the text an IME is composing, shown in the boxes until the composition ends;
   * `undefined` when none is in progress. `value` and the events see only the finished text, and the
   * input's own `.value` is left alone meanwhile: assigning it would cancel the composition. */
  #composing: string | undefined;

  /** The real input's caret or selection as of the last render. */
  #selection: OtpSelection = { end: 0, start: 0 };

  public override connectedCallback(): void {
    super.connectedCallback();
    // On the document, where every engine reports the caret of the focused text control.
    this.ownerDocument.addEventListener('selectionchange', this.#handleSelectionChange);
  }

  public override disconnectedCallback(): void {
    // Removing the focused input ends a composition without a `compositionend`.
    this.#composing = undefined;
    this.ownerDocument.removeEventListener('selectionchange', this.#handleSelectionChange);
    super.disconnectedCallback();
  }

  /** `'text'`: the type of the native control inside. */
  public get type(): 'text' {
    return 'text';
  }

  /** The input this instance rendered. Cloned markup holds another one, with the id of its original. */
  protected override get focusTarget(): HTMLInputElement | null {
    return this.querySelector<HTMLInputElement>(`input[id="${this.#otpId}"]`);
  }

  /** The browser validates the `<input>` inside, which has the constraints. */
  protected override get validatedControl(): HTMLInputElement | null {
    return this.focusTarget;
  }

  protected override formDisabledChanged(): void {
    this.requestUpdate();
  }

  // The browser empties the inner field before it tells the element, so the code is written again even
  // when `value` did not change.
  protected override resetFormValue(): void {
    this.resetValues();
    this.#syncInput();
    this.requestUpdate();
  }

  protected override autofillFormValue(text: string): void {
    this.value = text;
  }

  protected override pageShown(): void {
    this.#syncInput();
  }

  /** The code is never offered to the browser as restorable state, and `restoreFormState()` is not
   * overridden: a state is ignored. */
  protected override formSubmission(): FormSubmission {
    return { state: null, value: this.value };
  }

  protected override constrainOption(name: string, value: unknown): unknown {
    return (name === 'value' || name === 'defaultValue') && typeof value === 'string'
      ? this.#sanitize(value)
      : value;
  }

  protected override optionChanged(): void {
    if (this.isActive) this.#syncInput();
  }

  /** Bring the text and the constraints of the field up to date, and tell the form. */
  #syncInput(): void {
    const input = this.validatedControl;
    if (input !== null) {
      const { required, value } = this;
      const disabled = this.isDisabled();
      if (input.required !== required) input.required = required;
      if (input.disabled !== disabled) input.disabled = disabled;
      if (input.value !== value && this.#composing === undefined) input.value = value;
    }
    this.syncForm();
  }

  /** A render that writes `.value` moves the caret, so the boxes are rendered again when it did. */
  protected override updated(): void {
    this.toggleAttribute('data-invalid', this.invalid);
    this.syncForm();
    if (this.#readSelection()) this.requestUpdate();
  }

  protected override template(): TemplateResult {
    const { invalid, label, labelledby, length, value } = this;
    const disabled = this.isDisabled();
    const id = this.#otpId;
    const shown = this.#composing ?? value;
    const naming = ownFieldLabel(
      id,
      this,
      label === undefined && labelledby === undefined ? this.outsideLabel() : undefined
    );
    const { content: notes, errorId, hintId } = fieldNotes(id, this);
    return html`
      ${naming.label}
      <div class="group relative inline-flex">
        <input
          aria-describedby=${ifDefined(composeDescribedBy(this.describedby, hintId, errorId))}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-label=${ifDefined(naming.ariaLabel)}
          aria-labelledby=${ifDefined(naming.ariaLabelledby)}
          autocomplete="one-time-code"
          ?autofocus=${this.autofocus}
          class="absolute inset-0 z-raised h-full w-full cursor-text border-0 bg-transparent font-[family-name:inherit] text-base text-transparent caret-transparent forced-color-adjust-none selection:bg-transparent selection:text-transparent focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed forced-colors:focus:[outline-color:Highlight]"
          data-testid=${ifDefined(this.testId)}
          ?disabled=${disabled}
          id=${id}
          inputmode="numeric"
          pattern="[0-9]*"
          ?required=${this.required}
          type="text"
          .value=${value}
          @blur=${this.#handleCommit}
          @change=${this.#handleCommit}
          @compositionend=${this.#handleCompositionEnd}
          @input=${this.#handleInput}
          @keydown=${this.#handleEnter}
        />
        <div
          aria-hidden="true"
          class=${cn('pointer-events-none flex flex-wrap gap-2', this.rootClass)}
        >
          ${Array.from({ length }, (_unused, index) => {
            const filled = index < shown.length;
            const isActive = isActiveBox(index, this.#selection, length);
            return html`<span
              class=${otpBoxClass({ active: isActive, disabled, filled, invalid })}
              data-otp-active=${isActive ? '' : nothing}
              data-otp-index=${index}
              >${filled ? shown[index] : ''}</span
            >`;
          })}
        </div>
      </div>
      ${notes}
    `;
  }

  readonly #handleInput = (event: InputEvent): void => {
    event.stopPropagation();
    const input = event.currentTarget as HTMLInputElement;
    if (event.isComposing) {
      this.#composing = this.#sanitize(input.value);
      this.#readSelection();
      this.requestUpdate();
      return;
    }
    this.#commitInput(input, event);
  };

  readonly #handleCompositionEnd = (event: CompositionEvent): void => {
    this.#composing = undefined;
    this.#commitInput(event.currentTarget as HTMLInputElement, {
      data: event.data,
      inputType: 'insertCompositionText',
    });
    this.requestUpdate();
  };

  readonly #handleCommit = (event: Event): void => {
    event.stopPropagation();
    if (this.#typed.take(this)) this.emit('change');
  };

  /** Enter commits. The browser fires no `change` for it once a script has written the field. */
  readonly #handleEnter = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
      if (this.#typed.take(this)) this.emit('change');
    }
  };

  readonly #handleSelectionChange = (): void => {
    if (this.#readSelection()) {
      this.requestUpdate();
    }
  };

  /** Record the real input's selection; returns whether it changed. Offsets count the digits before
   * them, because text still being composed can hold characters the boxes do not show. */
  #readSelection(): boolean {
    const input = this.validatedControl;
    if (input === null) return false;
    const digitsBefore = (offset: number | null): number =>
      this.#sanitize(input.value.slice(0, offset ?? input.value.length)).length;
    const start = digitsBefore(input.selectionStart);
    const end = digitsBefore(input.selectionEnd);
    if (start === this.#selection.start && end === this.#selection.end) {
      return false;
    }
    this.#selection = { end, start };
    return true;
  }

  #sanitize(raw: string): string {
    return sanitizeCode(raw, this.length);
  }

  #commitInput(
    input: HTMLInputElement,
    original: Partial<Pick<InputEvent, 'data' | 'inputType' | 'isComposing'>>
  ): void {
    const sanitized = this.#sanitize(input.value);
    // Only touch `.value` when sanitization changed something (a non-digit character was
    // typed/pasted, or the paste overflowed `length`): a plain, already-clean digit keystroke never
    // gets its value reassigned, which leaves the browser's own native caret placement (the
    // auto-advance behavior; see the file header) alone rather than fighting it.
    // The assignment moves the caret to the end, so it is put back after the digits it followed.
    if (sanitized !== input.value) {
      const typed = input.value.slice(0, input.selectionStart ?? input.value.length);
      const caret = this.#sanitize(typed).length;
      input.value = sanitized;
      input.setSelectionRange(caret, caret);
    }
    // Nothing changed: a rejected character, or the `input` Firefox fires after `compositionend`.
    const before = this.value;
    if (sanitized === before) {
      return;
    }
    this.#readSelection();
    this.value = sanitized;
    this.#typed.edit(this, before, () => this.emit('input', original));
  }
}

/**
 * `<sb-input-otp>` for a lit template. `onInput` and `onChange` receive the code. Write `value` on every
 * render to drive the field, for example to clear it after a refused code:
 *
 * ```ts
 * inputOtp({ label: 'Code', value: code(), onInput: (next) => code.set(next) });
 * ```
 */
export const inputOtp = /* @__PURE__ */ elementFactory(InputOtpElement, 'input-otp');

/** StateBloom's default tag for the input OTP (the `sb-*` prefix, ADR-0006 §2). Pass an explicit
 * tag to {@link defineInputOtp} to register under another. */
export const INPUT_OTP_DEFAULT_TAG = 'sb-input-otp';

/**
 * Register {@link InputOtpElement} under `tag` (default {@link INPUT_OTP_DEFAULT_TAG}). Like
 * `input.ts`/`textarea.ts`'s `defineInput()`/`defineTextarea()`: caller-invoked and tree-shake-safe
 * (guarded and idempotent via `defineElement`).
 */
export function defineInputOtp(tag: `${string}-${string}` = resolveTag('input-otp')): void {
  defineElement(tag, InputOtpElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-input-otp': InputOtpElement;
  }
}
