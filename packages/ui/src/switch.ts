// Switch primitive: an on/off control, `<sb-switch>`. It gives an `<input type="checkbox">` the author
// wrote the look and the role of a switch, or renders one `<button type="button" role="switch">` and
// submits through `ElementInternals` (ADR-0041 §4). Design reasoning: packages/ui/DESIGN.md,
// "switch.ts".
//
// Pattern: WAI-ARIA APG "Switch" (https://www.w3.org/WAI/ARIA/apg/patterns/switch/): `role="switch"`
// with `aria-checked="true"|"false"`.
//
// Keyboard:
//   Space / Enter   toggle (an authored checkbox: Space, as the browser does it)
//
// Rules of the rendered control:
//   - It is a native `<button>`, never a `tabindex` div, and always `type="button"` so it
//     never submits a form.
//   - Space/Enter are handled in an explicit `@keydown` that calls `preventDefault()`, which stops
//     the button's native click so one key press toggles once. Pointer clicks reach `@click`.
//   - Form value: `value` (default `'on'`) when on and nothing when off, so an off switch is absent
//     from `FormData`. `name` is on the tag, not on the inner button.
//   - Events: `input`, then `change`, from the tag, after `checked`, the form value and the validity
//     have changed. Writing `checked` fires nothing.
//   - State: `data-state="checked"|"unchecked"`. `disabled` sets native `disabled` plus a `data-disabled`
//     mirror.
//   - `required`: `aria-required`, a visible ` *` after the label and `valueMissing` reported through
//     `ElementInternals` while off; `invalid`/`errorMessage` are consumer-owned, as on `input.ts`.
//   - Name: `label` wired through `aria-labelledby` (a `<label for>` does not name a `<button>`),
//     else `labelledby`, else a `<label>` outside. The thumb is `aria-hidden`.
//   - The other form members (`form`, `validity`, `labels`, …) come from `formControl()`. With an
//     authored checkbox they read and write it, and the element submits nothing.
import {
  type ControlAdditions,
  declaredElement,
  declareElement,
  elementFactory,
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
  ifDefined,
  nothing,
  tag as resolveTag,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view';
import { composeDescribedBy } from './aria.js';
import { cn } from './cn.js';
import { authoredFieldClass, fieldErrorMessage, fieldLabel } from './field-label.js';
import { TARGET_ROW_CLASS, TARGET_SIZE_FIXED_BLOCK_CLASS } from './target-size.js';
import { TRANSITION_IN_USE_CLASS } from './transition.js';

const switchMessages: MessageSource<ControlMessages> = formMessageSource;

/** What `<sb-switch>` and `switchControl()` take. */
export const switchDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:inline-flex',
  props: {
    /** The text beside the control, and its name. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name. */
    hideLabel: false,
    /** Ids of the elements that name the control, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the control. */
    describedby: { type: 'string' },
    /** Shown under the control while `invalid` is set, and announced when it appears. */
    errorMessage: { type: 'string' },
    /** Marks the control as invalid. The page decides when. */
    invalid: false,
    /** The name the form submits `value` under. */
    name: { default: '', reflect: true },
    /** What the form submits while the switch is on. */
    value: 'on',
    /** The switch has to be on for its form to be valid. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    /** Whether the switch is on. The attribute sets `defaultChecked`, which a form reset restores. */
    checked: { default: false, defaultProperty: 'defaultChecked' },
  },
  events: { input: 'native', change: 'native' },
  formValue: 'checked',
  messages: switchMessages,
  rootClass: true,
  control: {
    authored: 'input[type="checkbox"]',
    markup: '<label>… <input type="checkbox"></label>',
    native: ['name', 'value', 'required', 'disabled', 'checked'],
    rendered: '[role="switch"]',
  },
});

// `group` + `group-data-[state=…]` lets the child thumb react to the track's own `data-state` without
// a second attribute write (Tailwind's arbitrary-variant group-data selector, same primitive as any
// `group-hover:`/`group-focus:` composition).
// The RTL `-scale-x-100`: a switch's thumb travel is direction-sensitive. In an RTL locale the
// control reads right-to-left, so "on" must move the thumb visually left. One inline-axis flip on the
// track mirrors the whole control (track and thumb travel together); the track's own visuals are
// horizontally symmetric (`rounded-full`, a flat fill, a ring), so the flip is invisible on them. See
// `thumbBase` below for why the mirroring is not applied per utility on the thumb itself.
// `[direction:ltr]` keeps that flip the only mirror. Flexbox follows the writing mode
// (design-system-authoring.md §5j rule 1), so under `dir=rtl` this `inline-flex` track would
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
// At `data-density="compact"`, which is 0.8 of the default, the
// control with this class keeps every dimension (44×24 track, 20×20 thumb, 2px vertical gap, 3px end
// insets), versus 35.19×24 / 16×16 / 4px / uneven insets of about 2.6px and 2.2px without it.
//
// Not used: stacking `min-w-[44px]` on the track plus floors on the thumb and on the travel. That
// reaches the same rendering, but only as an emergent property of four separate floors, none of
// which says so. Stating it once is what a reader can check; four floors are four things to keep
// in step.
//
// Literal `0.25rem`, not a named `var(--spacing-comfortable)`: `@statebloom/ui` reads only custom
// properties it ships itself (`tokens.css`: `--sb-surface-muted`, `--sb-accent-strong`, …), and `--spacing`
// is Tailwind-theme-owned and declared by the consuming application's stylesheet (`@theme`).
// Referencing an application token would make the package depend on it, and its failure mode is not
// cosmetic the way a missing colour is: an unresolvable `--spacing` makes every
// `calc(var(--spacing) * N)` in the subtree invalid, so the control loses all of its dimensions.
// A consumer whose base `--spacing` is not 0.25rem gets this literal's geometry on the switch and
// its own on the rest. `density.browser.test.ts` compares the switch at both densities.
//
// Scoped to the track, not the host: the `<label>` is the track's sibling, so its `me-2` gutter
// follows the consumer's `--spacing`. The pin is about this control's own touch geometry.
const DENSITY_EXEMPT_CLASS = 'sb:[--spacing:0.25rem]';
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
const trackShape = `sb:relative sb:inline-flex ${DENSITY_EXEMPT_CLASS} sb:h-6 ${TARGET_SIZE_FIXED_BLOCK_CLASS} sb:w-11 sb:shrink-0 sb:cursor-pointer sb:items-center sb:rounded-full sb:border sb:p-0 sb:[direction:ltr] sb:[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:-scale-x-100 sb:focus:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:focus-visible:ring-offset-2 sb:focus-visible:ring-offset-surface sb:enabled:active:translate-y-px sb:disabled:cursor-not-allowed sb:disabled:opacity-50`;
const trackBase = `group/sb ${trackShape} sb:transition-colors sb:duration-fast sb:ease-standard sb:data-[state=unchecked]:border-border-control sb:data-[state=unchecked]:bg-border-control sb:data-[state=checked]:border-transparent sb:data-[state=checked]:bg-[color:var(--sb-accent-strong)] sb:forced-colors:data-[state=unchecked]:bg-[Canvas] sb:forced-colors:data-[state=unchecked]:[border-color:CanvasText] sb:forced-colors:data-[state=checked]:bg-[Highlight] sb:forced-colors:data-[state=checked]:[border-color:Highlight]`;
// The same track on a checkbox the author wrote: `:checked` in place of `data-state`, and the thumb is
// the `::before` box, which every engine draws on a checkbox without its native appearance.
const authoredTrack = `sb:appearance-none sb:m-0 ${trackShape} ${TRANSITION_IN_USE_CLASS} sb:border-border-control sb:bg-border-control sb:checked:border-transparent sb:checked:bg-[color:var(--sb-accent-strong)] sb:forced-colors:bg-[Canvas] sb:forced-colors:[border-color:CanvasText] sb:forced-colors:checked:bg-[Highlight] sb:forced-colors:checked:[border-color:Highlight]`;
// RTL posture (design-system-authoring.md §5j): the thumb's `translate-x-*` travel is a justified
// physical exception. CSS has no logical `translate`, and re-expressing the travel as an
// `inset-inline-start` animation would give up `transition-transform`'s compositor-only animation.
// The mirroring is handled once on the track instead (the RTL `-scale-x-100` above), which flips
// the whole control's inline axis and carries the thumb's travel with it. That is why nothing here is
// direction-qualified: a per-utility RTL `translate-x-*` override would contend with
// `group-data-[state=checked]:translate-x-*`, at equal specificity under `rtl:` (a zero-specificity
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
  'sb:pointer-events-none sb:inline-block sb:h-5 sb:w-5 sb:translate-x-0.5 sb:rounded-full sb:bg-surface sb:shadow sb:ring-0 sb:transition-transform sb:duration-fast sb:ease-standard sb:motion-reduce:transition-none sb:group-data-[state=checked]/sb:translate-x-5 sb:forced-colors:bg-[CanvasText] sb:forced-colors:group-data-[state=checked]/sb:bg-[HighlightText]';
const authoredThumb =
  'sb:before:pointer-events-none sb:before:inline-block sb:before:h-5 sb:before:w-5 sb:before:translate-x-0.5 sb:before:rounded-full sb:before:bg-surface sb:before:shadow sb:before:transition-transform sb:before:duration-fast sb:before:ease-standard sb:motion-reduce:before:transition-none sb:checked:before:translate-x-5 sb:forced-colors:before:bg-[CanvasText] sb:forced-colors:checked:before:bg-[HighlightText]';
const labelClass = `sb:text-sm sb:font-semibold sb:text-app-fg ${TARGET_ROW_CLASS}`;
// A switch without a visible label has no row to press, so with a coarse pointer it keeps the room of one.
const bareTrackClass = 'sb:any-pointer-coarse:my-[calc((var(--sb-target-min,44px)-24px)/2)]';

const isToggleKey = (key: string): boolean => key === ' ' || key === 'Spacebar' || key === 'Enter';

let switchSeq = 0;

/**
 * `<sb-switch>`: an on/off control for a form, in one of two forms.
 *
 * ```html
 * <sb-switch><label>Alerts <input type="checkbox" name="alerts" checked></label></sb-switch>
 * <sb-switch label="Alerts" name="alerts" checked></sb-switch>
 * ```
 *
 * In the first the author writes a native checkbox, which owns its state, its events and its form
 * value; the element gives it the look and the role of a switch. In the second the element renders the
 * control, submits `value` under `name` while it is on, and fires `input` and `change` from the tag
 * after the user toggled it. `checked` reads and writes the state in both.
 */
export class SwitchElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(switchDeclaration))
{
  readonly #switchId = `sb-switch-${(switchSeq += 1)}`;
  /** The control's name, for the validity message. */
  #name = '';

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
  }

  // Off has a state of its own: Chromium does not run the restore callback for `null`, which would
  // bring a switch that starts on back on (#631). A `null` that arrives anyway means off, except
  // before the element knows whether its author wrote the control.
  protected override restoreFormState(state: string | null): void {
    if (state !== null || this.isActive) this.checked = state === 'on';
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

  protected override optionChanged(): void {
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
      attributes: { 'aria-invalid': this.invalid ? 'true' : undefined, role: 'switch' },
      class: cn(authoredTrack, authoredThumb, this.rootClass),
      content: this.#error(errorId),
      describedBy: [this.describedby, errorId],
      labelClass: cn('sb:inline-flex sb:items-center sb:gap-2', labelClass),
    };
  }

  protected override template(): TemplateResult {
    const { checked, label, labelledby } = this;
    const disabled = this.isDisabled();
    const labelId = `${this.#switchId}-label`;
    const errorId = this.#errorId;
    const outside =
      label === undefined && labelledby === undefined ? this.outsideLabel() : undefined;
    this.#name = label ?? outside?.text ?? '';
    return html`
      ${
        label === undefined
          ? nothing
          : fieldLabel({
              class: this.hideLabel
                ? visuallyHiddenClass()
                : cn('sb:me-2 sb:self-center', labelClass),
              for: this.#switchId,
              id: labelId,
              label,
              required: this.required,
            })
      }
      <button
        aria-checked=${checked ? 'true' : 'false'}
        aria-describedby=${composeDescribedBy(this.describedby, errorId) ?? nothing}
        aria-invalid=${ifDefined(this.invalid ? 'true' : undefined)}
        aria-label=${outside !== undefined && outside.ids === undefined ? outside.text : nothing}
        aria-labelledby=${labelledby ?? (label === undefined ? (outside?.ids ?? nothing) : labelId)}
        aria-required=${ifDefined(this.required ? 'true' : undefined)}
        class=${cn(trackBase, 'sb:self-center', (label === undefined || this.hideLabel) && bareTrackClass, this.rootClass)}
        data-state=${checked ? 'checked' : 'unchecked'}
        data-testid=${this.testId ?? nothing}
        ?autofocus=${this.autofocus}
        ?data-disabled=${disabled}
        ?data-invalid=${this.invalid}
        ?disabled=${disabled}
        id=${this.#switchId}
        role="switch"
        type="button"
        @click=${this.#toggle}
        @keydown=${this.#onKeydown}
      >
        <span aria-hidden="true" class=${thumbBase}></span>
      </button>
      ${this.#error(errorId)}
    `;
  }

  /** The id of the error text, while it shows. */
  get #errorId(): string | undefined {
    return this.invalid && this.errorMessage ? `${this.#switchId}-error` : undefined;
  }

  #error(id: string | undefined): TemplateResult | typeof nothing {
    return id === undefined ? nothing : fieldErrorMessage(id, this.errorMessage!, 'sb:basis-full');
  }

  readonly #toggle = (): void => {
    if (this.isDisabled()) return;
    this.checked = !this.checked;
    this.emit('input');
    this.emit('change');
  };

  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (!isToggleKey(event.key)) return;
    // Stops the browser activating the button as well, also on the repeats of a held key, of which
    // only the first press toggles.
    event.preventDefault();
    if (!event.repeat) this.#toggle();
  };
}

/**
 * `<sb-switch>` for a lit template. `onChange` and `onInput` receive the new state:
 *
 * ```ts
 * switchControl({ checked: alerts(), label: 'Alerts', onChange: (on) => alerts.set(on) });
 * ```
 */
export const switchControl = /* @__PURE__ */ elementFactory(SwitchElement, 'switch');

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
