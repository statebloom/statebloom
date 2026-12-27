// Input primitive. It holds real state, so, per D2 (§3), it is a custom element rather than a
// template function: it needs lifecycle + form participation. It is built on the
// `FormAssociatedElement` base (ElementInternals / `formAssociated = true`) and registers through
// the guarded `defineElement(...)` path (ADR-0006 §2), like the other form elements.
//
// Fully generic: a plain single-line text control (`text`/`email`/`password`/`search`/`tel`/`url`). It
// commits a plain `string` and carries no domain concept.
//
// ADR-0008 `data-*` state contract: its one UI state with no native/ARIA styling home is
// *validity*. `aria-invalid` reaches assistive tech, but (per ADR-0008's rejected alternative "style
// off aria-*") ARIA is not a styling seam, so the element also mirrors validity as a bare-presence
// `data-invalid` attribute (`toggleAttribute`, absent when valid), the neutral styling seam a
// consumer keys off (`[data-invalid]` / `data-[invalid]:…`). Both channels are emitted together so
// they cannot drift, the same pattern the flagship grid uses for `aria-selected` + `data-selected`.
//
// The nesting contract for composing this primitive inside a form composer (which layer composes,
// who owns the draft, which side announces errors, and why an injected renderer is the wrong seam)
// is in `guides/design_system_authoring.md` §5k. `@statebloom/view` cannot import
// `@statebloom/ui` (the dependency runs one way only), so a composer that renders this primitive
// lives in this package (see `forms/`).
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
import { defineElement } from '@statebloom/view/view';
import {
  type ConfiguredControl,
  FormAssociatedElement,
  type FormSchemaResult,
  type NativeFormControl,
  reportInput,
  reportChange,
} from '@statebloom/view/forms';
import { isSecretAutocomplete } from './secret-autocomplete.js';
import { TypedCommit } from './typed-commit.js';

/** The `type` values `<sb-input>` accepts. */
export type InputType = 'email' | 'password' | 'search' | 'tel' | 'text' | 'url';

/**
 * The full WHATWG `inputmode` enumeration
 * (https://html.spec.whatwg.org/multipage/interaction.html#input-modalities:-the-inputmode-attribute)
 * Small and closed, so typed exhaustively rather than curated.
 */
export type InputMode =
  | 'decimal'
  | 'email'
  | 'none'
  | 'numeric'
  | 'search'
  | 'tel'
  | 'text'
  | 'url';

/**
 * The full WHATWG `enterkeyhint` enumeration: small and closed, typed exhaustively.
 */
export type InputEnterKeyHint = 'done' | 'enter' | 'go' | 'next' | 'previous' | 'search' | 'send';

// -------------------------------------------------------------------------------------------------
// Input Group addons: prefix/suffix composition.
//
// shadcn's "Input Group" pattern composes an icon or text addon onto a text input. Two layout
// models exist:
//
//   (A) Overlay: the input keeps its own border/focus ring; an addon is absolutely positioned inside
//       the field's padding box, and the input gets extra `pl-*`/`pr-*` to make room. This works for
//       a fixed-width search icon and leaves `inputBase` untouched, but it does not generalize: a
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
// and the `<input>` keeps `inputBase`, so the rendered look is what the `input-*.png` visual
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
 * A single prefix/suffix addon composed onto {@link InputConfiguration.prefixAddon} /
 * {@link InputConfiguration.suffixAddon}. See the file section above this type for the design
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

/** Configuration for `<sb-input>`. */
export interface InputConfiguration {
  /**
   * Forwarded verbatim to the native `autocomplete` attribute; see {@link AutocompleteToken} for the
   * accepted values. Native browser/password-manager autofill assistance; has no effect on
   * validation or the committed value.
   */
  readonly autocomplete?: AutocompleteToken;
  /**
   * Escape-hatch extra classes on the `<input>`: **the override contract** (§2/§9). Merged last
   * through `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility
   * deterministically beats the primitive's own default (e.g. `class: 'h-20'` drops the `size`
   * height).
   */
  readonly class?: string;
  /**
   * Opt in to controlled mode: {@link InputConfiguration.value} becomes authoritative on
   * **every** configuration assignment, so an external write replaces what is displayed even after
   * the user has typed into the control.
   *
   * **Omit it for an uncontrolled field.** The default (uncontrolled) is the right answer for an
   * ordinary form field, where the draft is the user's in-progress content and a caller re-rendering
   * for an unrelated reason must not clobber it: the gallery's password-visibility toggle flips `type` on
   * a live element while the typed password stays put, and would wipe that password if `value` were
   * unconditionally authoritative. See `FormAssociatedElement.configurationIdentity()`'s doc for the
   * content-shaped/state-shaped distinction this flag straddles, and
   * {@link InputElement.configurationIdentity} for exactly what the flag does.
   *
   * Set it when the value has an external source of truth the user's typing is only one input to:
   * a URL-derived search box, where "Clear filters" and the browser Back button both have to be able
   * to put text back into the control. A controlled host that round-trips each keystroke through its
   * own state may safely re-push an unchanged value while later keystrokes are still arriving: an
   * unchanged value is an unchanged identity, so the echo takes the in-place path and does not
   * interrupt typing. Only a value that actually differs rebuilds the draft.
   */
  readonly controlled?: boolean;
  readonly disabled?: boolean;
  /**
   * Forwarded verbatim to the native `enterkeyhint` attribute: hints the on-screen keyboard's Enter
   * key label/icon (e.g. "Search", "Go") on touch devices. See {@link InputEnterKeyHint} for the
   * closed WHATWG enumeration. Purely a rendering hint to the platform; has no effect on submission.
   */
  readonly enterKeyHint?: InputEnterKeyHint;
  /**
   * Message shown (and wired via `aria-describedby`) when `invalid` is true. **Always pass this
   * alongside `invalid`**: the border's color+width change is not sufficient on its own; literal
   * text is the most robust, universally accessible channel explaining what is wrong.
   */
  readonly errorMessage?: string;
  /**
   * Visually hides the self-owned `label` (`sr-only`) while keeping it in the accessibility tree,
   * for dense inline/toolbar layouts where a visible label would crowd the row. Matches
   * `combobox`/`checkbox`/`switch`/`slider`/`date-picker`'s `hideLabel`. `class` cannot express
   * this, since it applies only to the `<input>` and leaves the label unchanged.
   *
   * Not a licence to drop the label: {@link InputConfiguration.label} stays required, stays
   * `<label for>`-associated, and stays announced. A visible label is the default, and the better
   * choice wherever the layout can carry one.
   */
  readonly hideLabel?: boolean;
  /**
   * Persistent help text, always visible (unlike `errorMessage`, which only shows while `invalid`).
   * Rendered as its own `<p>` directly below the control, above any error message, and folded into
   * `aria-describedby` alongside the error id, via {@link composeDescribedBy}, hint id first, so
   * neither source silently replaces the other. Persists across `invalid` toggling:
   * the constraint the hint explains stays visible even while the error is also showing.
   */
  readonly hint?: string;
  /**
   * Forwarded verbatim to the native `inputmode` attribute: hints which virtual keyboard layout a
   * touch device should present (e.g. `'numeric'` for a numeric-only pad). See {@link InputMode} for
   * the closed WHATWG enumeration. Purely a rendering hint to the platform; has no effect on what the
   * control accepts or validates; pair with a real `type`/consumer-owned validation for that.
   */
  readonly inputMode?: InputMode;
  /**
   * Consumer-owned validity. Drives `aria-invalid` (a11y) and `data-invalid` (styling seam), and
   * thickens the border alongside its color swap (`border-2` vs the default 1px `border`) so the
   * signal does not depend on color perception. Always pair with `errorMessage`; see its doc.
   */
  readonly invalid?: boolean;
  /** Required accessible label, rendered as an associated `<label>`. */
  readonly label: string;
  /**
   * Forwarded verbatim to the native `maxlength` attribute: the browser **refuses** the keystroke
   * past the limit. `@statebloom/view`'s `DeclarativeField` (`kind: 'input'`) carries `maxLength` as
   * a presentational affordance too. Native `maxlength` is a *hard input truncation* that prevents an
   * impossible state from being typed: it produces no message, no `:invalid`, and no submit-time
   * feedback, so it is not validation in the contract-first sense. The
   * authoritative constraint lives in the consumer's schema (e.g. a six-digit login code pinned by
   * `/^[0-9]{6}$/`); this attribute is the DOM's *echo* of it, never its source of truth. Optional;
   * omit it for no limit.
   *
   * **Authoring rule: always pair `maxLength` with a `hint` that states the limit.** A silently
   * swallowed keystroke with no explanation is a well-known accessibility complaint; `hint` is the
   * persistent, `aria-describedby`-wired channel that answers it, and it is visible *before* the user
   * reaches the limit. This rule is documented without enforcement, as with the `invalid` + `errorMessage`
   * pairing, so the primitive keeps one consistent authoring-rule model.
   */
  readonly maxLength?: number;
  readonly name?: string;
  readonly onInput?: (value: string) => void;
  readonly placeholder?: string;
  /**
   * A prefix addon composed immediately before the `<input>`: an icon, meaningful text, or a
   * caller-wired interactive control. See the file section above {@link InputAddon} for the
   * kind-by-kind a11y contract and the segmented-layout decision. Configuring either `prefixAddon`
   * or `suffixAddon` moves the border from the `<input>` to its wrapper `<div>`, which owns the
   * border instead; with neither configured, the `<input>` keeps its own border. The `<input>` node
   * is the same either way, so adding or removing an addon keeps focus and the caret.
   */
  readonly prefixAddon?: InputAddon;
  /** Sets the native `required` attribute and shows a visible ` *` after the label text (hidden
   * from assistive tech, which hears "required" from the control). */
  readonly required?: boolean;
  /** Control height, padding and type size; see {@link InputSize}. Defaults to `'md'`. */
  readonly size?: InputSize;
  /**
   * A suffix addon composed immediately after the `<input>`; see
   * {@link InputConfiguration.prefixAddon} for the full contract; this is its trailing counterpart.
   * Also the last entry in the composed `aria-describedby` order; see {@link InputAddon}'s
   * file-header ordering note.
   */
  readonly suffixAddon?: InputAddon;
  readonly testId?: string;
  readonly type?: InputType;
  readonly value?: string;
}

/** One size scale everywhere (§1): `sm` is 32px tall, `md` (the default) 40px, `lg` 48px, the
 * same steps as `textarea`'s and `selectTriggerClass()`'s `size`, so a row of mixed controls lines
 * up. */
export type InputSize = 'sm' | 'md' | 'lg';

interface InputDraft {
  value: string;
}

// SC 1.4.12 (Text Spacing, AA): a fixed `h-*` is correct here. The value text this class sizes lives
// inside a native `<input>`, which never wraps its own content (overflow scrolls horizontally inside
// the control, the platform's standard single-line text-field behavior, not a WCAG clipping
// failure), so unlike `date-picker.ts`'s trigger `<button>` (a text flow container that does wrap
// under the SC 1.4.12 overrides at narrow widths), a taller line box here has nothing that can
// vertically clip. This was checked by hand under the four SC 1.4.12 overrides at 320/667/1024px;
// no automated check in this repository applies them.
const inputBase =
  'font-[family-name:inherit] flex w-full rounded-control border bg-surface text-app-fg placeholder:text-text-soft focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';

// size → height, inline padding and type size. Shared by the bare `<input>` and the `<input>`
// inside an addon wrapper, so both paths grow by the same steps. Every size is 16px below `md`
// (`text-base`): iOS Safari zooms the page when a focused field computes under 16px. `sm` and `md`
// step down to `text-sm` from `md` up; `lg` stays `text-base`.
const inputSizes: Record<InputSize, string> = {
  sm: 'h-8 px-3 py-1 text-base md:text-sm',
  md: 'h-10 px-3 py-2 text-base md:text-sm',
  lg: 'h-12 px-4 py-2.5 text-base',
};

// A `kind: 'text'` addon's floor and type size per control size: a floor, never a fixed height (see
// `renderInputAddon`), at the height the `<input>` beside it has.
const textAddonSizes: Record<InputSize, string> = {
  sm: 'min-h-8 text-sm',
  md: 'min-h-10 text-sm',
  lg: 'min-h-12 text-base',
};

// The segmented-wrapper classes, used only on the addon path (see the safety property note above
// `InputAddon`). Not derived from `inputBase` above: the wrapper owns the border/background/ring
// that `inputBase` puts directly on the `<input>`, so sharing the constant would risk the two
// drifting into each other instead of staying two separate, independently audited strings.
//
// SC 1.4.12: the wrapper carries no fixed height. `items-center` (not the flex default, `stretch`)
// sizes the row to its tallest child's own content height, so a `kind: 'text'` addon that wraps
// under the text-spacing overrides grows the row instead of being clipped by it. The `<input>`
// itself is still fixed-height (see `inputBase`'s note); it just does not dictate the wrapper's
// height.
//
// No `overflow-hidden`, and no `focus-within:ring`; both fail a rendered focus-indicator check:
//   - `focus-within:ring-focus` on this wrapper would put the focus indicator on an element that is not
//     the one receiving focus. Reading the focused element's computed style, as a rendered focus
//     check would, gives `{"boxShadow":"none","outlineStyle":"none","outlineWidth":0}` for the
//     group's `<input>` in that case (no automated check in this repository reads it). The ring is
//     on the input itself instead (see `inputGroupControlBase`), so the element that
//     takes focus is the element that shows it, the most robust reading of SC 2.4.7, and the one the
//     no-addon path satisfies via `inputBase`.
//   - `overflow-hidden` would only clip addon backgrounds to this radius. The addons have no
//     background of their own, so it would clip nothing, but it would clip the input's ring.
const inputGroupWrapperBase = 'flex w-full items-center rounded-control border bg-surface';

// The `<input>` inside a segmented wrapper: no border and no background of its own (the wrapper's
// `border`/`bg-surface` show around and through it instead), but it keeps `inputBase`'s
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
  'font-[family-name:inherit] flex min-w-0 flex-1 border-0 bg-transparent text-app-fg placeholder:text-text-soft focus:outline-hidden focus:ring-focus focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50';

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
      return html`<span aria-hidden="true" class="flex items-center px-3 text-text-muted"
        >${addon.content}</span
      >`;
    case 'text':
      // Meaningful: not aria-hidden, carries the id template() folds into aria-describedby.
      // `min-h-*` is a floor, never a fixed `h-*`: a text addon is a flowed-text container and
      // does not get `inputBase`'s "native input never wraps" exemption (SC 1.4.12).
      return html`<span
        class=${`flex ${textAddonSizes[size]} items-center px-3 text-text-muted`}
        id=${ifDefined(id)}
        >${addon.content}</span
      >`;
    case 'action':
      // The caller's control is placed as-is: not aria-hidden, not wrapped in anything that would
      // change its focusability or accessible name.
      return html`<span class="flex items-center px-1">${addon.content}</span>`;
  }
}

let inputSeq = 0;

/** `<sb-input>`: a form-associated text input. */
export class InputElement extends FormAssociatedElement<InputConfiguration, InputDraft, string> {
  /**
   * Per-instance, monotonically unique id. **There is no caller-chosen id override in
   * `InputConfiguration`**: this id is internal wiring for `<label for>` and
   * `aria-describedby` and is unavailable as a public hook. A pinned caller id becomes a *duplicate-id* defect the
   * instant the same configuration renders twice (two mounts of one form, a list of rows, a
   * gallery), and duplicate ids silently break the label/description association this id
   * exists to make correct. The supported external hooks are `testId` (`data-testid`, for tests),
   * `name` (FormData/`ElementInternals` participation), and the accessible name (`label`) for
   * role/name queries, none of which need a literal id. The one legitimate use a caller might
   * reach for an id for — "focus this field" — is served by {@link InputElement.focus} instead.
   */
  readonly #inputId = `sb-input-${(inputSeq += 1)}`;

  public override connectedCallback(): void {
    // Light-DOM custom elements are inline by default; a block host makes the `w-full` control size to
    // its container. Set imperatively (no shared stylesheet edit) so the primitive stays self-contained.
    setDefaultDisplay(this, 'block');
    super.connectedCallback();
  }

  /** The `type` whose inner parts {@link requestRender} had WebKit build; another type starts over. */
  #partsBuiltFor: string | undefined = undefined;

  /**
   * After the render, has WebKit build the wrapper around the text of a filled field before its first
   * focus. Safari otherwise builds it when it adds its AutoFill button to the focused field, and then
   * selects the text again without saying that this came with the focus: VoiceOver says "Maya selected"
   * over the label (#467). A `list` that names nothing builds the wrapper, which stays. Not while the
   * field has the focus, where it would select again too.
   *
   * A `list` the app set on the inner field is the app's: the workaround neither overwrites nor
   * removes it, and tries again on a later render. Only the `none` it sets itself is removed.
   */
  protected override requestRender(): void {
    super.requestRender();
    const input = this.querySelector('input');
    if (!input?.value || input.type === this.#partsBuiltFor || input.matches(':focus')) return;
    if (input.hasAttribute('list')) return;
    this.#partsBuiltFor = input.type;
    input.setAttribute('list', 'none');
    input.removeAttribute('list');
  }

  /**
   * Make the inherited `HTMLElement.focus()` actually do something.
   *
   * This host is a light-DOM custom element with no `tabindex`, so it is not itself focusable: a
   * bare `focus()` on it silently no-ops, and for the same reason a bare `autofocus` *attribute*
   * on the host would never focus the inner control either (the platform's autofocus algorithm
   * requires the attribute-carrying element to be focusable itself, and there is no shadow root to
   * hang `delegatesFocus` off). Delegating here makes `focus()` work without adding any config
   * surface.
   *
   * There is **no `autofocus` configuration property**. Focus-on-load steals the
   * caret from wherever the user was, moves a screen-reader's virtual cursor past everything above
   * the field (skipping the very error/heading context that explains the form), and is the classic
   * WCAG 3.2.1 "On Focus" disorientation complaint. An imperative call keeps the *timing* decision
   * with the consumer (after a validation failure, on a deliberate step transition) instead of
   * baking "steal focus whenever I render" into the primitive.
   */
  public override focus(options?: FocusOptions): void {
    const input = this.querySelector('input');
    if (input === null) {
      // Not rendered yet (no configuration assigned, or called pre-connect): fall back to the
      // inherited behavior rather than throwing, so an early call is a harmless no-op.
      super.focus(options);
      return;
    }
    input.focus(options);
  }

  /**
   * Native `form.reset()` empties this light-DOM `<input>` (its native default is empty) before
   * the queued `formResetCallback` runs (custom-element reactions flush when `reset()` returns). When the
   * draft already equals the baseline, lit's `.value=${draft}` binding sees the same last-committed value
   * and skips the write, leaving the control empty (and natively submitted empty) while the draft keeps
   * the seed. Write the restored draft back whenever the live DOM value disagrees with it. A differing
   * edited value is already rewritten by the re-render, so this is a no-op there.
   */
  public override formResetCallback(): void {
    super.formResetCallback();
    const input = this.querySelector('input');
    if (input !== null && input.value !== this.draft.value) {
      input.value = this.draft.value;
    }
  }

  /** The kind of text the field takes. */
  public get type(): InputType {
    return this.configurationOrNull?.type ?? 'text';
  }

  protected override configuredControl(): ConfiguredControl {
    return this.configurationOrNull ?? {};
  }

  /** The native control inside has the constraints, so the browser validates it. */
  protected override get validatedControl(): NativeFormControl | null {
    return this.querySelector('input');
  }

  protected override draftValueOf(draft: InputDraft): string {
    return draft.value;
  }

  protected override draftWithValue(_draft: InputDraft, value: unknown): InputDraft {
    return { value: value as string };
  }

  protected createDraft(configuration: InputConfiguration): InputDraft {
    return { value: configuration.value ?? '' };
  }

  /**
   * The `controlled` opt-in, and nothing else. Returns the base's `undefined` sentinel for
   * every configuration that omits {@link InputConfiguration.controlled}, so the default path is the
   * inherited behaviour: after the first assignment every `.configuration =` keeps the existing
   * draft, and a re-render for an unrelated reason cannot clobber in-progress typing.
   *
   * `value` is not folded into the identity unconditionally. `input` is a content-shaped primitive
   * (unlike `checkbox`/`switch`, which are state-shaped and override this unconditionally): its draft
   * is the user's own text. Under an unconditional fold, the show/hide-password toggle (a supported
   * `kind: 'action'` addon) would flip `type`, produce a new configuration, rebuild the draft, and
   * wipe the password the user just typed.
   *
   * The composite adds a fixed leading segment to the value. `value` alone would return
   * `undefined` for a controlled configuration that omits `value`, which is exactly the uncontrolled
   * sentinel: flipping uncontrolled -> controlled-with-no-value would then compare equal, take the
   * fast path, and silently ignore the caller's assertion of control. `controlled|…` is never
   * `undefined`, so the two modes can never be confused for one another. At the two transitions:
   *   - uncontrolled -> controlled: `undefined` vs `controlled|…`, always unequal, so the draft is
   *     rebuilt from `value`. Correct: the caller has just declared `value` authoritative.
   *   - controlled -> uncontrolled: `controlled|…` vs `undefined`, also always unequal, so the flip
   *     rebuilds once from the final configuration and the draft is preserved from then on.
   *     Preserving across the flip instead would leave the control displaying a value the new
   *     configuration never asked for.
   * Absent `value` and `value: ''` collapse to the same key: `createDraft` maps both to
   * `''`, so distinguishing them could only ever produce a spurious rebuild.
   *
   * A primitive, never an object: the base compares with `Object.is`, so a fresh object literal is
   * reference-unequal on every call and would force an unconditional draft rebuild, the behaviour
   * this override exists to avoid making the default.
   */
  protected override configurationIdentity(configuration: InputConfiguration): unknown {
    return configuration.controlled === true
      ? `controlled|${configuration.value ?? ''}`
      : undefined;
  }

  /** Whether the value is a secret (`type: 'password'`, or an autocomplete value that
   * `isSecretAutocomplete` accepts). Latched: once any configuration has made the field a
   * secret it stays one for the element's lifetime, so a show/hide toggle that switches a password
   * field to `type: 'text'` does not make the typed password restorable. Every configuration
   * assignment reads this (through `refreshFormValue` and `restoreDraft`), so each one is seen. */
  #holdsSecret(): boolean {
    const config = this.currentConfiguration;
    if (config.type === 'password' || isSecretAutocomplete(config.autocomplete)) {
      this.#secretLatched = true;
    }
    return this.#secretLatched;
  }

  #secretLatched = false;

  /** The host submits the raw string, like a native text control: an empty value is an empty
   * entry, and a configuration-disabled control contributes nothing. */
  protected override serializeFormValue(draft: InputDraft): string | null {
    return this.currentConfiguration.disabled === true ? null : draft.value;
  }

  /** The restorable state is the serialised draft, the shape `restoreDraft` reads back (and the one
   * older versions stored). It excludes the raw submission value. A secret is submitted but never
   * handed to the browser as restorable state, like a native password input. */
  protected override restorableState(draft: InputDraft): string | null {
    return this.#holdsSecret() ? null : JSON.stringify(draft);
  }

  /** A restored state never repopulates a secret, including one stored before it was a secret. */
  protected override restoreDraft(draft: InputDraft, state: string | null): InputDraft | null {
    return this.#holdsSecret() ? null : super.restoreDraft(draft, state);
  }

  protected fieldLabel(): string {
    return this.currentConfiguration.label;
  }

  // A plain text control has no internal domain rules; validity is consumer-owned (`invalid`). Parsing
  // always succeeds; the committed value is the raw string.
  protected parseDraft(draft: InputDraft): FormSchemaResult<string> {
    return { data: draft.value, success: true };
  }

  protected commitValue(): void {
    // No submit affordance of its own; the value flows to any associated form via ElementInternals
    // (the base class does it). Nothing to do here.
  }

  /** The `name` for the inner native control. A host with a non-empty `name` is the only
   * submitter, so the inner control carries none; an empty host `name` submits nothing, so it does
   * not count. */
  #controlName(configuration: InputConfiguration): string | undefined {
    const hostName = this.getAttribute('name');
    return hostName === null || hostName === '' ? configuration.name : undefined;
  }

  protected template(): TemplateResult {
    const config = this.currentConfiguration;
    const invalid = config.invalid === true;
    // ADR-0008: mirror validity onto the host as a bare-presence data attribute (absent when valid).
    this.toggleAttribute('data-invalid', invalid);

    const disabled = this.isDisabled() || config.disabled === true;
    const size = config.size ?? 'md';
    const hintId = `${this.#inputId}-hint`;
    const errorId = `${this.#inputId}-error`;
    const showHint = Boolean(config.hint);
    const showError = invalid && Boolean(config.errorMessage);
    // `visuallyHiddenClass()` (never `hidden`) keeps the label in the accessibility tree.
    const labelClass =
      config.hideLabel === true ? visuallyHiddenClass() : 'text-sm font-semibold text-app-fg';

    // One template for both shapes. A second template literal for the addon path would make
    // lit-html discard the rendered nodes when the first addon appears or disappears, replacing the
    // focused `<input>` (focus and caret lost, e.g. by a clear button shown only while the field has
    // a value). The wrapper `<div>` and the two addon slots are therefore always present; only
    // their content and classes change.
    const hasAddon = config.prefixAddon !== undefined || config.suffixAddon !== undefined;
    // A `kind: 'text'` addon needs a stable id folded into aria-describedby; `'icon'`/`'action'`
    // addons do not describe anything of their own, so they get no id (`addonTextId` returns
    // `undefined` for both; see its doc).
    const prefixTextId = addonTextId(config.prefixAddon, `${this.#inputId}-prefix`);
    const suffixTextId = addonTextId(config.suffixAddon, `${this.#inputId}-suffix`);
    // Ordering: prefix (leading, most primary context) -> hint -> error -> suffix (trailing,
    // supplementary); see the aria-describedby ordering note above `InputAddon`'s declaration. Hint
    // before error is the ordering convention of `packages/view/src/forms/field.ts`'s `fieldA11y()`
    // (help before error): the hint explains the constraint, the error reports the current
    // violation of it, so a screen reader hears the context before the problem.
    const describedBy = composeDescribedBy(
      prefixTextId,
      showHint ? hintId : undefined,
      showError ? errorId : undefined,
      suffixTextId
    );
    // `forced-colors:border-dashed`: `border-destructive` vs. `border-border-control` is a
    // color-only distinction, and both resolve to the same forced-colors border color once the
    // author's palette is replaced. `border-style` is not color-adjusted, so a dashed border
    // stays the invalid signal even when the color channel collapses (`aria-invalid` carries it for
    // the accessibility tree). The border sits on the `<input>` without an addon and on the wrapper
    // with one.
    const borderClass = invalid
      ? 'border-2 border-destructive forced-colors:border-dashed'
      : 'border-border-control';

    return html`
      ${fieldLabel({
        class: labelClass,
        for: this.#inputId,
        label: config.label,
        required: this.required,
      })}
      <div
        class=${ifDefined(
          hasAddon
            ? cn(
                inputGroupWrapperBase,
                borderClass,
                // Cursor only, never `opacity-50` here. See `inputGroupControlBase`'s note: a
                // wrapper-level opacity fades the addon spans (which are not disabled) and fails
                // the axe contrast sweep at 2.26:1. The dimming lives on the natively disabled
                // `<input>`, which axe correctly skips.
                disabled ? 'cursor-not-allowed' : undefined
              )
            : undefined
        )}
      >
        ${
          config.prefixAddon !== undefined
            ? renderInputAddon(config.prefixAddon, prefixTextId, size)
            : nothing
        }
        <input
          aria-describedby=${describedBy ?? nothing}
          aria-invalid=${invalid ? 'true' : 'false'}
          autocomplete=${ifDefined(config.autocomplete)}
          class=${
            hasAddon
              ? cn(inputGroupControlBase, inputSizes[size], config.class)
              : cn(inputBase, inputSizes[size], borderClass, config.class)
          }
          data-testid=${config.testId ?? nothing}
          ?disabled=${disabled}
          enterkeyhint=${ifDefined(config.enterKeyHint)}
          id=${this.#inputId}
          inputmode=${ifDefined(config.inputMode)}
          maxlength=${ifDefined(config.maxLength)}
          name=${ifDefined(this.#controlName(config))}
          placeholder=${ifDefined(config.placeholder)}
          ?required=${this.required}
          type=${config.type ?? 'text'}
          .value=${this.draft.value}
          @blur=${this.#handleCommit}
          @change=${this.#handleCommit}
          @input=${this.#handleInput}
          @keydown=${this.#handleEnter}
        />
        ${
          config.suffixAddon !== undefined
            ? renderInputAddon(config.suffixAddon, suffixTextId, size)
            : nothing
        }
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

  readonly #handleInput = (event: Event): void => {
    event.stopPropagation();
    const before = this.value;
    const value = (event.currentTarget as HTMLInputElement).value;
    this.updateDraft({ value });
    this.#typed.edit(this, before, () =>
      reportInput(this, event as InputEvent, () => this.currentConfiguration.onInput?.(value))
    );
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
}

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
