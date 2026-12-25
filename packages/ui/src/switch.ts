// Switch primitive: an on/off control. A `FormAssociatedElement` (`formAssociated = true`) that
// wraps one `<button type="button" role="switch">`, registered through
// `defineElement('sb-switch', …)`. Design reasoning: packages/ui/DESIGN.md, "switch.ts".
//
// Pattern: WAI-ARIA APG "Switch" (https://www.w3.org/WAI/ARIA/apg/patterns/switch/): `role="switch"`
// with `aria-checked="true"|"false"`.
//
// Keyboard:
//   Space / Enter   toggle
//
// Rules:
//   - The control is a native `<button>`, never a `tabindex` div, and always `type="button"` so it
//     never submits a form.
//   - Space/Enter are handled in an explicit `@keydown` that calls `preventDefault()`, which stops
//     the button's native click so one key press toggles once. Pointer clicks reach `@click`.
//   - Form value: `serializeFormValue` returns `value` (default `'on'`) when on and `null` when off,
//     so an off switch is absent from `FormData`. Form participation is the host's alone, so `name`
//     is set on the host element, not the inner button.
//   - State: `data-state="on"|"off"`. `disabled` sets native `disabled` plus a `data-disabled`
//     mirror.
//   - `required`: `aria-required`, a visible ` *` after the label and `valueMissing` reported through
//     `ElementInternals` while off (`constraintViolation`); `invalid`/`errorMessage` are
//     consumer-owned, as on `input.ts`.
//   - `label` is required and wired through `aria-labelledby` (a `<label for>` does not name a
//     `<button>`); `for` stays for click-to-activate. The thumb is `aria-hidden`.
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
import { fieldErrorMessage, fieldLabel } from './field-label.js';
import { TARGET_SIZE_MIN_BLOCK_CLASS } from './target-size.js';
import { defineElement } from '@statebloom/view/view';
import {
  type ConstraintViolation,
  FormAssociatedElement,
  type FormSchemaResult,
} from '@statebloom/view/forms';

/** Configuration for `<sb-switch>`. */
export interface SwitchConfiguration {
  /** Controlled checked state. */
  readonly checked: boolean;
  /**
   * Escape-hatch extra classes on the switch control: **the override contract** (§2/§9). Merged
   * last through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically beats the primitive's own default.
   */
  readonly class?: string;
  readonly disabled?: boolean;
  /** Shown under the control while `invalid` is set; announced when it appears and named by
   * `aria-describedby`. Consumer-owned, like `sb-input`'s. */
  readonly errorMessage?: string;
  /** Visually hides the self-owned `label` (`sr-only`) while keeping it in the accessibility tree via
   * `aria-labelledby`; see `combobox`/`slider`'s `hideLabel`. */
  readonly hideLabel?: boolean;
  /** Consumer-owned validity, like `sb-input`'s: sets `aria-invalid` on the control and the
   * bare-presence `data-invalid` on the host (ADR-0008). */
  readonly invalid?: boolean;
  /** Required accessible name, rendered as an associated `<label>` (see file header). */
  readonly label: string;
  readonly name?: string;
  /** Called with the new checked state on every toggle (keyboard or pointer). */
  readonly onChange?: (checked: boolean) => void;
  /** The switch must be on for the owning form to be valid: sets `aria-required`, shows a visible
   * ` *` after the label (hidden from assistive tech), and fails `form.checkValidity()` with
   * `valueMissing` while off (so a native submit is blocked and the control is focused). */
  readonly required?: boolean;
  readonly testId?: string;
  /** The value contributed to the owning form when checked. Defaults to `'on'`, the same default a
   * native `<input type="checkbox">` without an explicit `value` contributes. */
  readonly value?: string;
}

interface SwitchDraft {
  checked: boolean;
}

// `group` + `group-data-[state=…]` lets the child thumb react to the track's own `data-state` without
// a second attribute write (Tailwind's arbitrary-variant group-data selector, same primitive as any
// `group-hover:`/`group-focus:` composition).
// The RTL `-scale-x-100`: a switch's thumb travel is direction-sensitive. In an RTL locale the
// control reads right-to-left, so "on" must move the thumb visually left. One inline-axis flip on the
// track mirrors the whole control (track and thumb travel together); the track's own visuals are
// horizontally symmetric (`rounded-full`, a flat fill, a ring), so the flip is invisible on them. See
// `thumbBase` below for why the mirroring is not applied per utility on the thumb itself.
// `[direction:ltr]` keeps that flip the only mirror. Flexbox follows the writing mode
// (design_system_authoring.md §5j rule 1), so under `dir=rtl` this `inline-flex` track would
// otherwise place the thumb at the inline end before the flip runs, and the two mirrors would put it
// outside the track. With the track's own direction pinned, the thumb starts at the physical left
// wherever the switch is, so even a direction the flip's selector misses leaves it inside.
// The flip keys on `dir` ancestors (§5j rule 7), not `:dir()`, which a CSS minifier with an older
// target rewrites into a `:lang()` list, and not Tailwind's `rtl:`, which ignores a `dir="ltr"`
// island. `pnpm check:gallery`'s `rtl` check measures the thumb in an RTL page and in an island.
//
// Spacing pin: the switch keeps its own geometry when a consumer rescales `--spacing`, and this single
// class is all of the mechanism:
//
// Tailwind v4 emits every spacing-derived utility as `calc(var(--spacing) * N)`, and custom
// properties inherit, so re-pinning `--spacing` on the track restores the entire control's geometry
// in one declaration: `h-6`, `w-11`, the thumb's `h-5 w-5`, and both `translate-x-*` steps below.
// If a consumer's stylesheet rescales `--spacing` by 0.8 (`tokens.css` ships no such rescale), the
// control with this class keeps every dimension (44×24 track, 20×20 thumb, 2px vertical gap, 3px end
// insets), versus 35.19×24 / 16×16 / 4px / uneven insets of about 2.6px and 2.2px without it.
//
// Not used: stacking `min-w-[44px]` on the track plus floors on the thumb and on the travel. That
// reaches the same rendering, but only as an emergent property of four separate floors, none of
// which says so. Stating it once is what a reader can check; four floors are four things to keep
// in step.
//
// Literal `0.25rem`, not a named `var(--spacing-comfortable)`: `@statebloom/ui` reads only custom
// properties it ships itself (`tokens.css`: `--surface-muted`, `--accent-strong`, …), and `--spacing`
// is Tailwind-theme-owned and declared by the consuming application's stylesheet (`@theme`).
// Referencing an application token would make the package depend on it, and its failure mode is not
// cosmetic the way a missing colour is: an unresolvable `--spacing` makes every
// `calc(var(--spacing) * N)` in the subtree invalid, so the control loses all of its dimensions.
// A consumer whose base `--spacing` is not 0.25rem gets this literal's geometry on the switch and
// its own on the rest; no automated check in this repository compares the two.
//
// Scoped to the track, not the host: the `<label>` is the track's sibling, so its `me-2` gutter
// follows the consumer's `--spacing`. The pin is about this control's own touch geometry.
const DENSITY_EXEMPT_CLASS = '[--spacing:0.25rem]';
// `h-6` and `min-h-[24px]`. `h-6` is the switch's visual identity: 24×44, the native-toggle
// proportion this control matches, and it sits exactly on WCAG 2.2 SC 2.5.8's 24px floor. That
// leaves no headroom for a 0.8× `--spacing` rescale, which would take it to 19.19px. The px floor
// is paired with `h-6` rather than replacing it, and is not a larger `h-*` step, so the default
// stays 24px to the pixel: the silhouette does not move; only the rescaled case gains a floor. Block
// axis only: the track's 44px `w-11` measures 35.19px when rescaled, well clear of 24.
//
// With the pin, `min-h-[24px]` is inert (`h-6` resolves to 24px at every `--spacing`, so the floor
// never binds there). Keep it anyway: the pin is the mechanism and the
// floor is the guarantee, and they fail independently. Removing `[--spacing:0.25rem]` (a plausible
// "why is this primitive re-declaring a theme token?" cleanup) would reintroduce a 19.19px pointer
// target, and a WCAG 2.2 SC 2.5.8 violation with it, if the floor were gone too. With the floor, the
// worst outcome of losing the pin is an ugly control, never an inaccessible one. It is also not
// inert on the other axis it guards: the override contract (§2/§9) lets a consumer's `class` beat
// `h-6` through `tailwind-merge` once `@statebloom/ui/merge` is loaded, and `min-h-*` is a
// different utility group that survives that merge, so the floor holds under a caller-supplied
// height.
//
// Colour. OFF is a solid `border-control` track (`bg-border-control` with the same border): the 3:1
// boundary against the page, 3.2:1 to 9.7:1 across the shipped themes, and the surface-coloured thumb
// reaches the same ratio against it. The old `surface-muted` fill was 1.04:1 to 1.15:1 against the
// page. ON is the accent fill, 7:1 or more against the page.
//
// Forced colors replace backgrounds and borders with system colors, so the states are given
// explicit ones (a SystemColor the author names is left alone): ON is `Highlight` with a
// `HighlightText` thumb, OFF is `Canvas` with a `CanvasText` border and thumb. The thumb position
// still shows state without colour; the colours make the two states differ in contrast too.
const trackBase = `group relative inline-flex ${DENSITY_EXEMPT_CLASS} h-6 ${TARGET_SIZE_MIN_BLOCK_CLASS} w-11 shrink-0 cursor-pointer items-center rounded-full border p-0 transition-colors duration-fast ease-standard [direction:ltr] [[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:-scale-x-100 focus:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50 data-[state=off]:border-border-control data-[state=off]:bg-border-control data-[state=on]:border-transparent data-[state=on]:bg-[color:var(--accent-strong)] forced-colors:data-[state=off]:bg-[Canvas] forced-colors:data-[state=off]:[border-color:CanvasText] forced-colors:data-[state=on]:bg-[Highlight] forced-colors:data-[state=on]:[border-color:Highlight]`;
// RTL posture (design_system_authoring.md §5j): the thumb's `translate-x-*` travel is a justified
// physical exception. CSS has no logical `translate`, and re-expressing the travel as an
// `inset-inline-start` animation would give up `transition-transform`'s compositor-only animation.
// The mirroring is handled once on the track instead (the RTL `-scale-x-100` above), which flips
// the whole control's inline axis and carries the thumb's travel with it. That is why nothing here is
// direction-qualified: a per-utility RTL `translate-x-*` override would contend with
// `group-data-[state=on]:translate-x-*`, at equal specificity under `rtl:` (a zero-specificity
// `:where(...)`), leaving the result decided by stylesheet order, and still a specificity contest
// under an attribute-selector variant. One flip on the parent has no such ambiguity.
//
// The travel is `translate-x-5`, not a literal `translate-x-[20px]`. Every other dimension in this
// control is spacing-derived (`w-11`, `h-5 w-5`), so the travel must be too: a px travel would sit
// outside the `--spacing` pin that holds the control's geometry, correct only while the pinned value
// and the consumer's base happen to agree, and would push the "on" thumb outside the track whenever
// the spacing scale shrinks. `5` is 20px in spacing units (5 x 0.25rem = 20px). It stays a
// `translate`, so the RTL posture above and `transition-transform`'s compositor-only path are
// unaffected.
//
// The thumb rests 3px inside the track's outer edge at both ends: the track's literal 1px `border`
// plus `translate-x-0.5` when off, and `44 - (1 + 20) - 20` when on. `trackBase`'s `p-0` is part of
// this: without a CSS reset (the island stylesheet ships none) a `<button>` keeps the browser's own
// padding, which moves the thumb's static origin.
const thumbBase =
  'pointer-events-none inline-block h-5 w-5 translate-x-0.5 rounded-full bg-surface shadow ring-0 transition-transform duration-fast ease-standard motion-reduce:transition-none group-data-[state=on]:translate-x-5 forced-colors:bg-[CanvasText] forced-colors:group-data-[state=on]:bg-[HighlightText]';

const isToggleKey = (key: string): boolean => key === ' ' || key === 'Spacebar' || key === 'Enter';

let switchSeq = 0;

/** `<sb-switch>`: a form-associated on/off switch. */
export class SwitchElement extends FormAssociatedElement<
  SwitchConfiguration,
  SwitchDraft,
  boolean
> {
  readonly #switchId = `sb-switch-${(switchSeq += 1)}`;

  public override connectedCallback(): void {
    // Light-DOM custom elements are inline by default; an inline-flex host keeps the control and its
    // label sitting alongside surrounding content (same imperative, no-shared-stylesheet idiom as
    // `input.ts`/`slider.ts`).
    setDefaultDisplay(this, 'inline-flex');
    // The error message wraps onto its own line under the control.
    this.style.flexWrap = 'wrap';
    super.connectedCallback();
  }

  // `required` is not a native attribute on the `<button role="switch">`, so the host reports a
  // missing value through `ElementInternals` (the base re-reads this after every render).
  protected override constraintViolation(draft: SwitchDraft): ConstraintViolation | null {
    const config = this.currentConfiguration;
    if (config.required !== true || config.disabled === true || draft.checked) return null;
    return {
      anchor: this.querySelector<HTMLElement>('[role="switch"]') ?? undefined,
      flags: { valueMissing: true },
      message: this.messages().invalid(config.label, { message: '', path: ['checked'] }),
    };
  }

  protected createDraft(configuration: SwitchConfiguration): SwitchDraft {
    return { checked: configuration.checked };
  }

  /**
   * A switch is a state-shaped primitive, like `checkbox.ts`: its configuration identity is its
   * state, so a caller-pushed `checked` rebuilds the draft instead of being dropped by the base's
   * always-equal default identity (which exists to protect a text input's typed draft; see
   * `checkbox.ts`'s override for the full reasoning, and `input.ts` for the case the default is
   * right for). `disabled` and `value` are included because `serializeFormValue` reads them and the
   * same-identity path does not re-run `syncFormValue()`; `name` is excluded because `template()`
   * re-applies it on every render. Returns a primitive to avoid object-identity comparisons with `Object.is`.
   */
  protected override configurationIdentity(configuration: SwitchConfiguration): unknown {
    return `${configuration.checked}|${configuration.disabled === true}|${configuration.value ?? 'on'}`;
  }

  protected fieldLabel(): string {
    return this.currentConfiguration.label;
  }

  // A switch has no internal domain validation; the boolean is always well-formed.
  protected parseDraft(draft: SwitchDraft): FormSchemaResult<boolean> {
    return { data: draft.checked, success: true };
  }

  protected commitValue(): void {
    // No submit affordance of its own; the value flows to any associated form via ElementInternals
    // (the base's `syncFormValue`, driven by `serializeFormValue` below). Nothing to do here, the
    // same no-op as `input.ts`.
  }

  // Checkbox-shaped form semantics: present (the configured value, default `'on'`) when checked,
  // absent (`null`) when unchecked, never an empty string. See packages/ui/DESIGN.md for why this is the host's
  // own value rather than a native descendant's.
  protected override serializeFormValue(draft: SwitchDraft): string | null {
    // A configuration-disabled control contributes nothing, like a native disabled control.
    if (this.currentConfiguration.disabled === true || !draft.checked) return null;
    return this.currentConfiguration.value ?? 'on';
  }

  // The stored form value is the configured value when on and absent when off (above), so a
  // restored state is "on" iff it is present.
  protected override restoreDraft(_draft: SwitchDraft, state: string | null): SwitchDraft {
    return { checked: state !== null };
  }

  protected template(): TemplateResult {
    const config = this.currentConfiguration;
    const checked = this.draft.checked;
    const disabled = this.disabled || config.disabled === true;
    const state = checked ? 'on' : 'off';
    const labelId = `${this.#switchId}-label`;
    const errorId = `${this.#switchId}-error`;
    const invalid = config.invalid === true;
    const showError = invalid && Boolean(config.errorMessage);
    // ADR-0008: mirror validity onto the host as a bare-presence data attribute (absent when valid).
    this.toggleAttribute('data-invalid', invalid);

    // Form participation flows through this host element's own `name` content attribute (see file
    // header); the inner `<button>` stays nameless/valueless (`type="button"`, no `name`).
    if (config.name) {
      this.setAttribute('name', config.name);
    } else {
      this.removeAttribute('name');
    }

    return html`
      ${fieldLabel({
        class: cn(
          config.hideLabel
            ? visuallyHiddenClass()
            : 'me-2 self-center text-sm font-semibold text-app-fg'
        ),
        for: this.#switchId,
        id: labelId,
        label: config.label,
        required: config.required,
      })}
      <button
        aria-checked=${checked ? 'true' : 'false'}
        aria-describedby=${showError ? errorId : nothing}
        aria-invalid=${ifDefined(invalid ? 'true' : undefined)}
        aria-labelledby=${labelId}
        aria-required=${ifDefined(config.required === true ? 'true' : undefined)}
        class=${cn(trackBase, config.class)}
        data-state=${state}
        data-testid=${config.testId ?? nothing}
        ?data-disabled=${disabled}
        ?data-invalid=${invalid}
        ?disabled=${disabled}
        id=${this.#switchId}
        role="switch"
        type="button"
        @click=${this.#toggle}
        @keydown=${this.#onKeydown}
      >
        <span aria-hidden="true" class=${thumbBase}></span>
      </button>
      ${showError ? fieldErrorMessage(errorId, config.errorMessage!, 'basis-full') : nothing}
    `;
  }

  readonly #toggle = (): void => {
    const config = this.currentConfiguration;
    if (this.disabled || config.disabled) return;
    const next = !this.draft.checked;
    this.updateDraft({ checked: next });
    config.onChange?.(next);
  };

  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (!isToggleKey(event.key)) return;
    // A held key repeats `keydown`; one physical press toggles once. Cancelling the repeat also
    // stops the browser activating the inner button on it.
    if (event.repeat) {
      event.preventDefault();
      return;
    }
    // Suppress the browser's own native Enter/Space activation (see file header) so exactly one
    // toggle happens per key press, in both real browsers and this repo's jsdom unit tests.
    event.preventDefault();
    this.#toggle();
  };
}

/** StateBloom's default tag for the switch (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag
 * to {@link defineSwitch} to register under another. */
export const SWITCH_DEFAULT_TAG = 'sb-switch';

/**
 * Register {@link SwitchElement} under `tag` (default {@link SWITCH_DEFAULT_TAG}). Registration is
 * caller-invoked rather than a module-load side effect, so the module stays tree-shakeable; mirrors
 * @statebloom/view's `defineTooltip()`/`defineMenu()`. Guarded and idempotent via `defineElement`
 * (the form-associated variant is required; see the file header).
 */
export function defineSwitch(tag: `${string}-${string}` = resolveTag('switch')): void {
  defineElement(tag, SwitchElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-switch': SwitchElement;
  }
}
