// Input OTP: a one-time-code input drawn as N boxes over a single real `<input>`. Design reasoning
// (why not N inputs): packages/ui/DESIGN.md, "input-otp.ts". `controlled` and `length`:
// packages/ui/README.md#input-otp-controlled-mode-and-length.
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
// Built on `FormAssociatedElement` + `defineElement`, and uses `composeDescribedBy`
// (`./aria.js`). The code lives only in the in-memory `draft`: never persisted, never logged. It is
// submitted, but never handed to the browser as restorable form state (`restorableState`), and a
// restored state is ignored (`restoreDraft`).
import {
  createRef,
  html,
  ifDefined,
  nothing,
  ref,
  setDefaultDisplay,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view/view';
import { composeDescribedBy } from './aria.js';
import { cn } from './cn.js';
import { normalizeDigits } from './digits.js';
import { fieldErrorMessage, fieldLabel } from './field-label.js';
import { defineElement } from '@statebloom/view/view';
import {
  type ConfiguredControl,
  FormAssociatedElement,
  type FormSchemaResult,
  type NativeFormControl,
  reportInput,
  reportChange,
} from '@statebloom/view/forms';
import { TypedCommit } from './typed-commit.js';

/** Configuration for `<sb-input-otp>`. */
export interface InputOtpConfiguration {
  /**
   * Escape-hatch extra classes (**the override contract**, §2/§9), applied to the visible
   * presentational surface (the boxes wrapper). They leave the intentionally invisible real
   * `<input>` unchanged (see the file header). Merged last through `cn`. Once `@statebloom/ui/merge` is
   * loaded, a conflicting consumer utility deterministically beats the primitive's own default
   * (e.g. `class: 'gap-4'` drops the `gap-2` default).
   */
  readonly class?: string;
  /**
   * Opt in to controlled mode, with `input.ts`'s `controlled` semantics:
   * {@link InputOtpConfiguration.value} becomes authoritative on every assignment whose value
   * differs from the previous one, so a caller that round-trips `onInput` into its own state can push
   * `value: ''` to clear the code after a failed verification. Omit it and the typed code is kept
   * across re-renders.
   */
  readonly controlled?: boolean;
  readonly disabled?: boolean;
  /**
   * Message shown (and wired via `aria-describedby`) when `invalid` is true. **Always pass this
   * alongside `invalid`** (the same rule as `input.ts`): the boxes' border-color+width change is
   * not sufficient on its own.
   */
  readonly errorMessage?: string;
  /**
   * Persistent help text, always visible (unlike `errorMessage`, which only shows while `invalid`).
   * Folded into `aria-describedby` alongside the error id, via {@link composeDescribedBy}, hint id
   * first, as with `input.ts`/`textarea.ts`'s `hint`.
   */
  readonly hint?: string;
  /**
   * Consumer-owned validity. Drives `aria-invalid` (a11y) and `data-invalid` (styling seam,
   * ADR-0008) on the host, plus a `forced-colors:border-dashed` channel on every box so the
   * signal survives both color-blindness and forced-colors mode. Always pair with `errorMessage`.
   */
  readonly invalid?: boolean;
  /** Required accessible label, rendered as an associated `<label>` for the one real `<input>`. */
  readonly label: string;
  /**
   * Number of digits the code carries, and the count of presentational boxes rendered. Defaults to
   * {@link DEFAULT_INPUT_OTP_LENGTH} (6), the common numeric login-code length.
   */
  readonly length?: number;
  readonly name?: string;
  readonly onInput?: (value: string) => void;
  /** Sets the native `required` attribute and shows a visible ` *` after the label text (hidden
   * from assistive tech, which hears "required" from the control). */
  readonly required?: boolean;
  readonly testId?: string;
  readonly value?: string;
}

interface InputOtpDraft {
  value: string;
}

/** Default code length: 6 digits, the common numeric login-code length (see
 * {@link InputOtpConfiguration.length}). */
export const DEFAULT_INPUT_OTP_LENGTH = 6;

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

/** `<sb-input-otp>`: a form-associated one-time-code input. */
export class InputOtpElement extends FormAssociatedElement<
  InputOtpConfiguration,
  InputOtpDraft,
  string
> {
  /**
   * Per-instance, monotonically unique id, like `input.ts`'s `#inputId`/`textarea.ts`'s
   * `#textareaId`: internal wiring for `<label for>`/`aria-describedby`, with no caller-chosen
   * override (see those files' docs for the duplicate-id reasoning). The supported external hooks are
   * `testId`, `name`, and `label`.
   */
  readonly #otpId = `sb-input-otp-${(inputOtpSeq += 1)}`;

  /** The input this instance rendered. Cloned or re-parsed markup can already hold another one before
   * the first configuration, so the DOM is never queried for it. */
  readonly #input = createRef<HTMLInputElement>();

  /** The digits of the text an IME is composing, shown in the boxes until the composition ends;
   * `undefined` when none is in progress. The draft and `onInput` see only the finished text, and the
   * input's own `.value` is left alone meanwhile: assigning it would cancel the composition. */
  #composing: string | undefined;

  /** The real input's caret or selection as of the last render. */
  #selection: OtpSelection = { end: 0, start: 0 };

  /** Ends the `selectionchange` listener when the element disconnects. */
  #listening: AbortController | undefined;

  public override connectedCallback(): void {
    // Light-DOM custom elements are inline by default; a block host makes the `w-full` control size
    // to its container, as in `input.ts`/`textarea.ts`.
    setDefaultDisplay(this, 'block');
    this.#listening?.abort();
    this.#listening = new AbortController();
    // On the document, where every engine reports the caret of the focused text control.
    this.ownerDocument.addEventListener('selectionchange', this.#handleSelectionChange, {
      signal: this.#listening.signal,
    });
    super.connectedCallback();
  }

  public override disconnectedCallback(): void {
    // Removing the focused input ends a composition without a `compositionend`.
    this.#composing = undefined;
    this.#listening?.abort();
    super.disconnectedCallback();
  }

  /**
   * Make the inherited `HTMLElement.focus()` actually do something, like `input.ts`/
   * `textarea.ts`'s `focus()`: this host is a light-DOM custom element with no `tabindex`, so
   * a bare `focus()` on it silently no-ops without delegation.
   */
  public override focus(options?: FocusOptions): void {
    const input = this.#input.value;
    if (input === undefined) {
      // Not rendered yet (no configuration assigned, or called pre-connect): fall back to the
      // inherited behavior rather than throwing, so an early call is a harmless no-op.
      super.focus(options);
      return;
    }
    input.focus(options);
  }

  /**
   * Native `form.reset()` empties this light-DOM `<input>` before the queued `formResetCallback`
   * runs (the same ordering as for Input/Textarea). When the draft already equals the
   * baseline, lit's `.value=${value}` binding sees the same last-committed value and skips the write,
   * leaving the control empty while the draft keeps the seed. Write the restored draft back whenever
   * the live DOM value disagrees with it.
   */
  public override formResetCallback(): void {
    super.formResetCallback();
    const input = this.#input.value;
    if (input !== undefined && input.value !== this.draft.value) {
      input.value = this.draft.value;
    }
    this.requestRender();
  }

  /** A render that writes `.value` moves the caret, so the boxes are rendered again when it did. */
  protected override requestRender(): void {
    super.requestRender();
    if (this.#readSelection()) {
      super.requestRender();
    }
  }

  /** `'text'`: the type of the native control inside. */
  public get type(): 'text' {
    return 'text';
  }

  protected override configuredControl(): ConfiguredControl {
    return this.configurationOrNull ?? {};
  }

  /** The native control inside has the constraints, so the browser validates it. */
  protected override get validatedControl(): NativeFormControl | null {
    return this.#input.value ?? null;
  }

  protected override draftValueOf(draft: InputOtpDraft): string {
    return draft.value;
  }

  protected override draftWithValue(_draft: InputOtpDraft, value: unknown): InputOtpDraft {
    return { value: this.#sanitize(value as string) };
  }

  protected createDraft(configuration: InputOtpConfiguration): InputOtpDraft {
    const length = configuration.length ?? DEFAULT_INPUT_OTP_LENGTH;
    return { value: sanitizeCode(configuration.value ?? '', length) };
  }

  /** `input.ts`'s `controlled` identity (see its doc for why the composite has a fixed leading
   * segment). Unflagged configurations keep the base's draft-preserving sentinel. */
  protected override configurationIdentity(configuration: InputOtpConfiguration): unknown {
    return configuration.controlled === true
      ? `controlled|${configuration.value ?? ''}`
      : undefined;
  }

  /** A smaller `length` trims a kept draft, which would otherwise carry more digits
   * than there are boxes (and submit them). Runs on both the kept-draft and rebuilt-draft paths; the
   * rebuilt one is already trimmed by `createDraft`, so this only writes when something is over. */
  protected override configurationChanged(configuration: InputOtpConfiguration): void {
    const length = configuration.length ?? DEFAULT_INPUT_OTP_LENGTH;
    if (this.draft.value.length > length) {
      this.updateDraft({ value: this.draft.value.slice(0, length) });
    }
  }

  /** The host submits the raw code, like a native text control: an empty code is an empty entry,
   * and a configuration-disabled control contributes nothing. */
  protected override serializeFormValue(draft: InputOtpDraft): string | null {
    return this.currentConfiguration.disabled === true ? null : draft.value;
  }

  /** A one-time code is never offered to the browser as restorable state (see the file header). */
  protected override restorableState(): string | null {
    return null;
  }

  /** A restored state never repopulates the code, including one stored by an older version. */
  protected override restoreDraft(): InputOtpDraft | null {
    return null;
  }

  protected fieldLabel(): string {
    return this.currentConfiguration.label;
  }

  // A code input has no internal domain rules of its own; validity (e.g. "must be exactly N
  // digits") is consumer-owned (`invalid`), the same posture `input.ts`/`textarea.ts` take. Parsing
  // always succeeds; the committed value is the raw (already-sanitized) string.
  protected parseDraft(draft: InputOtpDraft): FormSchemaResult<string> {
    return { data: draft.value, success: true };
  }

  protected commitValue(): void {
    // No submit affordance of its own; the value flows to any associated form via ElementInternals
    // (the base class does it). Nothing to do here.
  }

  /** The `name` for the inner native control. A host with a non-empty `name` is the only
   * submitter, so the inner control carries none; an empty host `name` submits nothing, so it does
   * not count. */
  #controlName(configuration: InputOtpConfiguration): string | undefined {
    const hostName = this.getAttribute('name');
    return hostName === null || hostName === '' ? configuration.name : undefined;
  }

  protected template(): TemplateResult {
    const config = this.currentConfiguration;
    const invalid = config.invalid === true;
    // ADR-0008: mirror validity onto the host as a bare-presence data attribute (absent when valid).
    this.toggleAttribute('data-invalid', invalid);

    const disabled = this.isDisabled() || config.disabled === true;
    const length = config.length ?? DEFAULT_INPUT_OTP_LENGTH;
    const value = this.draft.value;
    const shown = this.#composing ?? value;
    const hintId = `${this.#otpId}-hint`;
    const errorId = `${this.#otpId}-error`;
    const showHint = Boolean(config.hint);
    const showError = invalid && Boolean(config.errorMessage);
    // Hint id before error id, the same convention as `input.ts`/`textarea.ts`.
    const describedBy = composeDescribedBy(
      showHint ? hintId : undefined,
      showError ? errorId : undefined
    );
    const boxes = Array.from({ length }, (_unused, index) => index);

    return html`
      ${fieldLabel({
        class: 'text-sm font-semibold text-app-fg',
        for: this.#otpId,
        label: config.label,
        required: this.required,
      })}
      <div class="group relative inline-flex">
        <input
          aria-describedby=${describedBy ?? nothing}
          aria-invalid=${invalid ? 'true' : 'false'}
          autocomplete="one-time-code"
          class="absolute inset-0 z-raised h-full w-full cursor-text border-0 bg-transparent font-[family-name:inherit] text-base text-transparent caret-transparent forced-color-adjust-none selection:bg-transparent selection:text-transparent focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed forced-colors:focus:[outline-color:Highlight]"
          data-testid=${config.testId ?? nothing}
          ?disabled=${disabled}
          id=${this.#otpId}
          inputmode="numeric"
          name=${ifDefined(this.#controlName(config))}
          pattern="[0-9]*"
          ?required=${this.required}
          type="text"
          .value=${value}
          @blur=${this.#handleCommit}
          @change=${this.#handleCommit}
          @compositionend=${this.#handleCompositionEnd}
          @input=${this.#handleInput}
          @keydown=${this.#handleEnter}
          ${ref(this.#input)}
        />
        <div
          aria-hidden="true"
          class=${cn('pointer-events-none flex flex-wrap gap-2', config.class)}
        >
          ${boxes.map((index) => {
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
      ${
        showHint
          ? html`<p class="mt-1 text-xs text-text-muted" id=${hintId}>${config.hint}</p>`
          : nothing
      }
      ${showError ? fieldErrorMessage(errorId, config.errorMessage!) : nothing}
    `;
  }

  readonly #typed = new TypedCommit();

  readonly #handleInput = (event: InputEvent): void => {
    event.stopPropagation();
    const input = event.currentTarget as HTMLInputElement;
    if (event.isComposing) {
      this.#composing = this.#sanitize(input.value);
      this.#readSelection();
      this.requestRender();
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
    this.requestRender();
  };

  readonly #handleCommit = (event: Event): void => {
    event.stopPropagation();
    if (this.#typed.take(this)) reportChange(this);
  };

  /** Enter commits. The browser fires no `change` for it once a script has written the field. */
  readonly #handleEnter = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
      if (this.#typed.take(this)) reportChange(this);
    }
  };

  readonly #handleSelectionChange = (): void => {
    if (this.#readSelection()) {
      this.requestRender();
    }
  };

  /** Record the real input's selection; returns whether it changed. Offsets count the digits before
   * them, because text still being composed can hold characters the boxes do not show. */
  #readSelection(): boolean {
    const input = this.#input.value;
    if (input === undefined) {
      return false;
    }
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
    return sanitizeCode(raw, this.currentConfiguration.length ?? DEFAULT_INPUT_OTP_LENGTH);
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
    const before = this.draft.value;
    if (sanitized === before) {
      return;
    }
    this.#readSelection();
    this.updateDraft({ value: sanitized });
    this.#typed.edit(this, before, () =>
      reportInput(this, original, () => this.currentConfiguration.onInput?.(sanitized))
    );
  }
}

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
