// Input primitive: a single-line text field, `<sb-input>`. It styles an `<input>` the author wrote, or
// renders one from its attributes and submits through `ElementInternals` (ADR-0041 §4).
//
// Fully generic: a plain text control (`text`/`email`/`password`/`search`/`tel`/`url`). Its value is a
// `string` and carries no domain concept.
//
// Rules:
//   - In the rendered form the host is the only submitter: the inner `<input>` has no `name`. It has the
//     constraints, so the browser validates it, and `validity` reads it.
//   - A write of `value`, `required`, `disabled` or `type` reaches that `<input>` in the same call. The rest
//     waits for the render.
//   - Typing stores the text as `value`. A later write of `value` replaces it, one of `defaultValue`
//     does not.
//   - ADR-0008 `data-*` state contract: `aria-invalid` reaches assistive tech, but ARIA is no styling
//     seam, so validity is also a bare-presence `data-invalid` on the tag (absent when valid).
//   - A secret (`type="password"`, or an autofill token for one) is submitted and never handed to the
//     browser as restorable state. Chromium also keeps the text of the inner `<input>` by itself and puts
//     it back, into this field or the next one, so `pageShown()` writes the element's own text over it.
//
// The nesting contract for composing this primitive inside a form composer (which layer composes,
// who owns the draft, which side announces errors, and why an injected renderer is the wrong seam)
// is in `guides/design-system-authoring.md` §5k. `@statebloom/view` cannot import
// `@statebloom/ui` (the dependency runs one way only), so a composer that renders this primitive
// lives in this package (see `forms/`).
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
} from '@statebloom/view';
import { composeDescribedBy } from './aria.js';
import type { AutocompleteToken } from './autocomplete.js';
import { cn } from './cn.js';
import { CONTROL_MIN_BLOCK_CLASS } from './control-size.js';
import { fieldBase, fieldBorderClass, fieldSizes } from './field-classes.js';
import { authoredFieldClass, fieldNotes, ownFieldLabel } from './field-label.js';
import { isSecretAutocomplete } from './secret-autocomplete.js';
import { TypedCommit } from './typed-commit.js';

// -------------------------------------------------------------------------------------------------
// Input Group addons: prefix/suffix composition.
//
// shadcn's "Input Group" pattern composes an icon or text addon onto a text input. Two layout
// models exist:
//
//   (A) Overlay: the input keeps its own border/focus ring; an addon is absolutely positioned inside
//       the field's padding box, and the input gets extra `pl-*`/`pr-*` to make room. This works for
//       a fixed-width search icon and leaves `fieldBase` untouched, but it does not generalize: a
//       variable-width text addon (`https://`, `USD`) has no fixed width to reserve padding for, and
//       an interactive addon (a clear/show-password button) sits visually on top of the input,
//       shrinking its real click target instead of sitting beside it.
//
//   (B) Segmented/group (shadcn's own shape): a wrapper owns the border and `focus-within:ring`;
//       the `<input>` inside is borderless; addons are flex siblings in their own padded segments.
//       Handles variable-width text and a real, un-shrunk interactive target naturally, at the cost
//       of moving the border/ring/invalid styling from the `<input>` to the wrapper, but only on the
//       addon path (see the safety property below).
//
// This file uses (B), uniformly for every addon kind, never a per-kind overlay/segmented hybrid.
// Choosing (A) for `'icon'` and (B) for `'text'`/`'action'` would make the composed control's DOM
// shape depend on which kind of addon a caller passed, a layout change nothing in the call asks for:
// `kind: 'icon'` vs `kind: 'text'` is an accessibility-contract decision (decorative vs. announced
// vs. interactive), not a layout one, and a layout discriminator would have to be an explicit,
// independent option, never inferred from `kind`. A single model that handles the hardest cases
// (variable-width text, a real interactive target) handles the easy case (a fixed-size icon) too, so
// there is no layout axis left to discriminate.
//
// Safety property: the segmented wrapper's classes (border, background, flex row) apply only when
// at least one of `prefixAddon`/`suffixAddon` is configured. `template()` below renders one
// template for both shapes, so the `<input>` node survives an addon appearing or disappearing
// (focus and caret stay). Without an addon the wrapper is a plain block `<div>` with no classes
// and the `<input>` keeps `fieldBase`, so the rendered look is what the `input-*.png` visual
// baselines pin.
//
// Addon kinds: a discriminated union (prefer a union over a
// `TemplateResult` plus a pile of booleans), because the three kinds have different a11y contracts,
// not just different visuals:
//
//   - `'icon'`   — purely decorative (a magnifying glass beside a search field). Rendered inside an
//                  `aria-hidden="true"` span with no `tabindex`: it carries no information the
//                  `<label>` does not already give, so it must not reach the a11y tree at all.
//   - `'text'`   — carries real information (`https://`, `USD`, `@`) that changes how the value
//                  should be read. Rendered as a plain span, not `aria-hidden`, with a generated id
//                  folded into `aria-describedby` (see the ordering note below), so a screen-reader
//                  user who tabs straight to the `<input>` still hears it, not only one who reads the
//                  page linearly.
//   - `'action'` — a real interactive control (clear button, show/hide-password toggle) the caller
//                  supplies fully formed (e.g. `button({ label: 'Clear', onClick: clear, variant:
//                  'ghost', size: 'sm' }, icon('X', { size: 'sm' }))`). This primitive does not
//                  reimplement button semantics (accessible name, click handling, focus styling);
//                  that would duplicate Button's wiring. Its only job is to place the caller's
//                  control correctly: not `aria-hidden` (it stays keyboard-focusable and in the a11y
//                  tree) and not nested inside the `<label for>` element, where a click forwarded
//                  from `<label>` to `<input>` would make the button's own click ambiguous.
//
// aria-describedby ordering: `prefixAddon` text id, then hint, then error, then `suffixAddon` text
// id, i.e. `composeDescribedBy(prefixTextId, hintId, errorId, suffixTextId)`. Hint before error is
// the "context before problem" convention of `input.ts`/`field.ts` (see `template()` below); a
// leading text addon is even more primary context than the hint, because it changes what the raw
// value means (`500` next to a `USD` prefix is a different fact than `500` alone), so it is announced
// immediately after the label, ahead of the hint/error pair that follow it visually (below the
// control). A trailing (suffix) addon is supplementary (most suffixes are units or confirmations,
// `kg`, `.com`, that make sense once the value is understood), so it is announced last, after the
// error, matching its position as the last thing a sighted user's eye crosses reading the control
// left to right.
// -------------------------------------------------------------------------------------------------

/**
 * A single prefix/suffix addon composed onto `prefixAddon` / `suffixAddon`. See the file section above this type for the design
 * rationale: each `kind` carries a different a11y contract, so a discriminated union replaces
 * the combination of a `TemplateResult` and separate booleans.
 */
export type InputAddon =
  | {
      /** Plain text content, folded into `aria-describedby` via a generated id (see the file
       * header's ordering note). A text addon provides announced text; arbitrary markup through
       * a `TemplateResult` is unsupported. */
      readonly content: string;
      /** Meaningful text (`https://`, `USD`, `@`) that changes how the value should be read. */
      readonly kind: 'text';
    }
  | {
      /** Icon markup, rendered inside an `aria-hidden="true"`, non-focusable wrapper. */
      readonly content: TemplateResult;
      /** Purely decorative glyph: never focusable, never announced. See the file header. */
      readonly kind: 'icon';
    }
  | {
      /** A real interactive control the caller fully wires (accessible name, click handling, its
       * own focus styling, e.g. `button({ label, onClick: clear, variant: 'ghost', size: 'sm' },
       * icon('X', { size: 'sm' }))`). This primitive only places it outside the `<label>` and
       * leaves it exposed to assistive technology without `aria-hidden`. See the file header. */
      readonly content: TemplateResult;
      readonly kind: 'action';
    };

/** What `<sb-input>` and `input()` take. */
export const inputDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:block',
  props: {
    /** The visible `<label>` of the field, and its name. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name, for a dense toolbar. */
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
    /** The kind of text. The text of a `password` does not come back when the user goes Back. */
    type: { type: ['email', 'password', 'search', 'tel', 'text', 'url'], default: 'text' },
    /** Height, padding and type size: 32, 40 or 48 pixels high. */
    size: { type: ['sm', 'md', 'lg'], default: 'md' },
    placeholder: { type: 'string' },
    /** What the browser may fill in: `on`, `off` or an autofill token such as `email`. */
    autocomplete: { type: 'string' } as TextOption<AutocompleteToken>,
    /** The on-screen keyboard a touch device shows. */
    inputMode: {
      type: ['decimal', 'email', 'none', 'numeric', 'search', 'tel', 'text', 'url'],
      attribute: 'inputmode',
      platform: true,
    },
    /** The label of the Enter key on an on-screen keyboard. */
    enterKeyHint: {
      type: ['done', 'enter', 'go', 'next', 'previous', 'search', 'send'],
      attribute: 'enterkeyhint',
      platform: true,
    },
    /** The browser refuses text past this length and says nothing, so state the limit in `hint`. */
    maxLength: { type: 'number', attribute: 'maxlength' },
  },
  properties: {
    /** An icon, a text or a control before the field, inside its border. */
    prefixAddon: undefined as InputAddon | undefined,
    /** An icon, a text or a control after the field, inside its border. */
    suffixAddon: undefined as InputAddon | undefined,
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  rootClass: true,
  control: {
    // Any text-like field, also a date or a number (which `sb-number-input` reads in the locale). A control beside it is not the field.
    authored:
      'input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="hidden"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"])',
    markup: '<label>… <input></label>',
    native: [
      'name',
      'value',
      'required',
      'disabled',
      'type',
      'placeholder',
      'autocomplete',
      'inputMode',
      'enterKeyHint',
      'maxLength',
    ],
    rendered: 'input[id^="sb-input-"]',
  },
});

type InputOptions = ElementOptions<typeof inputDeclaration>;
/** The `type` values `<sb-input>` renders. A field you write yourself can have any other. */
export type InputType = InputOptions['type'];
/** The values of the native `inputmode` attribute. */
export type InputMode = NonNullable<InputOptions['inputMode']>;
/** The values of the native `enterkeyhint` attribute. */
export type InputEnterKeyHint = NonNullable<InputOptions['enterKeyHint']>;
/** One size scale everywhere (§1): `sm` is 32px tall, `md` (the default) 40px, `lg` 48px, the
 * same steps as `textarea`'s and `selectTriggerClass()`'s `size`, so a row of mixed controls lines
 * up. */
export type InputSize = InputOptions['size'];

// A `kind: 'text'` addon's type size per control size.
const textAddonSizes: Record<InputSize, string> = {
  sm: 'sb:text-sm',
  md: 'sb:text-sm',
  lg: 'sb:text-base',
};

// The segmented-wrapper classes, used only on the addon path (see the safety property note above
// `InputAddon`). Not derived from `fieldBase` above: the wrapper owns the border/background/ring
// that `fieldBase` puts directly on the `<input>`, so sharing the constant would risk the two
// drifting into each other instead of staying two separate, independently audited strings.
//
// The wrapper has the minimum height of the size, border included, so it is as high as a field without
// an addon, and the `<input>` fills it (`self-stretch`). SC 1.4.12: a `kind: 'text'` addon that wraps
// under the text-spacing overrides grows the row instead of being clipped by it.
//
// No `overflow-hidden`, and no `focus-within:ring`; both fail a rendered focus-indicator check:
//   - `focus-within:ring-focus` on this wrapper would put the focus indicator on an element that is not
//     the one receiving focus. Reading the focused element's computed style, as a rendered focus
//     check would, gives `{"boxShadow":"none","outlineStyle":"none","outlineWidth":0}` for the
//     group's `<input>` in that case (no automated check in this repository reads it). The ring is
//     on the input itself instead (see `inputGroupControlBase`), so the element that
//     takes focus is the element that shows it, the most robust reading of SC 2.4.7, and the one the
//     no-addon path satisfies via `fieldBase`.
//   - `overflow-hidden` would only clip addon backgrounds to this radius. The addons have no
//     background of their own, so it would clip nothing, but it would clip the input's ring.
const inputGroupWrapperBase =
  'sb:flex sb:w-full sb:items-center sb:rounded-control sb:border sb:bg-surface';

// The `<input>` inside a segmented wrapper: no border and no background of its own (the wrapper's
// `border`/`bg-surface` show around and through it instead), but it keeps `fieldBase`'s
// `focus:ring-focus focus:ring-focus-ring` and its `disabled:` treatment. See `inputGroupWrapperBase`'s
// note for the focus ring, and this one for `disabled:`:
//
// The disabled fade must live here, on the natively disabled `<input>`, and must not be an
// `opacity-50` on the wrapper. A wrapper-level opacity also fades the addon `<span>`s, which are not
// disabled elements, and axe-core's `color-contrast` rule skips a natively disabled control but
// measures a faded sibling span: `kind: 'text'` addons measure **2.26:1** against `bg-surface` that
// way and fail an axe sweep (`pnpm check:gallery` runs one per theme). The same applies to radio-group/toggle-group/
// accordion: express "disabled" with a muted color token rather than by fading real text with
// opacity. The addons render at `text-text-muted`, which clears AA on `bg-surface` on every theme,
// so they stay legible while the input itself dims.
const inputGroupControlBase =
  'sb:font-[family-name:inherit] sb:flex sb:min-w-0 sb:flex-1 sb:self-stretch sb:border-0 sb:bg-transparent sb:text-app-fg sb:placeholder:text-text-soft sb:focus:outline-hidden sb:focus:ring-focus sb:focus:ring-focus-ring sb:disabled:cursor-not-allowed sb:disabled:opacity-50';

/**
 * Id used for a `kind: 'text'` addon's `aria-describedby` entry (see the ordering note above
 * `InputAddon`). `undefined` for `'icon'`/`'action'` addons, or when `addon` itself is `undefined`:
 * neither has anything of its own to describe.
 */
function addonTextId(addon: InputAddon | undefined, id: string): string | undefined {
  return addon?.kind === 'text' ? id : undefined;
}

/**
 * Render one {@link InputAddon} into its segment markup. `id` is only ever passed (and only ever
 * meaningful) for `kind: 'text'` — see {@link addonTextId}. Module-level and pure (no `this`), so it
 * composes identically regardless of whether `prefixAddon` or `suffixAddon` calls it.
 */
function renderInputAddon(
  addon: InputAddon,
  id: string | undefined,
  size: InputSize
): TemplateResult {
  switch (addon.kind) {
    case 'icon':
      // Decorative: aria-hidden, no tabindex; see the InputAddon file header's kind-by-kind
      // contract.
      return html`<span
        aria-hidden="true"
        class="sb:flex sb:items-center sb:px-3 sb:text-text-muted"
        >${addon.content}</span
      >`;
    case 'text':
      // Meaningful: not aria-hidden, carries the id template() folds into aria-describedby.
      // No height: a text addon can wrap (SC 1.4.12).
      return html`<span
        class=${`sb:flex ${textAddonSizes[size]} sb:items-center sb:px-3 sb:text-text-muted`}
        id=${ifDefined(id)}
        >${addon.content}</span
      >`;
    case 'action':
      // The caller's control is placed as-is: not aria-hidden, not wrapped in anything that would
      // change its focusability or accessible name.
      return html`<span class="sb:flex sb:items-center sb:px-1">${addon.content}</span>`;
  }
}

let inputSeq = 0;

/**
 * `<sb-input>`: a text field for a form, in one of two forms.
 *
 * ```html
 * <sb-input hint="We never share it"><label>Email <input name="email" type="email"></label></sb-input>
 * <sb-input hint="We never share it" label="Email" name="email" type="email"></sb-input>
 * ```
 *
 * In the first the author writes the `<input>`, which owns its text, its events and its form value; the
 * element styles it and adds the hint and the error. In the second the element renders the field,
 * submits the text under `name`, and fires `input` while the user types and `change` when the text is
 * committed. `value` reads and writes the text in both.
 */
export class InputElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(inputDeclaration))
{
  /** Internal wiring for `<label for>` and `aria-describedby`; an id the page chose would be a
   * duplicate as soon as one form is on the page twice. */
  readonly #inputId = `sb-input-${(inputSeq += 1)}`;
  readonly #typed = new TypedCommit();
  /** Set for good once the field was a secret, so that showing a password does not store it. */
  #secret = false;
  /** The `type` whose inner parts {@link #buildParts} had WebKit build; another type starts over. */
  #partsBuiltFor: string | undefined;
  /** Whether the filled field has had the focus, or a press on it is about to give it. */
  #visited = false;

  /** The `<input>` an author wrote owns its text, validity and submission. */
  protected override get authoredControl(): HTMLInputElement | null {
    return this.control as HTMLInputElement | null;
  }

  /** The browser validates the `<input>` inside, whoever wrote it. */
  protected override get validatedControl(): HTMLInputElement | null {
    return this.focusTarget as HTMLInputElement | null;
  }

  protected override formDisabledChanged(): void {
    this.requestUpdate();
  }

  // The browser empties the inner field before it tells the element, so the text is written again even
  // when `value` did not change.
  protected override resetFormValue(): void {
    this.resetValues();
    this.#syncInput();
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

  // Typed text is in `value` already, so this removes only what the browser put back. In a field that
  // holds no secret too: Chromium matches fields without a name by their order, and can give this one the
  // text of a password that was shown in the field before it.
  protected override pageShown(): void {
    this.#syncInput();
  }

  /** Whether the text is a password, a one-time code or a payment card. */
  #holdsSecret(): boolean {
    this.#secret ||= this.type === 'password' || isSecretAutocomplete(this.autocomplete);
    return this.#secret;
  }

  protected override constrainOption(name: string, value: unknown): unknown {
    // A native field without a `maxlength` says -1.
    return name === 'maxLength' && (value as number) < 0 ? undefined : value;
  }

  protected override optionChanged(): void {
    if (this.isActive) this.#syncInput();
  }

  /** Bring the text and the constraints of the rendered field up to date, and tell the form. */
  #syncInput(): void {
    const input = this.control === null ? this.validatedControl : null;
    if (input !== null) {
      const { required, type, value } = this;
      const disabled = this.isDisabled();
      if (input.type !== type) input.type = type;
      if (input.required !== required) input.required = required;
      if (input.disabled !== disabled) input.disabled = disabled;
      if (input.value !== value) input.value = value;
    }
    this.syncForm();
  }

  protected override updated(): void {
    this.toggleAttribute(
      'data-invalid',
      this.control === null ? this.invalid : this.control.hasAttribute('data-invalid')
    );
    if (this.control === null) this.#buildParts();
    this.syncForm();
  }

  /**
   * Has WebKit build the wrapper around the text of a filled field before its first focus. Safari
   * otherwise builds it when it adds its AutoFill button to the focused field, and then selects the text
   * again without saying that this came with the focus: VoiceOver says "Maya selected" over the label
   * (#467). A `list` that names nothing builds the wrapper, which stays. Not while the field has the
   * focus, where it would select again too.
   *
   * A `list` the app set on the inner field is the app's: the workaround neither overwrites nor
   * removes it, and tries again on a later render. Only the `none` it sets itself is removed.
   */
  #buildParts(): void {
    const input = this.validatedControl;
    if (!input?.value || input.type === this.#partsBuiltFor || input.matches(':focus')) return;
    this.#watchFirstFocus(input);
    if (input.hasAttribute('list')) return;
    this.#partsBuiltFor = input.type;
    input.setAttribute('list', 'none');
    input.removeAttribute('list');
  }

  /**
   * Listens for the first focus of a field that has a value, in WebKit only: a page can hold a thousand
   * empty fields, and no other engine needs it. Every WebKit browser, and no other, names Apple as its
   * vendor. Adding the same listener again does nothing.
   */
  #watchFirstFocus(input: HTMLInputElement): void {
    if (navigator.vendor !== 'Apple Computer, Inc.') return;
    input.addEventListener('focus', this.#onFocus);
    input.addEventListener('mousedown', this.#onMousedown);
  }

  protected override decorateTag(): { readonly class?: string } {
    return this.authoredControl === null ? {} : { class: authoredFieldClass };
  }

  protected override decorate(): ControlAdditions {
    const { content, errorId, hintId } = fieldNotes(this.#inputId, this);
    return {
      attributes: { 'aria-invalid': this.invalid ? 'true' : undefined },
      // `font-normal`: a CSS reset lets a control inherit the weight of the `<label>` around it.
      class: cn(
        fieldBase,
        'sb:font-normal',
        CONTROL_MIN_BLOCK_CLASS[this.size],
        fieldSizes[this.size],
        fieldBorderClass(this.invalid),
        this.rootClass
      ),
      content,
      describedBy: [this.describedby, hintId, errorId],
      labelClass: 'sb:block sb:text-sm sb:font-semibold sb:text-app-fg',
    };
  }

  protected override template(): TemplateResult {
    const {
      invalid,
      labelledby,
      prefixAddon,
      required,
      size,
      suffixAddon,
      autocomplete,
      enterKeyHint,
      inputMode,
      maxLength,
      placeholder,
    } = this;
    const disabled = this.isDisabled();
    const id = this.#inputId;
    const { ariaLabel, ariaLabelledby, label } = ownFieldLabel(
      id,
      this,
      labelledby === undefined && this.label === undefined ? this.outsideLabel() : undefined
    );
    // One template for both shapes. A second template literal for the addon path would make
    // lit-html discard the rendered nodes when the first addon appears or disappears, replacing the
    // focused `<input>` (focus and caret lost, e.g. by a clear button shown only while the field has
    // a value). The wrapper `<div>` and the two addon slots are therefore always present; only
    // their content and classes change.
    const hasAddon = prefixAddon !== undefined || suffixAddon !== undefined;
    // A `kind: 'text'` addon needs a stable id folded into aria-describedby; `'icon'`/`'action'`
    // addons do not describe anything of their own, so they get no id (`addonTextId` returns
    // `undefined` for both; see its doc).
    const prefixTextId = addonTextId(prefixAddon, `${id}-prefix`);
    const suffixTextId = addonTextId(suffixAddon, `${id}-suffix`);
    const { content: notes, errorId, hintId } = fieldNotes(id, this);
    // Ordering: prefix (leading, most primary context) -> hint -> error -> suffix (trailing,
    // supplementary); see the aria-describedby ordering note above `InputAddon`'s declaration. Hint
    // before error is the ordering convention of `packages/view/src/forms/field.ts`'s `fieldA11y()`
    // (help before error): the hint explains the constraint, the error reports the current
    // violation of it, so a screen reader hears the context before the problem.
    const describedBy = composeDescribedBy(
      this.describedby,
      prefixTextId,
      hintId,
      errorId,
      suffixTextId
    );

    return html`
      ${label}
      <div
        class=${ifDefined(
          hasAddon
            ? cn(
                inputGroupWrapperBase,
                CONTROL_MIN_BLOCK_CLASS[size],
                fieldBorderClass(invalid),
                // Cursor only, never `opacity-50` here. See `inputGroupControlBase`'s note: a
                // wrapper-level opacity fades the addon spans (which are not disabled) and fails
                // the axe contrast sweep at 2.26:1. The dimming lives on the natively disabled
                // `<input>`, which axe correctly skips.
                disabled ? 'sb:cursor-not-allowed' : undefined
              )
            : undefined
        )}
      >
        ${prefixAddon === undefined ? nothing : renderInputAddon(prefixAddon, prefixTextId, size)}
        <input
          aria-describedby=${describedBy ?? nothing}
          aria-invalid=${invalid ? 'true' : 'false'}
          aria-label=${ariaLabel ?? nothing}
          aria-labelledby=${ariaLabelledby ?? nothing}
          autocomplete=${ifDefined(autocomplete)}
          class=${
            hasAddon
              ? cn(inputGroupControlBase, fieldSizes[size], this.rootClass)
              : cn(
                  fieldBase,
                  CONTROL_MIN_BLOCK_CLASS[size],
                  fieldSizes[size],
                  fieldBorderClass(invalid),
                  this.rootClass
                )
          }
          data-testid=${this.testId ?? nothing}
          ?autofocus=${this.autofocus}
          ?disabled=${disabled}
          enterkeyhint=${ifDefined(enterKeyHint)}
          id=${id}
          inputmode=${ifDefined(inputMode)}
          maxlength=${ifDefined(maxLength)}
          placeholder=${ifDefined(placeholder)}
          ?required=${required}
          type=${this.type}
          .value=${live(this.value)}
          @blur=${this.#onCommit}
          @change=${this.#onCommit}
          @input=${this.#onInput}
          @keydown=${this.#onKeydown}
        />
        ${suffixAddon === undefined ? nothing : renderInputAddon(suffixAddon, suffixTextId, size)}
      </div>
      ${notes}
    `;
  }

  readonly #onInput = (event: InputEvent): void => {
    event.stopPropagation();
    const before = this.value;
    this.value = (event.currentTarget as HTMLInputElement).value;
    this.#typed.edit(this, before, () => this.emit('input', event));
  };

  /**
   * On the first focus of a filled field, writes its value again (#537, as the combobox does for
   * #470). When a script or the label gives the focus, WebKit puts the caret back without saying that
   * this came with the focus, and VoiceOver says the word at the caret over the label. This event comes
   * before WebKit restores the selection, so there the field reports none yet, and a selection a script
   * has just set is restored over the write. A type without a selection, as `email`, reports `null` and
   * is written too: what Tab selects, it selects after this event. Only WebKit listens
   * ({@link #watchFirstFocus}), since Chromium reports no selection while `select()` is focusing the field
   * (#655). An `autofocus` field's caret is placed by the browser's own focusing steps. A focus while the
   * field was empty does not count: once it is filled, the label is cut off as on a first focus.
   */
  readonly #onFocus = (event: FocusEvent): void => {
    const input = event.currentTarget as HTMLInputElement;
    const { autofocus, selectionEnd, value } = input;
    if (this.#visited || value === '') return;
    this.#visited = true;
    if (autofocus || selectionEnd) return;
    input.value = '';
    input.value = value;
  };

  /** A press places the caret itself. */
  readonly #onMousedown = (): void => {
    this.#visited = true;
  };

  readonly #onCommit = (event: Event): void => {
    event.stopPropagation();
    // A field the user filled has no render after it lost the focus. A `change` under the caret does nothing.
    this.#buildParts();
    if (this.#typed.take(this)) this.emit('change');
  };

  /** Enter commits. The browser fires no `change` for it once a script has written the field. */
  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
    if (this.#typed.take(this)) this.emit('change');
  };
}

/**
 * `<sb-input>` for a lit template. `onInput` and `onChange` receive the text:
 *
 * ```ts
 * input({ label: 'Search', onInput: (text) => query.set(text), type: 'search', value: query() });
 * ```
 */
export const input = /* @__PURE__ */ elementFactory(InputElement, 'input');

/** StateBloom's default tag for the input (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineInput} to register under another. */
export const INPUT_DEFAULT_TAG = 'sb-input';

/**
 * Register {@link InputElement} under `tag` (default {@link INPUT_DEFAULT_TAG}). Registration is
 * caller-invoked rather than a module-load side effect, so the module stays tree-shakeable; mirrors
 * @statebloom/view's `defineTooltip()`/`defineMenu()`. Guarded and idempotent via `defineElement`
 * (the form-associated variant is required; see the file header).
 */
export function defineInput(tag: `${string}-${string}` = resolveTag('input')): void {
  defineElement(tag, InputElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-input': InputElement;
  }
}
