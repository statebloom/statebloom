// OTP input: a one-time-code input drawn as N boxes over a single real `<input>`. Design reasoning
// (why not N inputs): packages/ui/DESIGN.md, "otp-input.ts". It has the attribute form only: the boxes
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

/** What `<sb-otp-input>` and `otpInput()` take. */
export const otpInputDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:block',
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
    /** How many digits the code has, and how many boxes are drawn. Six is common for a login code. A code
     * with fewer is invalid. */
    length: 6,
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  // On the boxes. The real field has to stay invisible.
  rootClass: true,
  control: { rendered: 'input[id^="sb-otp-input-"]' },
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

/** The `pattern` of a whole code. Unlike `minlength`, which only judges what the user typed last, it also
 * holds for text a script wrote, and `sanitizeCode` writes some. */
const codePattern = (length: number): string => `[0-9]{${length}}`;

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

// Both sizes are minimums. Each box is a `<span>` with one character: the line height of SC 1.4.12 makes
// its line taller and the letter spacing makes it wider, and a fixed size would cut that off. The one
// `<input>` lies over all boxes, so it is as high as they are: never under `--sb-target-min`.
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
    'sb:flex sb:min-h-[max(calc(var(--spacing)*12),var(--sb-target-min,24px))] sb:min-w-10 sb:items-center sb:justify-center sb:rounded-control sb:border sb:text-lg sb:font-semibold sb:tabular-nums',
    disabled
      ? 'sb:border-border-control sb:bg-surface sb:text-text-muted sb:forced-colors:[border-color:GrayText] sb:forced-colors:[color:GrayText]'
      : filled
        ? 'sb:border-border-strong sb:bg-surface-muted sb:text-app-fg'
        : 'sb:border-border-control sb:bg-surface sb:text-app-fg',
    active &&
      !disabled &&
      'sb:group-focus-within/sb:outline sb:group-focus-within/sb:outline-focus sb:group-focus-within/sb:outline-offset-1 sb:group-focus-within/sb:outline-focus-ring sb:forced-colors:group-focus-within/sb:[outline-color:Highlight]',
    invalid && 'sb:border-2 sb:border-destructive sb:forced-colors:border-dashed',
    disabled && !invalid && 'sb:forced-colors:border-dotted'
  );
}

let otpInputSeq = 0;

/**
 * `<sb-otp-input>`: a one-time code in one field, drawn as a box per digit.
 *
 * ```html
 * <sb-otp-input label="Code" name="code" hint="We sent it by email." required></sb-otp-input>
 * ```
 *
 * It takes typed, pasted and autofilled digits in any script and drops everything else. It submits the
 * code under `name`, fires `input` for every change and `change` when the field is left or takes Enter,
 * and is empty after Back.
 */
export class OtpInputElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(otpInputDeclaration))
{
  /** Internal wiring for `<label for>` and `aria-describedby`, as in `input.ts`. */
  readonly #otpId = `sb-otp-input-${(otpInputSeq += 1)}`;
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
      const pattern = codePattern(this.length);
      if (input.pattern !== pattern) input.pattern = pattern;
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
      <div class="group/sb sb:relative sb:inline-flex">
        <input
          aria-describedby=${ifDefined(composeDescribedBy(this.describedby, hintId, errorId))}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-label=${ifDefined(naming.ariaLabel)}
          aria-labelledby=${ifDefined(naming.ariaLabelledby)}
          autocomplete="one-time-code"
          ?autofocus=${this.autofocus}
          class="sb:absolute sb:inset-0 sb:z-raised sb:h-full sb:w-full sb:cursor-text sb:border-0 sb:bg-transparent sb:font-[family-name:inherit] sb:text-base sb:text-transparent sb:caret-transparent sb:forced-color-adjust-none sb:selection:bg-transparent sb:selection:text-transparent sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring sb:disabled:cursor-not-allowed sb:forced-colors:focus:[outline-color:Highlight]"
          data-testid=${ifDefined(this.testId)}
          ?disabled=${disabled}
          id=${id}
          inputmode="numeric"
          pattern=${codePattern(length)}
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
          class=${cn('sb:pointer-events-none sb:flex sb:flex-wrap sb:gap-2', this.rootClass)}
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
 * `<sb-otp-input>` for a lit template. `onInput` and `onChange` receive the code. Write `value` on every
 * render to drive the field, for example to clear it after a refused code:
 *
 * ```ts
 * otpInput({ label: 'Code', value: code(), onInput: (next) => code.set(next) });
 * ```
 */
export const otpInput = /* @__PURE__ */ elementFactory(OtpInputElement, 'otp-input');

/** StateBloom's default tag for the OTP input (the `sb-*` prefix, ADR-0006 §2). Pass an explicit
 * tag to {@link defineOtpInput} to register under another. */
export const OTP_INPUT_DEFAULT_TAG = 'sb-otp-input';

/**
 * Register {@link OtpInputElement} under `tag` (default {@link OTP_INPUT_DEFAULT_TAG}). Like
 * `input.ts`/`textarea.ts`'s `defineInput()`/`defineTextarea()`: caller-invoked and tree-shake-safe
 * (guarded and idempotent via `defineElement`).
 */
export function defineOtpInput(tag: `${string}-${string}` = resolveTag('otp-input')): void {
  defineElement(tag, OtpInputElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-otp-input': OtpInputElement;
  }
}
