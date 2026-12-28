// Number input primitive: a field for a number, `<sb-number-input>`. It has the attribute form only
// (ADR-0041 §4) and submits through `ElementInternals`. Reading and writing text is `number-text.ts`,
// stepping `number-steps.ts`. Design reasoning: packages/ui/DESIGN.md, "number-input.ts".
//
// Pattern: WAI-ARIA APG "Spinbutton" (https://www.w3.org/WAI/ARIA/apg/patterns/spinbutton/), on a text
// field, with two buttons outside of the Tab order.
//
// Keyboard:
//   ArrowUp / ArrowDown       change the number by `step`
//   Page Up / Page Down       change it by `largeStep` (default ten steps)
//   Enter                     commits the text
//   everything else           edits the text, Home, End and Shift with an arrow key included
//
// Rules:
//   - `value` is the number, or `null`. It follows the typing: text that is no number makes it `null` and
//     the field `badInput`, as in a native number field, and the text stays until the user changes it.
//   - The field shows the number in the locale's format. While it has the focus it leaves the group
//     separators out, so an edited digit does not put one in the wrong place. Typed text is not touched
//     before it is committed.
//   - A number outside of `min`, `max` or `step` is kept and reported through `validity`.
//   - The wheel does nothing: there is no listener, and a text field has no such behavior.
//   - `readonly` on the inner `<input>` stops the keys and hides the buttons. `sb-declarative-form` sets it.
import {
  declaredElement,
  declareElement,
  elementFactory,
  type TextOption,
} from '@statebloom/view/element';
import {
  type ConstraintViolation,
  formControl,
  formMessageSource,
  type FormSubmission,
} from '@statebloom/view/forms';
import { type FormMessages, messageSource, type MessageSource } from '@statebloom/view/messages';
import {
  defineElement,
  html,
  ifDefined,
  live,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { composeDescribedBy } from './aria.js';
import type { AutocompleteToken } from './autocomplete.js';
import { buttonClass } from './button.js';
import { cn } from './cn.js';
import { CONTROL_MIN_BLOCK_CLASS } from './control-size.js';
import { fieldBase, fieldBorderClass, fieldSizes } from './field-classes.js';
import { fieldNotes, ownFieldLabel } from './field-label.js';
import { controlLocale } from './locale.js';
import type { NumberInputMessages } from './messages.js';
import { hasCommandModifier } from './modifier-keys.js';
import { denoise, stepFrom, stepsAround } from './number-steps.js';
import { caretInEdit, numberWriting, type NumberWriting, readPlainNumber } from './number-text.js';
import { isSecretAutocomplete } from './secret-autocomplete.js';
import { TARGET_SIZE_MIN_INLINE_CLASS } from './target-size.js';
import { TypedCommit } from './typed-commit.js';

const numberInputText: MessageSource<NumberInputMessages & FormMessages> =
  /* @__PURE__ */ messageSource(
    {
      numberInput: {
        decrease: (label) => `Decrease ${label}`.trim(),
        increase: (label) => `Increase ${label}`.trim(),
        notANumber: (example) => `Enter a number, such as ${example}.`,
        offStep: (nearest) => `Enter ${nearest.join(' or ')}.`,
        outOfRange: ({ max, min }) => {
          if (min === null) return `Enter ${max} or less.`;
          return max === null ? `Enter ${min} or more.` : `Enter a number from ${min} to ${max}.`;
        },
      },
    },
    formMessageSource
  );

const isPositive = (value: number): boolean => value > 0;

const isLocale = (value: string): boolean => {
  try {
    return Intl.getCanonicalLocales(value).length > 0;
  } catch {
    return false;
  }
};

/** What `<sb-number-input>` and `numberInput()` take. */
export const numberInputDeclaration = /* @__PURE__ */ declareElement({
  display: 'block',
  props: {
    /** The visible `<label>` of the field, and its name. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name, for a dense toolbar. */
    hideLabel: false,
    /** Ids of the elements that name the field, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the field. */
    describedby: { type: 'string' },
    /** Help that is always there, under the field and in its description. State the limits here. */
    hint: { type: 'string' },
    /** Shown under the field while `invalid` is set, and announced when it appears. */
    errorMessage: { type: 'string' },
    /** Marks the field as invalid. Text that is not a number does so by itself. */
    invalid: false,
    /** The name the form submits the number under. */
    name: { default: '', reflect: true },
    /** The number in the field, or `null`. The attribute takes it as in JavaScript (`1234.5`) and sets
     * `defaultValue`, which a form reset restores. */
    value: { type: 'number', nullable: true, defaultProperty: 'defaultValue' },
    /** The form needs a number here. Shows a ` *` after the label. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    /** The smallest number that is valid. The steps are counted from it. */
    min: { type: 'number' },
    /** The largest number that is valid. */
    max: { type: 'number' },
    /** How far an arrow key and a button change the number. Once set, a number between two steps is not
     * valid. Without it they change by 1, and any number is valid. */
    step: { type: 'number', validate: isPositive },
    /** How far Page Up and Page Down change the number. Default: ten steps. */
    largeStep: { type: 'number', validate: isPositive },
    /** The BCP 47 locale the number is read and written in. Default: `messageLocale` of the message
     * catalog, else the browser's. */
    locale: { type: 'string', validate: isLocale },
    /** Height, padding and type size: 32, 40 or 48 pixels high. */
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
    placeholder: { type: 'string' },
    /** What the browser may fill in, as an autofill token. Default: `off`. */
    autocomplete: { type: 'string' } as TextOption<AutocompleteToken>,
  },
  properties: {
    /** How the number is written: the options of `Intl.NumberFormat`, such as a currency or a unit. A
     * format that would round or shorten a number shows that number in full. */
    formatOptions: undefined as Intl.NumberFormatOptions | undefined,
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  messages: numberInputText,
  rootClass: true,
  control: { rendered: 'input[id^="sb-number-input-"]' },
});

// The text of a number runs from left to right in every script (`dir` on the input). It still stands at the
// start of the page's direction. `match-parent` would say that, but Chromium does not know it. The field is
// 8rem wide at least, and the buttons go below it where that leaves them no room: with large text.
const inputClass =
  'min-w-0 grow basis-32 font-normal [[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:text-right';

// `invisible` keeps the place, so the field does not change its width while a form is being saved.
const stepButtonsClass = 'ms-auto flex gap-2 [[readonly]~&]:invisible';
const stepButtonClass = `${TARGET_SIZE_MIN_INLINE_CLASS} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`;

let numberInputSeq = 0;

/**
 * `<sb-number-input>`: a field for a number, written as the user's locale writes it.
 *
 * ```html
 * <sb-number-input label="Weight" name="weight" min="0" step="0.5" value="2.5"></sb-number-input>
 * ```
 *
 * The user types, or steps with the arrow keys and two buttons. The element fires `input` while the
 * number changes and `change` when it is committed. `value` is a number or `null`, and the form gets
 * it as plain text (`1234.5`) in every locale.
 */
export class NumberInputElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(numberInputDeclaration))
{
  readonly #inputId = `sb-number-input-${(numberInputSeq += 1)}`;
  readonly #typed = new TypedCommit<number | null>();
  /** The text as the user typed it, until it is committed. One that is no number stays. */
  #draft: string | null = null;
  /** Whether {@link #draft} is a text that is no number. */
  #unread = false;
  /** Whether the user is in the field, which then shows the number without group separators. */
  #editing = false;
  /** The selection when the user went to another window, and the text it was in. */
  #left: { readonly selection: readonly [number, number]; readonly text: string } | undefined;
  /** Whether the mouse is down on the field, which places the caret in the text as it is. */
  #placing = false;
  /** Whether the user has left such a text, which shows the message. */
  #refused = false;
  /** The pointer press that is under way while the field has the focus. Settles after its click. */
  #press: Promise<void> | null = null;
  /** Whether the element itself writes `value`. */
  #writing = false;
  /** What the host set with `setCustomValidity()`. */
  #customError = '';
  /** Set for good once the field was a secret. */
  #secret = false;

  /** `'number'`, as on the native control. */
  public get type(): 'number' {
    return 'number';
  }

  /** Make the field invalid with `message`, or lift that with `''`. The message is the page's to show, and
   * the element leaves out its own about a text that is no number. */
  public override setCustomValidity(message: string): void {
    this.#customError = String(message);
    super.setCustomValidity(this.#customError);
    this.requestUpdate();
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.focusTarget;
  }

  get #input(): HTMLInputElement | null {
    return this.focusTarget as HTMLInputElement | null;
  }

  get #numbers(): NumberWriting {
    return numberWriting(controlLocale(this.locale), this.formatOptions);
  }

  public override disconnectedCallback(): void {
    // Not every browser fires `blur` for a field that is removed with the focus.
    this.ownerDocument.removeEventListener('pointerdown', this.#onPress, true);
    this.#editing = false;
    super.disconnectedCallback();
  }

  protected override formDisabledChanged(): void {
    if (this.isActive) this.#syncInput();
    this.requestUpdate();
  }

  // The browser empties the inner field before it tells the element, so the text is written again even
  // when `value` did not change.
  protected override resetFormValue(): void {
    this.#dropDraft();
    this.resetValues();
    this.#syncInput();
    this.requestUpdate();
  }

  protected override formSubmission(): FormSubmission {
    const text = this.value === null ? '' : String(this.value);
    return { state: this.#holdsSecret() ? null : text, value: text };
  }

  #holdsSecret(): boolean {
    this.#secret ||= isSecretAutocomplete(this.autocomplete);
    return this.#secret;
  }

  protected override restoreFormState(state: string | null): void {
    if (state === null || this.#holdsSecret()) return;
    const value = readPlainNumber(state);
    if (value !== null || state === '') this.value = value;
  }

  /** Text the browser fills in counts as typed. */
  protected override autofillFormValue(text: string): void {
    const value = this.#numbers.read(text);
    if (value !== null) this.value = value;
  }

  // As in `input.ts`: removes what the browser put back into a text field.
  protected override pageShown(): void {
    this.#syncInput();
  }

  protected override formViolation(): ConstraintViolation | null {
    if (this.#unread) return { flags: { badInput: true }, message: this.#notANumber() };
    const { max, min, step, text, value } = this;
    if (value === null) return this.missingValue(this.label, text);
    const written = (limit: number): string => this.#numbers.format(limit);
    const rangeUnderflow = min !== undefined && value < min;
    const rangeOverflow = max !== undefined && value > max;
    if (rangeUnderflow || rangeOverflow) {
      const message = text.outOfRange({
        max: max === undefined ? null : written(max),
        min: min === undefined ? null : written(min),
      });
      return { flags: { rangeOverflow, rangeUnderflow }, message };
    }
    if (step === undefined) return null;
    const [below, above] = stepsAround(value, min ?? 0, step);
    if (below === value) return null;
    const nearest = [below, above].filter((near) => near >= (min ?? near) && near <= (max ?? near));
    return { flags: { stepMismatch: true }, message: text.offStep(nearest.map(written)) };
  }

  /** The message for a text that is no number, with one in the format of the field. */
  #notANumber(): string {
    const { formatOptions, step } = this;
    const whole = step !== undefined && Number.isInteger(step);
    const example = formatOptions?.style === 'percent' ? 0.125 : whole ? 1234 : 1234.5;
    return this.text.notANumber(this.#numbers.format(example));
  }

  protected override optionChanged(name: string): void {
    if (name === 'value' && !this.#writing) this.#dropDraft();
    if (this.isActive) this.#syncInput();
  }

  #dropDraft(): void {
    this.#draft = null;
    this.#unread = false;
    this.#refused = false;
  }

  /** What the field shows: the text being typed, else the number in the locale's format. */
  #text(): string {
    const { value } = this;
    if (this.#draft !== null) return this.#draft;
    if (value === null) return '';
    return this.#editing ? this.#numbers.edit(value) : this.#numbers.format(value);
  }

  /** The user is in the field: take the group separators out, and keep the selection at its digits. */
  #startEditing(): void {
    const input = this.#input;
    if (this.#editing || input === null || input.readOnly) return;
    this.#editing = true;
    const shown = input.value;
    const text = this.#text();
    if (shown === text) return;
    const { selectionDirection, selectionEnd, selectionStart } = input;
    const left = this.#left;
    const whole = selectionStart === 0 && selectionEnd === shown.length;
    const [start, end] =
      left?.text === text && !whole && !this.#placing
        ? left.selection
        : [selectionStart, selectionEnd].map((at) => caretInEdit(shown, text, at ?? 0));
    input.value = text;
    input.setSelectionRange(start!, end!, selectionDirection ?? 'none');
    this.requestUpdate();
  }

  /** Bring the rendered field up to date, and tell the form. */
  #syncInput(): void {
    const input = this.#input;
    if (input !== null) {
      const text = this.#text();
      const disabled = this.isDisabled();
      if (input.disabled !== disabled) input.disabled = disabled;
      if (input.value !== text) input.value = text;
    }
    this.syncForm();
  }

  protected override updated(): void {
    this.toggleAttribute('data-invalid', this.invalid || this.#refused);
    this.syncForm();
  }

  protected override template(): TemplateResult {
    const { autocomplete, labelledby, max, min, placeholder, rootClass, size, text, value } = this;
    const id = this.#inputId;
    const outside =
      labelledby === undefined && this.label === undefined ? this.outsideLabel() : undefined;
    const { ariaLabel, ariaLabelledby, label } = ownFieldLabel(id, this, outside);
    const refusal = this.#refused && this.#customError === '' ? this.#notANumber() : undefined;
    const invalid = this.invalid || this.#refused;
    const { content, errorId, hintId } = fieldNotes(id, {
      errorMessage: refusal ?? (this.invalid ? this.errorMessage : undefined),
      hint: this.hint,
      invalid,
    });
    const written = value === null ? undefined : this.#numbers.format(value);
    const name = this.label ?? outside?.text ?? '';
    return html`
      ${label}
      <div class="flex flex-wrap items-center gap-2">
        <input
          aria-describedby=${composeDescribedBy(this.describedby, hintId, errorId) ?? nothing}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-label=${ariaLabel ?? nothing}
          aria-labelledby=${ariaLabelledby ?? nothing}
          aria-required=${this.required ? 'true' : nothing}
          aria-valuemax=${ifDefined(max)}
          aria-valuemin=${ifDefined(min)}
          aria-valuenow=${value ?? nothing}
          aria-valuetext=${written === undefined || written === String(value) ? nothing : written}
          autocomplete=${autocomplete ?? 'off'}
          class=${cn(
            fieldBase,
            inputClass,
            CONTROL_MIN_BLOCK_CLASS[size],
            fieldSizes[size],
            fieldBorderClass(invalid),
            rootClass
          )}
          data-testid=${this.testId ?? nothing}
          dir="ltr"
          ?autofocus=${this.autofocus}
          ?disabled=${this.isDisabled()}
          id=${id}
          inputmode=${min !== undefined && min >= 0 ? 'decimal' : nothing}
          placeholder=${ifDefined(placeholder)}
          role="spinbutton"
          type="text"
          .value=${live(this.#text())}
          @blur=${this.#onBlur}
          @change=${this.#onCommit}
          @dblclick=${this.#onDoubleClick}
          @focus=${this.#onFocus}
          @input=${this.#onInput}
          @keydown=${this.#onKeydown}
          @mousedown=${this.#onMouseDown}
        />
        <div class=${stepButtonsClass}>
          ${this.#stepButton(-1, '\u2212', text.decrease(name))}
          ${this.#stepButton(1, '+', text.increase(name))}
        </div>
      </div>
      ${content}
    `;
  }

  /** Not natively disabled at a limit: a screen reader's focus would be lost with the last step. */
  #stepButton(direction: -1 | 1, sign: string, name: string): TemplateResult {
    return html`<button
      aria-disabled=${ifDefined(this.#next(direction * this.#step) === null ? 'true' : undefined)}
      aria-label=${name}
      class=${buttonClass({ class: stepButtonClass, size: this.size, variant: 'outline' })}
      data-number-step=${direction}
      ?disabled=${this.isDisabled()}
      tabindex="-1"
      type="button"
      @click=${this.#onStepClick}
      @mousedown=${this.#keepFocus}
      @pointerdown=${this.#onPointerDown}
    >
      <span aria-hidden="true">${sign}</span>
    </button>`;
  }

  get #step(): number {
    return this.step ?? 1;
  }

  #next(by: number): number | null {
    return stepFrom(this.value, by, this);
  }

  /** The user changes the number by `by`. */
  #stepBy(by: number): void {
    if (this.#unread) {
      // There is no number to start from, and the text is the user's.
      this.#commit();
      return;
    }
    const next = this.#next(by);
    if (next === null) return;
    const before = this.value;
    this.#typed.take(this); // this change includes the typed one
    this.#dropDraft();
    this.value = next;
    this.emit('input');
    if (this.value !== before) this.emit('change');
  }

  /** The user is done with the text: write the number in the locale's format, or say what is wrong. */
  #commit(): void {
    if (this.#unread) {
      this.#refuse();
    } else if (this.#draft !== null) {
      this.#draft = null;
      this.#syncInput();
      this.requestUpdate();
    }
    if (this.#typed.take(this)) this.emit('change');
  }

  /** Show the message about the text. It moves what is below, and a press on a submit button there takes
   * the focus before its click: the message waits for that, or the click would miss the button. */
  #refuse(): void {
    const draft = this.#draft;
    const show = (): void => {
      if (!this.#unread || this.#draft !== draft) return;
      this.#refused = true;
      this.requestUpdate();
    };
    if (this.#press === null) show();
    else void this.#press.then(show);
  }

  readonly #onInput = (event: InputEvent): void => {
    event.stopPropagation();
    const before = this.value;
    const wasUnread = this.#unread;
    const text = (event.currentTarget as HTMLInputElement).value;
    const empty = text.trim() === '';
    const value = empty ? null : this.#numbers.read(text);
    this.#draft = text;
    this.#unread = value === null && !empty;
    this.#refused = false;
    this.#writing = true;
    this.value = value;
    this.#writing = false;
    this.syncForm();
    this.requestUpdate();
    // From empty to a text that is no number `value` stays `null`, and the field is still another one.
    if (value === before && this.#unread === wasUnread) return;
    this.#typed.edit(this, before, () => this.emit('input', event));
  };

  readonly #onCommit = (event: Event): void => {
    event.stopPropagation();
    this.#commit();
  };

  readonly #onFocus = (): void => {
    this.ownerDocument.addEventListener('pointerdown', this.#onPress, true);
    if (!this.#placing) this.#startEditing();
  };

  /** The browser focuses the field before it places the caret, so the text changes when the button is let
   * go. That is early enough for a double click to find the number in one piece. */
  readonly #onMouseDown = (): void => {
    if (this.#editing) return;
    this.#placing = true;
    const placed = (): void => {
      if (this.#hasFocus()) this.#startEditing();
      this.#placing = false;
    };
    this.ownerDocument.addEventListener('mouseup', placed, { capture: true, once: true });
  };

  /** A double click takes the word under the pointer. Firefox ends it at the decimal separator, and no
   * browser counts the minus sign in. */
  readonly #onDoubleClick = (): void => {
    if (!this.#unread) this.#input?.select();
  };

  #hasFocus(): boolean {
    return (this.getRootNode() as Document | ShadowRoot).activeElement === this.#input;
  }

  readonly #onBlur = (): void => {
    this.ownerDocument.removeEventListener('pointerdown', this.#onPress, true);
    // When the user goes to another window the field keeps the focus of its page, and the browser would
    // put the caret back into a text that is another one now.
    const input = this.#input;
    this.#left =
      this.#editing && input !== null && this.#hasFocus()
        ? { selection: [input.selectionStart ?? 0, input.selectionEnd ?? 0], text: input.value }
        : undefined;
    this.#editing = false;
    this.#syncInput();
    this.requestUpdate();
    this.#commit();
  };

  readonly #onPress = (event: PointerEvent): void => {
    const document = event.currentTarget as Document;
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#press = promise;
    const listening = new AbortController();
    const end = (): void => {
      listening.abort();
      // The browser fires `click` in the task of `pointerup`.
      setTimeout(() => {
        if (this.#press === promise) this.#press = null;
        resolve();
      }, 0);
    };
    for (const type of ['pointerup', 'pointercancel']) {
      document.addEventListener(type, end, { capture: true, signal: listening.signal });
    }
  };

  readonly #onKeydown = (event: KeyboardEvent): void => {
    // The Enter that ends a composition, see `date-picker.ts`.
    if (event.isComposing || event.keyCode === 229) return;
    this.#startEditing(); // where the mouse button was let go out of reach
    if (event.key === 'Enter') {
      this.#commit(); // and the browser submits the form
      return;
    }
    if (hasCommandModifier(event) || event.shiftKey || this.#input?.readOnly !== false) return;
    const step = this.#step;
    const largeStep = Math.max(step, this.largeStep ?? denoise(step * 10, step));
    let by: number;
    switch (event.key) {
      case 'ArrowUp':
        by = step;
        break;
      case 'ArrowDown':
        by = -step;
        break;
      case 'PageUp':
        by = largeStep;
        break;
      case 'PageDown':
        by = -largeStep;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.#stepBy(by);
  };

  readonly #onStepClick = (event: MouseEvent): void => {
    if (this.#input?.readOnly !== false) return;
    const { numberStep } = (event.currentTarget as HTMLElement).dataset;
    this.#stepBy(Number(numberStep) * this.#step);
  };

  /** A press leaves the focus where it is, and so the typed text uncommitted. */
  readonly #keepFocus = (event: MouseEvent): void => event.preventDefault();

  /** The mouse focuses the field, as it does in a native one. A finger would open the keyboard. */
  readonly #onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') this.focus();
  };
}

/**
 * `<sb-number-input>` for a lit template. `onInput` and `onChange` receive the number, or `null`:
 *
 * ```ts
 * numberInput({ label: 'Seats', min: 1, step: 1, value: seats(), onChange: (n) => seats.set(n) });
 * ```
 */
export const numberInput = /* @__PURE__ */ elementFactory(NumberInputElement, 'number-input');

/** StateBloom's default tag for the number input (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineNumberInput} to register under another. */
export const NUMBER_INPUT_DEFAULT_TAG = 'sb-number-input';

/**
 * Register {@link NumberInputElement} under `tag` (default {@link NUMBER_INPUT_DEFAULT_TAG}). Registration
 * is caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineNumberInput(tag: `${string}-${string}` = resolveTag('number-input')): void {
  defineElement(tag, NumberInputElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-number-input': NumberInputElement;
  }
}
