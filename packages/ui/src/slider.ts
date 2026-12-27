// Slider primitive: a custom element for a single-thumb or two-thumb (range) slider with keyboard
// support and optional marks. It commits a `number`, or `[number, number]` in range mode
// (`Array.isArray(config.value)` selects the mode). Design reasoning: packages/ui/DESIGN.md,
// "slider.ts". Form participation: packages/ui/README.md, "`date-picker` and `slider`: native form
// participation".
//
// Pattern: WAI-ARIA APG "Slider" (https://www.w3.org/WAI/ARIA/apg/patterns/slider/) and its
// multi-thumb example. Each thumb is a focusable `role="slider"` with `aria-valuemin`/
// `aria-valuemax`/`aria-valuenow`; in range mode a thumb's bounds are the other thumb's value, so
// thumbs never cross. `aria-label`/`aria-labelledby` pass through; `label` is optional.
//
// Keyboard (stated for LTR). The same interaction shape as the MIT-licensed Base UI Slider
// (https://base-ui.com/react/components/slider) and the Zag.js / Ark UI slider state machines, with
// no source taken from them:
//   ArrowRight / ArrowUp      increment by `step` (ArrowRight inverts under RTL)
//   ArrowLeft / ArrowDown     decrement by `step` (ArrowLeft inverts under RTL)
//   Shift+Arrow, Page Up      increment by `largeStep` (default `step * 10`)
//   Shift+Arrow, Page Down    decrement by `largeStep`
//   Home / End                the thumb's own min / max
//
// RTL note. Direction comes from `resolveTextDirection(this)` per interaction; there is no `dir`.
//   1. Positions use `inset-inline-start: N%`, so the markup is identical in both directions.
//   2. Pointer math measures from `rect.right` under RTL.
//   3. Only the horizontal arrow pair inverts.
//   4. Centring pairs `-translate-x-1/2` with an RTL `translate-x-1/2`, keyed on `dir` ancestors
//      (design_system_authoring.md §5j rule 7), never `:dir()` or Tailwind's `rtl:`.
//
// Rules:
//   - Pressing the track jumps to that value and captures the pointer; in range mode the nearest
//     thumb moves.
//   - `data-*` state: `data-dragging` and `data-disabled` only; `data-thumb-index` is a test seam.
//   - `marks`: decorative, `aria-hidden="true"` and `pointer-events-none`.
//   - No `AnchorController`: this is an inline control, not an overlay.
import {
  cx,
  defineElement,
  html,
  ifDefined,
  nothing,
  render,
  resolveTextDirection,
  setDefaultDisplay,
  styleProperties,
  tag as resolveTag,
  type TemplateResult,
  upgradeProperties,
  visuallyHiddenClass,
} from '@statebloom/view/view';
import {
  type ConfiguredControl,
  formControl,
  type FormSubmission,
  reportChange,
  reportInput,
} from '@statebloom/view/forms';
import { InstanceMessages, messageSource, type MessageSource } from '@statebloom/view/messages';
import { cn } from './cn.js';
import { HTMLElementBase } from './html-element-base.js';
import type { SliderMessages } from './messages.js';
import { hasCommandModifier } from './modifier-keys.js';
import { TARGET_SIZE_MIN_CLASS } from './target-size.js';

/** A single tick mark rendered along the track at `value` (as a percentage of `min..max`), with an
 * optional visual `label` beneath it. Purely decorative; see the file header's `marks` note. */
export interface SliderMark {
  readonly label?: string;
  readonly value: number;
}

/** Fields shared by both single-thumb and range configurations. */
interface SliderSharedConfiguration {
  /** Passthrough accessible name, for a caller supplying a plain string label. */
  readonly ariaLabel?: string;
  /** Id of the element that names the slider, such as a visible label the caller renders
   * (preferred when one exists). A `<label for>` cannot name the thumb; see `id`. */
  readonly ariaLabelledby?: string;
  /**
   * Escape-hatch extra classes on the track: the override contract (§2/§9). Merged last through
   * `cn`. Once `@statebloom/ui/merge` is loaded, a conflicting consumer utility deterministically
   * beats the primitive's own default (`class: 'h-3'` drops `h-2`).
   */
  readonly class?: string;
  readonly disabled?: boolean;
  /** Visually hides the self-owned `label` (`sr-only`); see `combobox`'s `hideLabel`. Only
   * meaningful together with `label`. */
  readonly hideLabel?: boolean;
  /** Element id applied to the focusable thumb (`role="slider"`), for references such as a test
   * selector. It does not let a `<label for>` name the thumb: a `div` is not labelable, so name the
   * slider with `label`, `ariaLabelledby` or `ariaLabel`. In range mode, suffixed `-lower`/`-upper`
   * for the two thumbs. */
  readonly id?: string;
  /** Optional self-owned label (rendered like `input`/`combobox`'s own `label`). Omit when the caller
   * supplies its own external label and wires `ariaLabelledby` instead. */
  readonly label?: string;
  /** Large-step size for Shift+Arrow / Page Up / Page Down. Defaults to `step * 10`. */
  readonly largeStep?: number;
  /** Optional decorative tick marks + labels along the track; see the file header's `marks` note. */
  readonly marks?: ReadonlyArray<SliderMark>;
  readonly max?: number;
  readonly min?: number;
  /** Form field name. The slider is form-associated: a named single slider contributes its
   * value as `name`; a named range slider contributes `{name}-lower` and `{name}-upper`. Unnamed
   * sliders contribute nothing. A non-empty `name` attribute on the host takes precedence; this one
   * is then not submitted. The name actually submitted
   * (the host's, when it has one) is mirrored onto each thumb as `data-name`. */
  readonly name?: string;
  readonly step?: number;
  readonly testId?: string;
}

/** Single-thumb configuration: `value`/`onChange` carry a number. A config whose `value` is not an
 * array is single-thumb mode. */
export interface SingleSliderConfiguration extends SliderSharedConfiguration {
  /** Called with the new value on every committed change (keyboard step, click-to-position, or drag). */
  readonly onChange?: (value: number) => void;
  /** The current value (controlled). */
  readonly value: number;
  /** Optional `aria-valuetext` for when the plain numeric value is not a useful announcement: a
   * fixed string, or a function of the current value. */
  readonly valueText?: string | ((value: number) => string);
}

/** Two-thumb range configuration. `value`/`onChange` carry a `[lower, upper]` tuple instead of a bare
 * number; the element picks this mode at runtime via `Array.isArray(config.value)`. */
export interface RangeSliderConfiguration extends SliderSharedConfiguration {
  /** Name of the lower thumb, in the caller's language. Screen readers announce it after the
   * slider's own name (`ariaLabel`, `ariaLabelledby` or `label`), so "Price" and "Minimum" read as
   * "Price Minimum". Default: the `lower` message, "Minimum". */
  readonly lowerLabel?: string;
  /** Called with the new `[lower, upper]` tuple on every committed change, always sorted ascending,
   * never a crossed pair (no-crossover is enforced before `onChange` fires). */
  readonly onChange?: (value: [number, number]) => void;
  /** Name of the upper thumb; see `lowerLabel`. Default: the `upper` message, "Maximum". */
  readonly upperLabel?: string;
  /** The current `[lower, upper]` value (controlled). */
  readonly value: readonly [number, number];
  /** Optional `aria-valuetext` for a thumb, called with that thumb's value and its index (`0` lower,
   * `1` upper). A single fixed string would announce the same text on both thumbs, so range mode
   * takes a function only. */
  readonly valueText?: (value: number, index: 0 | 1) => string;
}

/** Configuration for `<sb-slider>`, single or range mode. */
export type SliderConfiguration = SingleSliderConfiguration | RangeSliderConfiguration;

function isRangeConfig(config: SliderConfiguration): config is RangeSliderConfiguration {
  return Array.isArray(config.value);
}

/** What a slider holds: a number, or the lower and upper value of a range. */
export type SliderValue = number | readonly [lower: number, upper: number];

const sameValue = (a: SliderValue, b: SliderValue): boolean =>
  typeof a === 'number' || typeof b === 'number' ? a === b : a[0] === b[0] && a[1] === b[1];

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const decimalPlaces = (n: number): number => {
  const [mantissa = '', exponent = '0'] = String(n).split('e');
  const fraction = mantissa.split('.')[1]?.length ?? 0;
  return Math.max(0, fraction - Number(exponent));
};

/** Snap to the step grid anchored at `min` (the grid keyboard stepping walks), clamp to the
 * bounds, then round away binary noise to the precision `min`/`step` configure (0.1 steps give
 * `0.3`, not `0.30000000000000004`). */
const quantize = (raw: number, min: number, max: number, step: number): number => {
  if (!(step > 0)) return clamp(raw, min, max);
  const snapped = min + Math.round((raw - min) / step) * step;
  const places = Math.min(100, Math.max(decimalPlaces(step), decimalPlaces(min)));
  return clamp(Number(snapped.toFixed(places)), min, max);
};

/** Keyboard stepping adds `step`/`largeStep` to the current value, so round the sum to the
 * finest precision any operand carries (0.2 + 0.1 → `0.3`, not `0.30000000000000004`). Unlike
 * `quantize` this does not re-snap to the grid, so off-grid values keep their offset. */
const denoise = (raw: number, ...operands: readonly number[]): number => {
  const places = Math.min(100, Math.max(...operands.map(decimalPlaces)));
  return Number(raw.toFixed(places));
};

const percentOf = (value: number, min: number, max: number): number =>
  max === min ? 0 : ((value - min) / (max - min)) * 100;

/** The accessible-name attributes of one range thumb: the slider's own name followed by the thumb's
 * (`Price Minimum`). With an external `aria-labelledby`, the thumb references itself after it, so
 * its `aria-label` is the second part; otherwise `aria-label` carries both. */
const rangeThumbName = (
  ariaLabel: string | undefined,
  labelledby: string | undefined,
  thumbId: string, // parse-once-exempt: DOM element id (aria-labelledby target), not a domain identifier.
  thumbLabel: string
): { readonly ariaLabel: string; readonly ariaLabelledby: string | undefined } =>
  labelledby
    ? { ariaLabel: thumbLabel, ariaLabelledby: `${labelledby} ${thumbId}` }
    : {
        ariaLabel: ariaLabel ? `${ariaLabel} ${thumbLabel}` : thumbLabel,
        ariaLabelledby: undefined,
      };

// `touch-pan-y`: a finger drag along the track is the slider's own gesture, but a vertical swipe that
// starts on it still scrolls the page, so a page of sliders stays scrollable by touch. Without a
// `touch-action` the browser claims a drifting touch as a pan and fires `pointercancel`, which ends
// the drag. `touch-action` is the intersection of an element and its ancestors up to the scroller, so
// the thumbs, children of the track, are covered by this one declaration.
// `before:`: a transparent 24px-high band centred on the 8px track (SC 2.5.8), still part of the
// track for pointer events. `before:-inset-y-2` adds 8px above and below; the label's own `mb-2`
// keeps the band off the label.
// Forced colors replace backgrounds, so the track and range take SystemColors as `progress()` does:
// an outline for the track's extent (a border would eat into the 8px track), `Highlight` for the range.
const trackBase =
  "relative flex h-2 w-full cursor-pointer touch-pan-y items-center rounded-full bg-[color:var(--surface-muted)] before:absolute before:inset-x-0 before:-inset-y-2 before:content-[''] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 forced-colors:bg-[Canvas] forced-colors:outline forced-colors:outline-1 forced-colors:[outline-color:CanvasText]";
const rangeBase =
  'absolute h-full rounded-full bg-[color:var(--accent-strong)] forced-colors:bg-[Highlight]';
// `forced-colors:data-[dragging]:…`: `data-dragging`'s other visual signal is `cursor-grabbing`, a
// real channel (cursor shape is never color-adjusted), but a mid-drag pointer is often occluded by
// the pointer itself, and it conveys nothing to a user who checks the thumb after releasing focus, or
// via a screenshot. `outline` + an explicit `Highlight` (a SystemColor keyword; the UA is required to
// leave an author-specified SystemColor alone, unlike `--focus-ring`'s themed value) gives a second,
// glanceable signal that survives forced colors without depending on the shadow-based
// `focus-visible:ring-*` above, which forced colors suppresses entirely (`box-shadow` is one of the
// color-adjusted properties). Focus is covered by `focus:outline-hidden`, whose transparent outline
// forced colors paints, plus the ring; this is the drag-specific (non-focus) case.
// `-translate-x-1/2` plus the RTL `translate-x-1/2` centres the box on its `inset-inline-start`, in
// both directions. `translate` has no logical counterpart in CSS, so the sign flip is explicit.
// The RTL variant adds attribute selectors to the class, so it outranks the unvarianted base outright
// instead of relying on stylesheet order. Nothing else sets `translate-x` on these three boxes,
// unlike `switch.ts`'s thumb, which does not use this idiom because its
// `group-data-[state=on]:translate-x-*` would be a rival.
const thumbBase = `absolute h-6 w-6 ${TARGET_SIZE_MIN_CLASS} -translate-x-1/2 [[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:translate-x-1/2 cursor-grab rounded-full border border-border-control bg-surface shadow focus:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring data-[dragging]:cursor-grabbing forced-colors:data-[dragging]:outline forced-colors:data-[dragging]:outline-2 forced-colors:data-[dragging]:[outline-color:Highlight]`;
// `-translate-y-1/2` stays physical and unpaired: the BLOCK axis is not mirrored by `direction`.
const markBase =
  'absolute top-1/2 h-1.5 w-1.5 -translate-x-1/2 [[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:translate-x-1/2 -translate-y-1/2 rounded-full border border-border-control bg-surface';
const markLabelBase =
  'absolute top-4 start-1/2 -translate-x-1/2 [[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:translate-x-1/2 whitespace-nowrap text-xs text-text-muted';

const sliderText: MessageSource<SliderMessages> = /* @__PURE__ */ messageSource({
  slider: { lower: 'Minimum', upper: 'Maximum' },
});

let sliderSeq = 0;

// No `@customElement` JSDoc tag here: this class is framework-neutral (the host supplies the tag
// string at runtime via `defineSlider(tag)`, and a consumer can register it under any tag). A host
// that wants lit-analyzer recognition annotates its own registration.
/**
 * The slider custom element (`<sb-slider>`): one focusable thumb with a numeric `value`, or two
 * thumbs with a `[lower, upper]` range. It takes a {@link SliderConfiguration} through its
 * `configuration` property, is form-associated, and handles arrow, Page Up/Down, Home and End keys
 * and pointer dragging.
 */
export class SliderElement extends /* @__PURE__ */ formControl(HTMLElementBase) {
  readonly #baseId = `sb-slider-${(sliderSeq += 1)}`;
  readonly #messages = new InstanceMessages(sliderText, () => {
    if (this.#config !== null) this.#renderView();
  });
  #config: SliderConfiguration | null = null;
  /** The value as it was written: {@link value} reads it for the mode and moves it into the range, so
   * the order in which a host writes the value and its limits does not matter. */
  #written: SliderValue | undefined;
  /** What a form reset restores, as written: the first configured value of the mode until a host
   * writes a default. */
  #default: SliderValue | undefined;
  /** Whether the value was written, moved or restored since it last showed the default. */
  #changed = false;
  #dragging = false;
  /** The value when the pointer gesture began. */
  #gestureStart: SliderValue | null = null;
  #rangeDraggingIndex: 0 | 1 | null = null;
  /** Value of a collapsed pair that a gesture began exactly on; the thumb to drag is chosen by
   * the first movement's value-space direction. `null` when no such gesture is in flight. */
  #rangePendingAt: number | null = null;
  /** The name the host submits under, resolved at the start of each render; also on each thumb. */
  #submitName = '';

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<SliderMessages> | undefined {
    return this.#messages.override;
  }

  public set messages(messages: Partial<SliderMessages> | undefined) {
    this.#messages.override = messages;
  }

  /** `'range'`, as on the native control. */
  public get type(): 'range' {
    return 'range';
  }

  /** The value: a number, or `[lower, upper]` for a range. What is read lies within `min` and `max`,
   * and is what the form submits. Writing it leaves {@link defaultValue} alone. */
  public get value(): SliderValue {
    return this.#read(this.#written);
  }

  public set value(value: SliderValue) {
    this.#changed = true;
    this.#show(value);
  }

  /** What a form reset restores, and what shows until something changes the value. */
  public get defaultValue(): SliderValue {
    return this.#read(this.#default);
  }

  public set defaultValue(value: SliderValue) {
    this.#default = value;
    if (!this.#changed) this.#show(value);
  }

  /** `written` as the mode and the limits read it. One that does not fit the mode gives the default. */
  #read(written: SliderValue | undefined): SliderValue {
    const { max, min } = this.#bounds();
    const range = this.#config !== null && isRangeConfig(this.#config);
    for (const candidate of [written, this.#default]) {
      if (Array.isArray(candidate) !== range || candidate === undefined) continue;
      const [lower, upper] = (range ? candidate : [candidate, candidate]) as [number, number];
      if (!Number.isFinite(Number(lower)) || !Number.isFinite(Number(upper))) continue;
      const low = clamp(Number(lower), min, max);
      return range ? [low, clamp(Number(upper), low, max)] : low;
    }
    return range ? [min, max] : min;
  }

  /** The value in single mode, and the pair in range mode. */
  get #single(): number {
    const { value } = this;
    return typeof value === 'number' ? value : value[0];
  }

  get #pair(): readonly [number, number] {
    const { value } = this;
    return typeof value === 'number' ? [value, value] : value;
  }

  #show(value: SliderValue): void {
    this.#written = value;
    if (this.#config !== null) this.#renderView();
  }

  public set configuration(config: SliderConfiguration) {
    const previous = this.#config;
    const newMode = previous === null || isRangeConfig(previous) !== isRangeConfig(config);
    this.#config = config;
    this.#changed = !newMode && (this.#changed || !sameValue(config.value, previous.value));
    this.#written = config.value;
    // The value reset restores: what the slider was first configured with (per mode).
    if (this.#default === undefined || Array.isArray(this.#default) !== isRangeConfig(config)) {
      this.#default = config.value;
    }
    if (this.#isDisabled()) this.#endDrag();
    this.#renderView();
    const pending = this.takePendingState();
    if (pending !== null) this.restoreFormState(pending.state);
  }

  #isDisabled(): boolean {
    return this.#config?.disabled === true || this.isDisabled();
  }

  /** Drop any in-flight gesture. Disabling a slider mid-drag must stop its pointer handlers from
   * committing: they are gated on this state, and the disabled check otherwise only runs at gesture
   * start. Pointer capture is released by the browser on the pointer's own `pointerup`. */
  #endDrag(): void {
    this.#dragging = false;
    this.#rangeDraggingIndex = null;
    this.#rangePendingAt = null;
  }

  public get configuration(): SliderConfiguration | null {
    return this.#config;
  }

  /** Observed so a host `name` added, changed or removed later renames the submitted entries. */
  public static readonly observedAttributes: readonly string[] = ['name'];

  public attributeChangedCallback(): void {
    if (this.hostWroteName() && this.#config) this.#renderView();
  }

  public connectedCallback(): void {
    // Light-DOM custom elements are inline by default; a block host makes the track size to its
    // container (same imperative-style idiom as `combobox`/`input`, no shared stylesheet edit).
    setDefaultDisplay(this, 'block');
    this.#messages.connect();
    upgradeProperties(this, ['messages', 'configuration']);
    this.upgradeFormProperties();
    if (this.#config) this.#renderView();
  }

  public disconnectedCallback(): void {
    this.#messages.disconnect();
  }

  /**
   * Focus the first thumb. This host is a light-DOM custom element with no `tabindex`, so the
   * inherited `focus()` does nothing; a "focus the first invalid field" routine or a step change
   * can call it like it calls `focus()` on `sb-input`. The label's click goes to the same thumb.
   */
  public override focus(options?: FocusOptions): void {
    const thumb = this.#thumb();
    if (thumb === null) {
      super.focus(options);
      return;
    }
    thumb.focus(options);
  }

  #thumb(): HTMLElement | null {
    return this.querySelector<HTMLElement>('[data-slider-thumb]');
  }

  #thumbAt(index: 0 | 1): HTMLElement | null {
    return this.querySelectorAll<HTMLElement>('[data-slider-thumb]')[index] ?? null;
  }

  #track(): HTMLElement | null {
    return this.querySelector<HTMLElement>('[data-slider-track]');
  }

  #bounds(): { largeStep: number; max: number; min: number; step: number } {
    const config = this.#config;
    const min = config?.min ?? 0;
    const max = config?.max ?? 100;
    const step = config?.step ?? 1;
    const largeStep = config?.largeStep ?? step * 10;
    return { largeStep, max, min, step };
  }

  #commit(next: number): void {
    const config = this.#config;
    if (!config || isRangeConfig(config)) return;
    const { largeStep, max, min, step } = this.#bounds();
    const value = this.#single;
    const clamped = clamp(denoise(next, value, step, largeStep, min), min, max);
    if (clamped === value) return;
    this.#written = clamped;
    this.#changed = true;
    this.#renderView();
    reportInput(this, undefined, () => config.onChange?.(clamped));
  }

  #commitRange(index: 0 | 1, next: number): void {
    const config = this.#config;
    if (!config || !isRangeConfig(config)) return;
    const { largeStep, max, min, step } = this.#bounds();
    const [lower, upper] = this.#pair;
    const effectiveMin = index === 0 ? min : lower;
    const effectiveMax = index === 0 ? upper : max;
    const clamped = clamp(
      denoise(next, index === 0 ? lower : upper, step, largeStep, min),
      effectiveMin,
      effectiveMax
    );
    const nextPair: [number, number] = index === 0 ? [clamped, upper] : [lower, clamped];
    if (nextPair[0] === lower && nextPair[1] === upper) return;
    this.#written = nextPair;
    this.#changed = true;
    this.#renderView();
    reportInput(this, undefined, () => config.onChange?.([...nextPair]));
  }

  /** `'rtl'` when this slider is rendered in a right-to-left context. Read per interaction (never
   * cached, never a config flag) so a runtime direction flip takes effect on the next keystroke or
   * pointer event, as in `tabs.ts`. */
  #direction(): 'ltr' | 'rtl' {
    return resolveTextDirection(this);
  }

  /**
   * `clientX` is a physical viewport coordinate, so this is the one part of the slider's geometry
   * that CSS logical properties cannot mirror. `getBoundingClientRect()`, not `offsetWidth`,
   * because the returned box is the actually-rendered one (transforms, zoom, and
   * sub-pixel widths included), and it is the same coordinate space `clientX` lives in; `rect.right`
   * is `rect.left + rect.width` in that same space, so the RTL branch is the exact mirror of the LTR
   * one with no second measurement. There is no vertical-orientation path to consider: this
   * primitive renders a single, hardcoded `aria-orientation="horizontal"` slider.
   */
  #valueFromClientX(clientX: number): number {
    const { max, min, step } = this.#bounds();
    const rect = this.#track()?.getBoundingClientRect();
    const width = rect?.width ?? 0;
    // Distance from the inline-start edge: the left edge under LTR, the right edge under RTL.
    const fromInlineStart =
      this.#direction() === 'rtl' ? (rect?.right ?? 0) - clientX : clientX - (rect?.left ?? 0);
    const ratio = width === 0 ? 0 : clamp(fromInlineStart / width, 0, 1);
    const raw = min + ratio * (max - min);
    return quantize(raw, min, max, step);
  }

  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (this.#isDisabled() || hasCommandModifier(event)) return;
    const { largeStep, max, min, step } = this.#bounds();
    const delta = event.shiftKey ? largeStep : step;
    // The horizontal pair follows the visual axis, so it inverts under RTL. `ArrowUp`/
    // `ArrowDown` (block axis) and `Home`/`End` (first/last in reading order) never do.
    const inlineDelta = this.#direction() === 'rtl' ? -delta : delta;
    const value = this.#single;
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = value + inlineDelta;
        break;
      case 'ArrowLeft':
        next = value - inlineDelta;
        break;
      case 'ArrowUp':
        next = value + delta;
        break;
      case 'ArrowDown':
        next = value - delta;
        break;
      case 'PageUp':
        next = value + largeStep;
        break;
      case 'PageDown':
        next = value - largeStep;
        break;
      case 'Home':
        next = min;
        break;
      case 'End':
        next = max;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.#step(() => this.#commit(next));
  };

  #handleRangeKeydown(event: KeyboardEvent, index: 0 | 1): void {
    if (this.#isDisabled() || hasCommandModifier(event)) return;
    const { largeStep, max, min, step } = this.#bounds();
    const [lower, upper] = this.#pair;
    const value = index === 0 ? lower : upper;
    const effectiveMin = index === 0 ? min : lower;
    const effectiveMax = index === 0 ? upper : max;
    const delta = event.shiftKey ? largeStep : step;
    // Same inline-axis inversion as `#onKeydown` for both thumbs, so a range slider mirrors fully.
    const inlineDelta = this.#direction() === 'rtl' ? -delta : delta;
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = value + inlineDelta;
        break;
      case 'ArrowLeft':
        next = value - inlineDelta;
        break;
      case 'ArrowUp':
        next = value + delta;
        break;
      case 'ArrowDown':
        next = value - delta;
        break;
      case 'PageUp':
        next = value + largeStep;
        break;
      case 'PageDown':
        next = value - largeStep;
        break;
      case 'Home':
        next = effectiveMin;
        break;
      case 'End':
        next = effectiveMax;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.#step(() => this.#commitRange(index, next));
  }

  /** A key press is a whole gesture: the platform commits it at once. */
  #step(move: () => void): void {
    const before = this.value;
    move();
    if (!sameValue(before, this.value)) reportChange(this);
  }

  /** The end of a pointer gesture commits what its moves set. */
  #commitGesture(): void {
    const start = this.#gestureStart;
    this.#gestureStart = null;
    if (start !== null && !sameValue(start, this.value)) reportChange(this);
  }

  readonly #onRangeLowerKeydown = (event: KeyboardEvent): void =>
    this.#handleRangeKeydown(event, 0);

  readonly #onRangeUpperKeydown = (event: KeyboardEvent): void =>
    this.#handleRangeKeydown(event, 1);

  readonly #onPointerDown = (event: PointerEvent): void => {
    if (this.#isDisabled() || event.button !== 0) return;
    event.preventDefault();
    const track = event.currentTarget as HTMLElement;
    try {
      track.setPointerCapture(event.pointerId);
    } catch {
      // jsdom and some older browsers lack pointer capture; drag-continue then degrades to nothing
      // once the pointer leaves the track's box, but the click-to-position jump below (the
      // native-`<input type="range">` parity behaviour) still works either way.
    }
    this.#dragging = true;
    this.#gestureStart = this.value;
    this.#commit(this.#valueFromClientX(event.clientX));
    // Ensure `data-dragging` is visible even when the click landed exactly on the current value
    // (`#commit` is a no-op re-render in that case).
    this.#renderView();
    this.#thumb()?.focus({ preventScroll: true });
  };

  readonly #onPointerMove = (event: PointerEvent): void => {
    if (!this.#dragging) return;
    this.#commit(this.#valueFromClientX(event.clientX));
  };

  readonly #onPointerUp = (event: PointerEvent): void => {
    if (!this.#dragging) return;
    this.#dragging = false;
    const track = event.currentTarget as HTMLElement;
    try {
      track.releasePointerCapture(event.pointerId);
    } catch {
      // See `#onPointerDown`.
    }
    this.#renderView();
    this.#commitGesture();
  };

  readonly #onRangePointerDown = (event: PointerEvent): void => {
    if (this.#isDisabled() || event.button !== 0) return;
    event.preventDefault();
    const track = event.currentTarget as HTMLElement;
    this.#gestureStart = this.value;
    const raw = this.#valueFromClientX(event.clientX);
    const [lower, upper] = this.#pair;
    // Nearest thumb by value-space distance, per the APG multi-thumb example; ties favor the lower
    // thumb (a tie only happens at the pair's midpoint). A coincident pair ties at every position, so
    // there the value-space direction of the pointer from the pair decides (physical left/right
    // would break RTL); a gesture starting exactly on the pair waits for its first move.
    const collapsed = lower === upper;
    const pending = collapsed && raw === lower;
    const index: 0 | 1 = collapsed
      ? raw < lower
        ? 0
        : 1
      : Math.abs(raw - lower) <= Math.abs(raw - upper)
        ? 0
        : 1;
    try {
      track.setPointerCapture(event.pointerId);
    } catch {
      // See `#onPointerDown`.
    }
    if (pending) {
      this.#rangePendingAt = raw;
      this.#thumbAt(1)?.focus({ preventScroll: true });
      return;
    }
    this.#rangeDraggingIndex = index;
    this.#commitRange(index, raw);
    // Ensure `data-dragging` is visible even when the click landed exactly on the current value
    // (`#commitRange` is a no-op re-render in that case); see `#onPointerDown`.
    this.#renderView();
    this.#thumbAt(index)?.focus({ preventScroll: true });
  };

  readonly #onRangePointerMove = (event: PointerEvent): void => {
    // A hover move with no gesture must not force a layout read.
    if (this.#rangeDraggingIndex === null && this.#rangePendingAt === null) return;
    const raw = this.#valueFromClientX(event.clientX);
    const pendingAt = this.#rangePendingAt;
    if (pendingAt !== null) {
      if (raw === pendingAt) return;
      const index: 0 | 1 = raw < pendingAt ? 0 : 1;
      this.#rangePendingAt = null;
      this.#rangeDraggingIndex = index;
      this.#commitRange(index, raw);
      this.#renderView();
      this.#thumbAt(index)?.focus({ preventScroll: true });
      return;
    }
    if (this.#rangeDraggingIndex === null) return;
    this.#commitRange(this.#rangeDraggingIndex, raw);
  };

  readonly #onRangePointerUp = (event: PointerEvent): void => {
    if (this.#rangeDraggingIndex === null && this.#rangePendingAt === null) return;
    this.#rangeDraggingIndex = null;
    this.#rangePendingAt = null;
    const track = event.currentTarget as HTMLElement;
    try {
      track.releasePointerCapture(event.pointerId);
    } catch {
      // See `#onPointerDown`.
    }
    this.#renderView();
    this.#commitGesture();
  };

  // No `for` attribute. The thumb is a `div[role="slider"]`, which is not a labelable form control,
  // so `<label for>` pointing at it would be invalid HTML (`valid-for`) and inert: browsers apply
  // `for` only to labelable elements. The accessible name comes from `aria-labelledby` on the thumb,
  // pointing back at this label's `id`. Without a `for` the label cannot forward a click, so the
  // click handler focuses the first thumb, the same target as `focus()`.
  #labelTemplate(
    config: SliderSharedConfiguration,
    labelId: string | undefined // parse-once-exempt: DOM element id for aria wiring, not a branded domain entity id
  ): TemplateResult {
    if (!config.label) return html`${nothing}`;
    return html`<label
      class=${cx(
        config.hideLabel ? visuallyHiddenClass() : 'mb-2 block text-sm font-semibold text-app-fg'
      )}
      id=${ifDefined(labelId)}
      @click=${(): void => this.focus()}
    >
      ${config.label}
    </label>`;
  }

  #marksTemplate(config: SliderSharedConfiguration, min: number, max: number): TemplateResult {
    const marks = config.marks;
    if (!marks || marks.length === 0) return html`${nothing}`;
    return html`
      <div aria-hidden="true" class="pointer-events-none absolute inset-0" data-slider-marks>
        ${marks.map((mark) => {
          const percent = percentOf(mark.value, min, max);
          return html`
            <div
              class=${markBase}
              data-slider-mark
              data-value=${mark.value}
              ${styleProperties({ 'inset-inline-start': `${percent}%` })}
            >
              ${
                mark.label
                  ? html`<span class=${markLabelBase} data-slider-mark-label>${mark.label}</span>`
                  : nothing
              }
            </div>
          `;
        })}
      </div>
    `;
  }

  #singleTemplate(config: SingleSliderConfiguration): TemplateResult {
    const { max, min } = this.#bounds();
    const disabled = this.#isDisabled();
    const value = this.#single;
    const percent = percentOf(value, min, max);
    const thumbId = config.id ?? `${this.#baseId}-thumb`;
    // A `<label for>` pointing at a non-native `role="slider"` element does not contribute to
    // accessible-name computation (HTML's `label.control` association is defined only for
    // "labelable" elements, and a `div` is not one; axe-core's `aria-label`/`aria-labelledby` rule
    // confirms it). So the self-owned label gets an id and is wired via `aria-labelledby`, its only
    // channel (see `#labelTemplate`).
    const labelId = config.label ? `${thumbId}-label` : undefined;
    const ariaLabelledby = config.ariaLabelledby ?? labelId;

    return html`
      ${this.#labelTemplate(config, labelId)}
      <div
        class=${cn(trackBase, config.class)}
        data-slider-track
        ?data-disabled=${disabled}
        @pointercancel=${this.#onPointerUp}
        @pointerdown=${this.#onPointerDown}
        @pointermove=${this.#onPointerMove}
        @pointerup=${this.#onPointerUp}
      >
        <div class=${rangeBase} ${styleProperties({ width: `${percent}%` })}></div>
        <div
          aria-disabled=${ifDefined(disabled ? 'true' : undefined)}
          aria-label=${config.ariaLabel ?? nothing}
          aria-labelledby=${ariaLabelledby ?? nothing}
          aria-orientation="horizontal"
          aria-valuemax=${max}
          aria-valuemin=${min}
          aria-valuenow=${value}
          aria-valuetext=${
            (typeof config.valueText === 'function' ? config.valueText(value) : config.valueText) ??
            nothing
          }
          class=${thumbBase}
          data-slider-thumb
          data-testid=${config.testId ?? nothing}
          ?data-disabled=${disabled}
          ?data-dragging=${this.#dragging}
          id=${thumbId}
          data-name=${ifDefined(this.#submitName || undefined)}
          role="slider"
          ${styleProperties({ 'inset-inline-start': `${percent}%` })}
          tabindex=${disabled ? '-1' : '0'}
          @keydown=${this.#onKeydown}
        ></div>
        ${this.#marksTemplate(config, min, max)}
      </div>
    `;
  }

  #rangeTemplate(config: RangeSliderConfiguration): TemplateResult {
    const { max, min } = this.#bounds();
    const disabled = this.#isDisabled();
    const [lower, upper] = this.#pair;
    const thumbId = config.id ?? `${this.#baseId}-thumb`;
    const lowerId = `${thumbId}-lower`;
    const upperId = `${thumbId}-upper`;
    const labelId = config.label ? `${thumbId}-label` : undefined;
    const ariaLabelledby = config.ariaLabelledby ?? labelId;
    const lowerPercent = percentOf(lower, min, max);
    const upperPercent = percentOf(upper, min, max);
    const lowerTestId = config.testId ? `${config.testId}-lower` : undefined;
    const upperTestId = config.testId ? `${config.testId}-upper` : undefined;
    const lowerName = rangeThumbName(
      config.ariaLabel,
      ariaLabelledby,
      lowerId,
      config.lowerLabel ?? this.#messages.text.lower
    );
    const upperName = rangeThumbName(
      config.ariaLabel,
      ariaLabelledby,
      upperId,
      config.upperLabel ?? this.#messages.text.upper
    );

    return html`
      ${this.#labelTemplate(config, labelId)}
      <div
        class=${cn(trackBase, config.class)}
        data-slider-track
        ?data-disabled=${disabled}
        @pointercancel=${this.#onRangePointerUp}
        @pointerdown=${this.#onRangePointerDown}
        @pointermove=${this.#onRangePointerMove}
        @pointerup=${this.#onRangePointerUp}
      >
        <div
          class=${rangeBase}
          ${styleProperties({
            'inset-inline-start': `${lowerPercent}%`,
            width: `${upperPercent - lowerPercent}%`,
          })}
        ></div>
        <div
          aria-disabled=${ifDefined(disabled ? 'true' : undefined)}
          aria-label=${lowerName.ariaLabel}
          aria-labelledby=${lowerName.ariaLabelledby ?? nothing}
          aria-orientation="horizontal"
          aria-valuemax=${upper}
          aria-valuemin=${min}
          aria-valuenow=${lower}
          aria-valuetext=${config.valueText?.(lower, 0) ?? nothing}
          class=${thumbBase}
          data-slider-thumb
          data-testid=${lowerTestId ?? nothing}
          data-thumb-index="0"
          ?data-disabled=${disabled}
          ?data-dragging=${this.#rangeDraggingIndex === 0}
          id=${lowerId}
          data-name=${ifDefined(this.#submitName || undefined)}
          role="slider"
          ${styleProperties({ 'inset-inline-start': `${lowerPercent}%` })}
          tabindex=${disabled ? '-1' : '0'}
          @keydown=${this.#onRangeLowerKeydown}
        ></div>
        <div
          aria-disabled=${ifDefined(disabled ? 'true' : undefined)}
          aria-label=${upperName.ariaLabel}
          aria-labelledby=${upperName.ariaLabelledby ?? nothing}
          aria-orientation="horizontal"
          aria-valuemax=${max}
          aria-valuemin=${lower}
          aria-valuenow=${upper}
          aria-valuetext=${config.valueText?.(upper, 1) ?? nothing}
          class=${thumbBase}
          data-slider-thumb
          data-testid=${upperTestId ?? nothing}
          data-thumb-index="1"
          ?data-disabled=${disabled}
          ?data-dragging=${this.#rangeDraggingIndex === 1}
          id=${upperId}
          data-name=${ifDefined(this.#submitName || undefined)}
          role="slider"
          ${styleProperties({ 'inset-inline-start': `${upperPercent}%` })}
          tabindex=${disabled ? '-1' : '0'}
          @keydown=${this.#onRangeUpperKeydown}
        ></div>
        ${this.#marksTemplate(config, min, max)}
      </div>
    `;
  }

  #template(): TemplateResult {
    const config = this.#config;
    if (!config) return html`${nothing}`;
    return isRangeConfig(config) ? this.#rangeTemplate(config) : this.#singleTemplate(config);
  }

  #renderView(): void {
    this.#submitName = this.submitName();
    render(this.#template(), this);
    this.syncForm();
  }

  protected override configuredControl(): ConfiguredControl {
    return this.#config ?? {};
  }

  protected override get formReady(): boolean {
    return this.#config !== null;
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.#thumb();
  }

  /**
   * The slider's current value: a single thumb is the `name` entry (its number as a string); a range
   * is the two entries `{name}-lower` / `{name}-upper`. An unnamed slider contributes nothing. The
   * restorable state is kept even while nothing is submitted (disabled or unnamed).
   */
  protected override formSubmission(): FormSubmission {
    if (this.#config === null) return { state: null, value: null };
    const { value } = this;
    const name = this.#submitName;
    const submits = name !== '' && !this.#isDisabled();
    if (typeof value === 'number') {
      const state = String(value);
      return { state, value: submits ? state : null };
    }
    const state = JSON.stringify(value);
    if (!submits) return { state, value: null };
    const entries = new FormData();
    entries.set(`${name}-lower`, String(value[0]));
    entries.set(`${name}-upper`, String(value[1]));
    return { state, value: entries };
  }

  /** Replace the value outside a user gesture (reset, restore). A value of the other mode is
   * ignored. */
  #replaceValue(next: SliderValue): void {
    const config = this.#config;
    if (!config || Array.isArray(next) !== isRangeConfig(config)) return;
    this.#gestureStart = null;
    this.#endDrag();
    this.#show(next);
  }

  /** A state is a finite number, or for a range a JSON `[lower, upper]` pair with `lower <= upper`.
   * Anything else is ignored. */
  protected override restoreFormState(state: string | null): void {
    const config = this.#config;
    if (!config || state === null || state.trim() === '') return;
    let next: unknown;
    try {
      next = isRangeConfig(config) ? JSON.parse(state) : Number(state);
    } catch {
      return;
    }
    const pair: unknown[] = isRangeConfig(config)
      ? Array.isArray(next)
        ? next
        : []
      : [next, next];
    if (pair.length !== 2 || !pair.every(Number.isFinite)) return;
    if ((pair[0] as number) > (pair[1] as number)) return;
    this.#changed = true;
    this.#replaceValue(next as SliderValue);
  }

  /** Form reset restores the default. */
  protected override resetFormValue(): void {
    this.#changed = false;
    this.#replaceValue(this.defaultValue);
  }

  /** Form-level disabling (`<fieldset disabled>`): the same effect as `configuration.disabled`. */
  protected override formDisabledChanged(): void {
    if (this.#isDisabled()) this.#endDrag();
    this.#renderView();
  }
}

/** StateBloom's default tag for the slider (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineSlider} to register under another. */
export const SLIDER_DEFAULT_TAG = 'sb-slider';

/**
 * Register {@link SliderElement} under `tag` (default {@link SLIDER_DEFAULT_TAG}). Registration is
 * caller-invoked rather than a module-load side effect, so the module stays tree-shakeable; mirrors
 * @statebloom/view's `defineTooltip()`/`defineMenu()`. Guarded and idempotent via `defineElement`.
 */
export function defineSlider(tag: `${string}-${string}` = resolveTag('slider')): void {
  defineElement(tag, SliderElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-slider': SliderElement;
  }
}
