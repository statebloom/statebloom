// Multiline sibling of the Input primitive. `input.ts`'s file header documents `InputType` as
// `email|password|search|tel|text|url`, none of which are meaningful once a control wraps text onto
// multiple lines, so this is a separate element with its own configuration type, not a
// `multiline: boolean` flag on `InputConfiguration`. A boolean flag would make
// `{ multiline: true, type: 'password' }` representable but nonsensical; the TypeScript rules
// ask for a discriminated union over a boolean to prevent that shape. `input.ts`'s `type` union
// already is that discriminant, and a second, orthogonal one on the same config object would
// re-create the problem. A native `<textarea>` also carries attributes an `<input>` does not (`rows`)
// and is sized structurally differently (see `textareaBase`'s doc below), so there is no shared base
// class that does not force one of the two to be wrong.
//
// What is shared with `input.ts`, and reused rather than re-derived, is `composeDescribedBy`
// (`./aria.js`) and the `FormAssociatedElement` + `defineElement` machinery. The label/hint/error
// markup block is not extracted into a shared "field chrome" helper: it is ~12 lines, and factoring
// it out would couple two otherwise independent elements for a duplication small enough that the
// coupling costs more than it saves.
//
// Registers through the same guarded `defineElement(...)` path (ADR-0006 §2) as `input.ts` and
// every other form element in this package.
import {
  html,
  ifDefined,
  nothing,
  setDefaultDisplay,
  tag as resolveTag,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view/view';
import { composeDescribedBy } from './aria.js';
import type { AutocompleteToken } from './autocomplete.js';
import { cn } from './cn.js';
import { fieldErrorMessage, fieldLabel } from './field-label.js';
import { isSecretAutocomplete } from './secret-autocomplete.js';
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

/** Configuration for `<sb-textarea>`. */
export interface TextareaConfiguration {
  /**
   * Forwarded verbatim to the native `autocomplete` attribute; see {@link AutocompleteToken} for the
   * accepted values. A password, one-time code or payment-card token also keeps the value out of
   * the browser's restorable form state.
   */
  readonly autocomplete?: AutocompleteToken;
  /**
   * Escape-hatch extra classes on the `<textarea>`: **the override contract** (§2/§9). Merged last
   * through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically beats the primitive's own default (e.g. `class: 'resize-none'` drops the
   * `resize-y` default; there is no dedicated config property for resize behavior, so `class` is
   * the only override surface for it).
   */
  readonly class?: string;
  /**
   * Opt in to controlled mode (as in `input.ts`): {@link TextareaConfiguration.value}
   * becomes authoritative on **every** configuration assignment, so an external write replaces what
   * is displayed even after the user has typed into the control.
   *
   * **Omit it for an uncontrolled field.** The default (uncontrolled) is the right answer for an ordinary
   * form field, where the draft is the user's in-progress content and a caller re-rendering for an
   * unrelated reason must not clobber it. See `FormAssociatedElement.configurationIdentity()`'s doc
   * for the content-shaped/state-shaped distinction this flag straddles, and
   * {@link TextareaElement.configurationIdentity} for exactly what the flag does.
   *
   * Set it when the value has an external source of truth the user's typing is only one input to:
   * an async-loaded description that arrives after the first render, or a draft rebuilt from a
   * caller-owned array that reorders/removes entries out from under an index-positional control. A
   * controlled host that round-trips each keystroke through its own state may safely re-push an
   * unchanged value while later keystrokes are still arriving: an unchanged value is an unchanged
   * identity, so the echo takes the in-place path and does not interrupt typing. Only a value that
   * actually differs rebuilds the draft.
   */
  readonly controlled?: boolean;
  readonly disabled?: boolean;
  /**
   * Message shown (and wired via `aria-describedby`) when `invalid` is true. **Always pass this
   * alongside `invalid`** (the same rule as `input.ts`): the border's color+width change is not
   * sufficient on its own.
   */
  readonly errorMessage?: string;
  /**
   * Visually hides the self-owned `label` (`sr-only`) while keeping it in the accessibility tree,
   * like `input.ts`'s `hideLabel`, for dense/compact layouts where a visible label would crowd the
   * row.
   *
   * Not a licence to drop the label: {@link TextareaConfiguration.label} stays required, stays
   * `<label for>`-associated, and stays announced. A visible label is the default.
   */
  readonly hideLabel?: boolean;
  /**
   * Persistent help text, always visible (unlike `errorMessage`, which only shows while `invalid`).
   * Rendered as its own `<p>` directly below the control, above any error message, and folded into
   * `aria-describedby` alongside the error id, via {@link composeDescribedBy}, hint id first,
   * as with `input.ts`'s `hint`.
   */
  readonly hint?: string;
  /**
   * Consumer-owned validity. Drives `aria-invalid` (a11y) and `data-invalid` (styling seam,
   * ADR-0008), and thickens the border alongside its color swap (`border-2` vs the default 1px
   * `border`) plus a `forced-colors:border-dashed` channel so the signal survives both
   * color-blindness and forced-colors mode. Always pair with `errorMessage`.
   */
  readonly invalid?: boolean;
  /** Required accessible label, rendered as an associated `<label>`. */
  readonly label: string;
  /**
   * Forwarded verbatim to the native `maxlength` attribute: the browser **refuses** the keystroke
   * past the limit. Like `input.ts`'s `maxLength`, native `maxlength` truncates input without
   * validating it: the authoritative constraint lives in the consumer's schema and this attribute is the
   * DOM's echo of it (e.g. a 20,000-code-point comment limit). Optional; omit it for no limit.
   *
   * **Authoring rule: always pair `maxLength` with a `hint` that states the limit**, as in
   * `input.ts`: a silently swallowed keystroke needs the persistent, `aria-describedby`-wired hint.
   */
  readonly maxLength?: number;
  readonly name?: string;
  readonly onInput?: (value: string) => void;
  readonly placeholder?: string;
  /** Sets the native `required` attribute and shows a visible ` *` after the label text (hidden
   * from assistive tech, which hears "required" from the control). */
  readonly required?: boolean;
  /**
   * Forwarded verbatim to the native `rows` attribute, the number of visible text lines. Purely a
   * starting-height hint (the control still grows taller via `resize-y`, see below); the browser
   * default (2) applies when omitted.
   */
  readonly rows?: number;
  /** Starting height floor, padding and type size; see {@link TextareaSize}. Defaults to `'md'`. */
  readonly size?: TextareaSize;
  readonly testId?: string;
  readonly value?: string;
}

/** One size scale everywhere (§1), the same steps as `input`'s `size`: padding and type size match
 * an `<sb-input>` of the same size, and the starting height floor grows with it (`md` keeps the
 * 110px floor). */
export type TextareaSize = 'sm' | 'md' | 'lg';

interface TextareaDraft {
  value: string;
}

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

let textareaSeq = 0;

/** `<sb-textarea>`: a form-associated multi-line text input. */
export class TextareaElement extends FormAssociatedElement<
  TextareaConfiguration,
  TextareaDraft,
  string
> {
  /**
   * Per-instance, monotonically unique id, like `input.ts`'s `#inputId`: internal
   * wiring for `<label for>`/`aria-describedby`, with no caller-chosen override. The
   * supported external hooks are `testId`, `name`, and the accessible name (`label`).
   */
  readonly #textareaId = `sb-textarea-${(textareaSeq += 1)}`;

  public override connectedCallback(): void {
    // Light-DOM custom elements are inline by default; a block host makes the `w-full` control size to
    // its container, as in `input.ts`.
    setDefaultDisplay(this, 'block');
    super.connectedCallback();
  }

  /**
   * Make the inherited `HTMLElement.focus()` actually do something, like `input.ts`'s
   * `focus()`: this host is a light-DOM custom element with no `tabindex`, so a
   * bare `focus()` on it silently no-ops without delegation. No `autofocus` configuration property is
   * offered here either, for the same WCAG 3.2.1 "On Focus" reasoning `input.ts` documents.
   */
  public override focus(options?: FocusOptions): void {
    const textarea = this.querySelector('textarea');
    if (textarea === null) {
      // Not rendered yet (no configuration assigned, or called pre-connect): fall back to the
      // inherited behavior rather than throwing, so an early call is a harmless no-op.
      super.focus(options);
      return;
    }
    textarea.focus(options);
  }

  /**
   * Native `form.reset()` empties this light-DOM `<textarea>` (its native default is empty) before
   * the queued `formResetCallback` runs (custom-element reactions flush when `reset()` returns). When the
   * draft already equals the baseline, lit's `.value=${draft}` binding sees the same last-committed value
   * and skips the write, leaving the control empty (and natively submitted empty) while the draft keeps
   * the seed. Write the restored draft back whenever the live DOM value disagrees with it. A differing
   * edited value is already rewritten by the re-render, so this is a no-op there.
   */
  public override formResetCallback(): void {
    super.formResetCallback();
    const textarea = this.querySelector('textarea');
    if (textarea !== null && textarea.value !== this.draft.value) {
      textarea.value = this.draft.value;
    }
  }

  /** `'textarea'`, as on the native control. */
  public get type(): 'textarea' {
    return 'textarea';
  }

  protected override configuredControl(): ConfiguredControl {
    return this.configurationOrNull ?? {};
  }

  /** The native control inside has the constraints, so the browser validates it. */
  protected override get validatedControl(): NativeFormControl | null {
    return this.querySelector('textarea');
  }

  protected override draftValueOf(draft: TextareaDraft): string {
    return draft.value;
  }

  protected override draftWithValue(_draft: TextareaDraft, value: unknown): TextareaDraft {
    return { value: value as string };
  }

  protected createDraft(configuration: TextareaConfiguration): TextareaDraft {
    return { value: configuration.value ?? '' };
  }

  /** The host submits the raw string, like a native textarea: an empty value is an empty entry, and
   * a configuration-disabled control contributes nothing. */
  protected override serializeFormValue(draft: TextareaDraft): string | null {
    return this.currentConfiguration.disabled === true ? null : draft.value;
  }

  /** The restorable state is the serialised draft, the shape `restoreDraft` reads back (and the one
   * older versions stored). It excludes the raw submission value. */
  protected override restorableState(draft: TextareaDraft): string | null {
    return this.#holdsSecret() ? null : JSON.stringify(draft);
  }

  /** A restored state never repopulates a secret, including one stored before it was a secret. */
  protected override restoreDraft(
    draft: TextareaDraft,
    state: string | null
  ): TextareaDraft | null {
    return this.#holdsSecret() ? null : super.restoreDraft(draft, state);
  }

  /** Whether an autocomplete value marks the text as a secret. Latched as in `input.ts`: once any
   * configuration has made the field a secret it stays one for the element's lifetime. */
  #holdsSecret(): boolean {
    if (isSecretAutocomplete(this.currentConfiguration.autocomplete)) this.#secretLatched = true;
    return this.#secretLatched;
  }

  #secretLatched = false;

  /**
   * The `controlled` opt-in, with the same shape as `input.ts`'s `configurationIdentity()` and
   * nothing else. Returns the base's `undefined` sentinel for every configuration that omits
   * {@link TextareaConfiguration.controlled}, so the default path is the inherited behaviour: after
   * the first assignment every `.configuration =` keeps the existing draft, and a re-render for an
   * unrelated reason cannot clobber in-progress typing.
   *
   * The composite adds a fixed leading segment to the value for the same reason that
   * `input.ts` uses one: `value` alone would return `undefined` for a controlled configuration that
   * omits `value`, which is exactly the uncontrolled sentinel, so flipping uncontrolled ->
   * controlled-with-no-value would compare equal, take the fast path, and silently ignore the
   * caller's assertion of control. `controlled|…` is never `undefined`, so the two modes can never be
   * confused for one another:
   *   - uncontrolled -> controlled: `undefined` vs `controlled|…`, always unequal, so the draft is
   *     rebuilt from `value`. Correct: the caller has just declared `value` authoritative.
   *   - controlled -> uncontrolled: `controlled|…` vs `undefined`, also always unequal, so the flip
   *     rebuilds once from the final configuration and the draft is preserved from then on.
   * Absent `value` and `value: ''` collapse to the same key: `createDraft` maps both to `''`, so
   * distinguishing them could only ever produce a spurious rebuild.
   *
   * A primitive, never an object: the base compares with `Object.is`, so a fresh object literal is
   * reference-unequal on every call and would force an unconditional draft rebuild, the behaviour
   * this override exists to avoid making the default.
   */
  protected override configurationIdentity(configuration: TextareaConfiguration): unknown {
    return configuration.controlled === true
      ? `controlled|${configuration.value ?? ''}`
      : undefined;
  }

  protected fieldLabel(): string {
    return this.currentConfiguration.label;
  }

  // A plain multiline text control has no internal domain rules; validity is consumer-owned
  // (`invalid`). Parsing always succeeds; the committed value is the raw string.
  protected parseDraft(draft: TextareaDraft): FormSchemaResult<string> {
    return { data: draft.value, success: true };
  }

  protected commitValue(): void {
    // No submit affordance of its own; the value flows to any associated form via ElementInternals
    // (the base class does it). Nothing to do here.
  }

  /** The `name` for the inner native control. A host with a non-empty `name` is the only
   * submitter, so the inner control carries none; an empty host `name` submits nothing, so it does
   * not count. */
  #controlName(configuration: TextareaConfiguration): string | undefined {
    const hostName = this.getAttribute('name');
    return hostName === null || hostName === '' ? configuration.name : undefined;
  }

  protected template(): TemplateResult {
    const config = this.currentConfiguration;
    const invalid = config.invalid === true;
    // ADR-0008: mirror validity onto the host as a bare-presence data attribute (absent when valid).
    this.toggleAttribute('data-invalid', invalid);

    // The repo's disabled contract (`aria-disabled` on role-based/non-native controls) does not apply
    // here: `disabled` drives the native `disabled` attribute on a real `<textarea>`.
    const disabled = this.isDisabled() || config.disabled === true;
    const hintId = `${this.#textareaId}-hint`;
    const errorId = `${this.#textareaId}-error`;
    const showHint = Boolean(config.hint);
    const showError = invalid && Boolean(config.errorMessage);
    // Hint id before error id, the same convention as `input.ts` and `field.ts`'s `fieldA11y()`.
    const describedBy = composeDescribedBy(
      showHint ? hintId : undefined,
      showError ? errorId : undefined
    );
    // As in `input.ts`, `visuallyHiddenClass()` (never `hidden`) keeps the label in the
    // accessibility tree.
    const labelClass =
      config.hideLabel === true ? visuallyHiddenClass() : 'text-sm font-semibold text-app-fg';

    return html`
      ${fieldLabel({
        class: labelClass,
        for: this.#textareaId,
        label: config.label,
        required: this.required,
      })}
      <textarea
        aria-describedby=${describedBy ?? nothing}
        aria-invalid=${invalid ? 'true' : 'false'}
        autocomplete=${ifDefined(config.autocomplete)}
        class=${cn(
          textareaBase,
          textareaSizes[config.size ?? 'md'],
          // As in `input.ts`'s forced-colors channel: `border-style: dashed` is never
          // color-adjusted, so it stays the invalid signal even when the color channel collapses.
          invalid
            ? 'border-2 border-destructive forced-colors:border-dashed'
            : 'border-border-control',
          config.class
        )}
        data-testid=${config.testId ?? nothing}
        ?disabled=${disabled}
        id=${this.#textareaId}
        name=${ifDefined(this.#controlName(config))}
        placeholder=${ifDefined(config.placeholder)}
        ?required=${this.required}
        maxlength=${ifDefined(config.maxLength)}
        rows=${ifDefined(config.rows)}
        .value=${this.draft.value}
        @blur=${this.#handleCommit}
        @change=${this.#handleCommit}
        @input=${this.#handleInput}
      ></textarea>
      ${
        showHint
          ? html`<p class="mt-1 text-xs text-text-muted" id=${hintId}>${config.hint}</p>`
          : nothing
      }
      ${showError ? fieldErrorMessage(errorId, config.errorMessage!) : nothing}
    `;
  }

  readonly #typed = new TypedCommit();

  readonly #handleInput = (event: Event): void => {
    event.stopPropagation();
    const before = this.value;
    const value = (event.currentTarget as HTMLTextAreaElement).value;
    this.updateDraft({ value });
    this.#typed.edit(this, before, () =>
      reportInput(this, event as InputEvent, () => this.currentConfiguration.onInput?.(value))
    );
  };

  readonly #handleCommit = (event: Event): void => {
    event.stopPropagation();
    if (this.#typed.take(this)) reportChange(this);
  };
}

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
