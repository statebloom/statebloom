// Checkbox primitive: a `FormAssociatedElement` wrapping one `<button type="button" role="checkbox">`,
// registered through `defineElement('sb-checkbox', …)`. A sibling of `switch.ts`, built the same
// way; read that file's header for what they share (the `<button>` choice, the double-toggle
// suppression, `name` on the host, the label wiring). Design reasoning: packages/ui/DESIGN.md,
// "checkbox.ts".
//
// Pattern: WAI-ARIA APG "Checkbox" (https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/), including
// the mixed state.
//
// Keyboard:
//   Space    toggle.
//   Enter    does not toggle; it submits the associated form (`requestSubmit()`, so validation runs),
//            as on a native checkbox. This differs from `switch.ts`. The handler always calls
//            `preventDefault()` on Enter, which cancels the native button activation click, and
//            skips the submit while disabled or during IME composition. Modifier keys do not change it.
//
// Rules:
//   - State: `data-state` is `checked|unchecked|indeterminate`; `aria-checked` mirrors it as
//     `true|false|mixed`.
//   - Activation semantics: activating an indeterminate checkbox always yields `checked=true` and
//     clears `indeterminate`, as a native checkbox does.
//   - Form value: `serializeFormValue` returns `value` (default `'on'`) when checked and `null` when
//     not. `indeterminate` never affects it.
//   - The Space handler calls `preventDefault()` to suppress the button's native click.
//   - `required`: `aria-required`, a visible ` *` after the label and `valueMissing` reported through
//     `ElementInternals` while unchecked (`constraintViolation`); `invalid`/`errorMessage` are
//     consumer-owned, as on `input.ts`.
//   - Indicator glyphs: CSS-drawn `aria-hidden` spans (a rotated two-border square, a filled bar),
//     never inline SVG. The state is never carried by a glyph alone.
//   - Card layout: `layout: 'card'` changes only `template()`. It nests the same button inside the
//     `<label>`, so the whole card is the click target and there is still one focusable element. The
//     card also rings via `has-[:focus-visible]:`. Forced colors: `border-2` plus `Highlight`.
//     Disabled text uses `data-[disabled]:text-text-muted`, never opacity on the card. No `h-*`;
//     `w-full`/`min-w-0`.
import {
  html,
  ifDefined,
  nothing,
  setDefaultDisplay,
  tag as resolveTag,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view/view';
import { cn } from './cn.js';
import { fieldErrorMessage, fieldLabel, requiredMarker } from './field-label.js';
import { defineElement } from '@statebloom/view/view';
import {
  type ConstraintViolation,
  FormAssociatedElement,
  type FormSchemaResult,
} from '@statebloom/view/forms';

/** `'inline'` (label and box as siblings) or `'card'` (the whole rendered control is the
 * label/click target; see the file header). Purely visual; changes no role, ARIA, keyboard, or form
 * behavior. The `layout` axis selects arrangement; `variant` is the naming spine's visual weight
 * (`primary`/`outline`/`ghost`/`subtle`). */
export type CheckboxLayout = 'card' | 'inline';

/** Configuration for `<sb-checkbox>`. */
export interface CheckboxConfiguration {
  /** Controlled checked state. */
  readonly checked: boolean;
  /**
   * Escape-hatch extra classes on the checkbox control: **the override contract** (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically beats the primitive's own default.
   */
  readonly class?: string;
  readonly disabled?: boolean;
  /** Shown under the control while `invalid` is set; announced when it appears and named by
   * `aria-describedby`. Consumer-owned, like `sb-input`'s. */
  readonly errorMessage?: string;
  /** Visually hides the self-owned `label` (`sr-only`) while keeping it in the accessibility tree via
   * `aria-labelledby`; see `switch`/`combobox`/`slider`'s `hideLabel`. */
  readonly hideLabel?: boolean;
  /**
   * Purely visual/ARIA "mixed" state (APG checkbox pattern's indeterminate variant), e.g. a "select
   * all" checkbox whose children are partially selected. Does not by itself change the submitted form
   * value (see file header); activating an indeterminate checkbox always resolves to `checked=true`.
   */
  readonly indeterminate?: boolean;
  /** Consumer-owned validity, like `sb-input`'s: sets `aria-invalid` on the control and the
   * bare-presence `data-invalid` on the host (ADR-0008). */
  readonly invalid?: boolean;
  /** Required accessible name, rendered as an associated `<label>` (see file header / `switch.ts`). */
  readonly label: string;
  /** Markup arrangement only; see {@link CheckboxLayout} and the file header. Defaults to
   * `'inline'`. */
  readonly layout?: CheckboxLayout;
  readonly name?: string;
  /** Called with the resulting checked state on every activation (keyboard Space or pointer click). */
  readonly onChange?: (checked: boolean) => void;
  /** The box must be checked for the owning form to be valid: sets `aria-required`, shows a visible
   * ` *` after the label (hidden from assistive tech), and fails `form.checkValidity()` with
   * `valueMissing` while unchecked (so a native submit is blocked and the control is focused). */
  readonly required?: boolean;
  readonly testId?: string;
  /** The value contributed to the owning form when checked. Defaults to `'on'`, the same default a
   * native `<input type="checkbox">` without an explicit `value` contributes. */
  readonly value?: string;
}

interface CheckboxDraft {
  readonly checked: boolean;
  readonly indeterminate: boolean;
}

type CheckboxState = 'checked' | 'indeterminate' | 'unchecked';

const boxBase =
  'relative inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-control border p-0 transition-colors duration-fast ease-standard focus:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50 data-[state=unchecked]:border-border-control data-[state=unchecked]:bg-surface data-[state=checked]:border-transparent data-[state=checked]:bg-[color:var(--accent-strong)] data-[state=indeterminate]:border-transparent data-[state=indeterminate]:bg-[color:var(--accent-strong)] data-[invalid]:data-[state=unchecked]:border-2 data-[invalid]:data-[state=unchecked]:border-destructive forced-colors:data-[invalid]:data-[state=unchecked]:border-dashed';

// Rotated two-border square → checkmark stroke; see the file header on indicator glyphs.
// RTL posture (design_system_authoring.md §5j): `border-b-2 border-r-2` is a deliberate physical
// exception and must not be logicalised to `border-e-2`. These borders are not layout; they are the
// checkmark glyph, and a checkmark is a direction-neutral symbol with the same shape in Arabic and
// Hebrew UIs as in English ones. `border-e-2` would mirror the tick into a backwards stroke under
// `dir=rtl`. The `-translate-y-0.5` optical recentre is block-axis and likewise unaffected by
// direction. The same holds for the `indeterminateMarkClass` bar below, which is symmetric anyway.
const checkMarkClass =
  'block h-2.5 w-1.5 -translate-y-0.5 rotate-45 border-b-2 border-r-2 border-[color:var(--accent-contrast)]';
// Short bar → indeterminate dash. Drawn as a border, like the check mark: forced colors replace a
// background fill with the page colour, which would leave the box looking unchecked.
const indeterminateMarkClass = 'block h-0 w-2.5 border-t-2 border-[color:var(--accent-contrast)]';

// The card layout's outer `<label>` classes. Rules: the file header's card layout note;
// reasoning: packages/ui/DESIGN.md (structure, focus, forced colors, disabled, no fixed height).
const cardClass =
  'inline-flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-surface border p-3 text-start transition-colors duration-fast ease-standard has-[:focus-visible]:ring-focus has-[:focus-visible]:ring-focus-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface data-[state=unchecked]:border-border data-[state=unchecked]:bg-surface data-[state=checked]:border-[color:var(--accent-strong)] data-[state=checked]:bg-accent-soft data-[state=indeterminate]:border-[color:var(--accent-strong)] data-[state=indeterminate]:bg-accent-soft data-[disabled]:cursor-not-allowed forced-colors:data-[state=checked]:border-2 forced-colors:data-[state=checked]:[border-color:Highlight] forced-colors:data-[state=indeterminate]:border-2 forced-colors:data-[state=indeterminate]:[border-color:Highlight]';
// The card's text span: `data-[disabled]:text-text-muted`, never opacity (see the file header).
const cardLabelTextClass = 'text-sm font-medium text-app-fg data-[disabled]:text-text-muted';

// APG checkbox pattern: Space only (see the file header for the divergence from switch.ts).
const isToggleKey = (key: string): boolean => key === ' ' || key === 'Spacebar';

const stateOf = (draft: CheckboxDraft): CheckboxState => {
  if (draft.indeterminate) return 'indeterminate';
  return draft.checked ? 'checked' : 'unchecked';
};

const ariaCheckedOf = (state: CheckboxState): 'false' | 'mixed' | 'true' => {
  if (state === 'indeterminate') return 'mixed';
  return state === 'checked' ? 'true' : 'false';
};

let checkboxSeq = 0;

/** `<sb-checkbox>`: a form-associated checkbox. */
export class CheckboxElement extends FormAssociatedElement<
  CheckboxConfiguration,
  CheckboxDraft,
  boolean
> {
  readonly #checkboxId = `sb-checkbox-${(checkboxSeq += 1)}`;

  public override connectedCallback(): void {
    // Light-DOM custom elements are inline by default; an inline-flex host keeps the control and its
    // label sitting alongside surrounding content (same imperative, no-shared-stylesheet idiom as
    // `input.ts`/`switch.ts`).
    setDefaultDisplay(this, 'inline-flex');
    // The error message wraps onto its own line under the control.
    this.style.flexWrap = 'wrap';
    super.connectedCallback();
  }

  // `required` is not a native attribute on the `<button role="checkbox">`, so the host reports a
  // missing value through `ElementInternals` (the base re-reads this after every render).
  protected override constraintViolation(draft: CheckboxDraft): ConstraintViolation | null {
    const config = this.currentConfiguration;
    if (config.required !== true || config.disabled === true || draft.checked) return null;
    return {
      anchor: this.querySelector<HTMLElement>('[role="checkbox"]') ?? undefined,
      flags: { valueMissing: true },
      message: this.messages().invalid(config.label, { message: '', path: ['checked'] }),
    };
  }

  protected createDraft(configuration: CheckboxConfiguration): CheckboxDraft {
    return {
      checked: configuration.checked,
      indeterminate: configuration.indeterminate === true,
    };
  }

  /**
   * A checkbox is a state-shaped primitive, so its configuration identity is its state.
   *
   * `FormAssociatedElement.set configuration()` keeps the existing draft (re-rendering only) when the
   * old and new configurations have the same identity. That default exists to protect a text input's
   * in-progress typing: the draft there is the user's content, and a caller re-rendering for an
   * unrelated reason (see `input.ts` and the gallery's password-visibility toggle) must not clobber it.
   * The base's default identity is `undefined` for everything, i.e. "always the same entity", which is
   * the right answer for `input`/`textarea` and the wrong one here: a checkbox has no in-progress
   * authoring state to protect (each activation commits immediately via `onChange`), and `checked`/
   * `indeterminate` in the configuration are the state a caller legitimately pushes. Under the
   * default, every `.configuration =` after the first would drop a pushed state change, and
   * `checkbox-group.ts` could not update one checkbox from another's click in place.
   *
   * The identity is therefore a composite of the fields whose change must rebuild the draft:
   *   - `checked`/`indeterminate`: what `createDraft` reads.
   *   - `disabled`/`value`: `serializeFormValue` reads them, and the base caches the serialized
   *     result in `syncFormValue()`, which the same-identity path does not re-run. Omitting them would
   *     leave a `disabled`- or `value`-only change submitting a stale value.
   * `name` is not part of it: `template()` re-applies it to the host on every render, and the
   * same-identity path still renders, so it is correct without forcing a draft rebuild.
   *
   * Returns a primitive because the base compares with `Object.is`; an object literal would
   * be reference-unequal on every call and force the full path unconditionally, losing the cheap
   * in-place update for cosmetic-only changes (label/layout/testId) that `checkbox-group.ts` relies on.
   * The leading segments are booleans, so a `|` inside the caller-supplied `value` (the last segment)
   * cannot make two distinct states collide on one key.
   */
  protected override configurationIdentity(configuration: CheckboxConfiguration): unknown {
    return `${configuration.checked}|${configuration.indeterminate === true}|${configuration.disabled === true}|${configuration.value ?? 'on'}`;
  }

  protected fieldLabel(): string {
    return this.currentConfiguration.label;
  }

  // A checkbox has no internal domain validation; the boolean is always well-formed. `indeterminate`
  // is UI-only and never enters the committed value (see file header).
  protected parseDraft(draft: CheckboxDraft): FormSchemaResult<boolean> {
    return { data: draft.checked, success: true };
  }

  protected commitValue(): void {
    // No submit affordance of its own; the value flows to any associated form via ElementInternals
    // (the base's `syncFormValue`, driven by `serializeFormValue` below). Nothing to do here, the
    // same no-op as `input.ts`/`switch.ts`.
  }

  // Checkbox-shaped form semantics: present (the configured value, default `'on'`) when checked,
  // absent (`null`) when unchecked; `indeterminate` never affects this, matching a native
  // `<input type="checkbox">`'s `FormData` contribution.
  protected override serializeFormValue(draft: CheckboxDraft): string | null {
    // A configuration-disabled control contributes nothing, like a native disabled control.
    if (this.currentConfiguration.disabled === true || !draft.checked) return null;
    return this.currentConfiguration.value ?? 'on';
  }

  // The stored form value is the configured value when checked and absent when not (above), so a
  // restored state is "checked" iff it is present. A restored checkbox is not indeterminate.
  protected override restoreDraft(_draft: CheckboxDraft, state: string | null): CheckboxDraft {
    return { checked: state !== null, indeterminate: false };
  }

  protected template(): TemplateResult {
    const config = this.currentConfiguration;
    const disabled = this.disabled || config.disabled === true;
    const state = stateOf(this.draft);
    const labelId = `${this.#checkboxId}-label`;
    const errorId = `${this.#checkboxId}-error`;
    const invalid = config.invalid === true;
    const showError = invalid && Boolean(config.errorMessage);
    // ADR-0008: mirror validity onto the host as a bare-presence data attribute (absent when valid).
    this.toggleAttribute('data-invalid', invalid);
    const error = showError
      ? fieldErrorMessage(errorId, config.errorMessage!, 'basis-full')
      : nothing;

    // Form participation flows through this host element's own `name` content attribute (see
    // `switch.ts`'s header); the inner `<button>` stays nameless/valueless (`type="button"`).
    if (config.name) {
      this.setAttribute('name', config.name);
    } else {
      this.removeAttribute('name');
    }

    // The card layout is a separate branch (never a shared abstraction with the inline markup
    // below), so the inline markup cannot drift; see checkbox.a11y.test.ts's regression suite.
    if (config.layout === 'card') {
      // Override-contract routing (§2/§9): in card mode `config.class` merges onto the card (the
      // label), not the small indicator box. The card is "the control" a caller styling this
      // layout means, matching where `radioCardClass()`/`radioGroupCardClass()` (radio-card.ts) and
      // `checkboxGroup()`'s own class param land theirs.
      return html`
        <label class=${cn(cardClass, config.class)} ?data-disabled=${disabled} data-state=${state}>
          <button
            aria-checked=${ariaCheckedOf(state)}
            aria-describedby=${showError ? errorId : nothing}
            aria-invalid=${ifDefined(invalid ? 'true' : undefined)}
            aria-labelledby=${labelId}
            aria-required=${ifDefined(config.required === true ? 'true' : undefined)}
            class=${boxBase}
            data-state=${state}
            data-testid=${config.testId ?? nothing}
            ?data-disabled=${disabled}
            ?data-invalid=${invalid}
            ?disabled=${disabled}
            id=${this.#checkboxId}
            role="checkbox"
            type="button"
            @click=${this.#toggle}
            @keydown=${this.#onKeydown}
          >
            ${
              state === 'checked'
                ? html`<span aria-hidden="true" class=${checkMarkClass}></span>`
                : state === 'indeterminate'
                  ? html`<span aria-hidden="true" class=${indeterminateMarkClass}></span>`
                  : nothing
            }
          </button>
          <span class=${cardLabelTextClass} ?data-disabled=${disabled} id=${labelId}>
            ${config.label}${requiredMarker(config.required)}
          </span>
        </label>
        ${error}
      `;
    }

    return html`
      ${fieldLabel({
        class: cn(
          config.hideLabel
            ? visuallyHiddenClass()
            : 'me-2 self-center text-sm font-semibold text-app-fg'
        ),
        for: this.#checkboxId,
        id: labelId,
        label: config.label,
        required: config.required,
      })}
      <button
        aria-checked=${ariaCheckedOf(state)}
        aria-describedby=${showError ? errorId : nothing}
        aria-invalid=${ifDefined(invalid ? 'true' : undefined)}
        aria-labelledby=${labelId}
        aria-required=${ifDefined(config.required === true ? 'true' : undefined)}
        class=${cn(boxBase, config.class)}
        data-state=${state}
        data-testid=${config.testId ?? nothing}
        ?data-disabled=${disabled}
        ?data-invalid=${invalid}
        ?disabled=${disabled}
        id=${this.#checkboxId}
        role="checkbox"
        type="button"
        @click=${this.#toggle}
        @keydown=${this.#onKeydown}
      >
        ${
          state === 'checked'
            ? html`<span aria-hidden="true" class=${checkMarkClass}></span>`
            : state === 'indeterminate'
              ? html`<span aria-hidden="true" class=${indeterminateMarkClass}></span>`
              : nothing
        }
      </button>
      ${error}
    `;
  }

  readonly #toggle = (): void => {
    const config = this.currentConfiguration;
    if (this.disabled || config.disabled) return;
    // Native parity (see the file header on activation semantics): an indeterminate checkbox always
    // resolves to checked on activation; otherwise it is a plain checked/unchecked flip. Either way,
    // `indeterminate` is cleared: a user activation always yields a concrete boolean.
    const next = this.draft.indeterminate ? true : !this.draft.checked;
    this.updateDraft({ checked: next, indeterminate: false });
    config.onChange?.(next);
  };

  readonly #onKeydown = (event: KeyboardEvent): void => {
    // A held key repeats `keydown`; one physical press activates once. Cancelling the repeat also
    // stops the browser activating the inner button on it. Only the keys this handler owns.
    if (event.repeat && (event.key === 'Enter' || isToggleKey(event.key))) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter') {
      // Cancels the native button activation click, which would otherwise reach `#toggle`.
      event.preventDefault();
      if (!event.isComposing && !this.disabled && !this.currentConfiguration.disabled) {
        this.associatedForm?.requestSubmit();
      }
      return;
    }
    if (!isToggleKey(event.key)) return;
    // Suppress the browser's own native Space activation (see packages/ui/DESIGN.md, "switch.ts", for the
    // preventDefault/activation-behavior reasoning) so exactly one toggle happens per key press.
    event.preventDefault();
    this.#toggle();
  };
}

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
