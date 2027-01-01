// Slider primitive: one thumb that holds a number, or two that hold a range, `<sb-slider>`. It styles an
// `<input type="range">` the author wrote, or renders its own track and thumbs and submits through
// `ElementInternals` (ADR-0041 §4). A native range input has one thumb, so `mode="range"` is always
// rendered. Design reasoning: packages/ui/DESIGN.md, "slider.ts". Form participation:
// packages/ui/README.md, "`date-picker` and `slider`: native form participation".
//
// Pattern: WAI-ARIA APG "Slider" (https://www.w3.org/WAI/ARIA/apg/patterns/slider/) and its
// multi-thumb example. Each thumb is a focusable `role="slider"` with `aria-valuemin`/
// `aria-valuemax`/`aria-valuenow`; in range mode a thumb's bounds are the other thumb's value, so
// thumbs never cross.
//
// Keyboard (stated for LTR). The same interaction shape as the MIT-licensed Base UI Slider
// (https://base-ui.com/react/components/slider) and the Zag.js / Ark UI slider state machines, with
// no source taken from them:
//   ArrowRight / ArrowUp      increment by `step` (ArrowRight inverts under RTL)
//   ArrowLeft / ArrowDown     decrement by `step` (ArrowLeft inverts under RTL)
//   Shift+Arrow, Page Up      increment by `largeStep` (default `step * 10`)
//   Shift+Arrow, Page Down    decrement by `largeStep`
//   Home / End                the thumb's own min / max
// Every move ends on a step counted from `min`, so the last one can lie below `max`, as in a native
// range input. Only code can write a value between two steps; the next key leaves it for a step.
//
// RTL note. Direction comes from `resolveTextDirection(this)` per interaction; there is no `dir`.
//   1. Positions use `inset-inline-start: N%`, so the markup is identical in both directions.
//   2. Pointer math measures from `rect.right` under RTL.
//   3. Only the horizontal arrow pair inverts.
//   4. Centring pairs `-translate-x-1/2` with an RTL `translate-x-1/2`, keyed on `dir` ancestors
//      (design-system-authoring.md §5j rule 7), never `:dir()` or Tailwind's `rtl:`.
//
// Rules:
//   - Pressing the track jumps to that value and captures the pointer; in range mode the nearest
//     thumb moves.
//   - `data-*` state: `data-dragging` and `data-disabled` only;
//     `data-thumb-index` tells the thumbs of a range apart.
//   - `marks`: decorative, `aria-hidden="true"` and `pointer-events-none`.
//   - No `AnchorController`: this is an inline control, not an overlay.
import {
  type ControlAdditions,
  declaredElement,
  declareElement,
  elementFactory,
  type FactoryOptions,
} from '@statebloom/view/element';
import { formControl, type FormSubmission } from '@statebloom/view/forms';
import { messageSource, type MessageSource } from '@statebloom/view/messages';
import {
  defineElement,
  html,
  ifDefined,
  nothing,
  resolveTextDirection,
  styleProperties,
  tag as resolveTag,
  type TemplateResult,
  visuallyHiddenClass,
} from '@statebloom/view';
import { composeDescribedBy } from './aria.js';
import { cn } from './cn.js';
import { separateLabelClass } from './field-label.js';
import { defaultLargeStep, denoise, stepFrom, stepsAround } from './number-steps.js';
import type { SliderMessages } from './messages.js';
import { hasCommandModifier } from './modifier-keys.js';
import { startsPress } from './press-start.js';
import { TARGET_SIZE_FIXED_BLOCK_CLASS, TARGET_SIZE_MIN_BLOCK_CLASS } from './target-size.js';

/** A single tick mark rendered along the track at `value` (as a percentage of `min..max`), with an
 * optional visual `label` beneath it. Purely decorative; see the file header's `marks` note. */
export interface SliderMark {
  readonly label?: string;
  readonly value: number;
}

const sliderText: MessageSource<SliderMessages> = /* @__PURE__ */ messageSource({
  slider: { lower: 'Minimum', upper: 'Maximum' },
});

/** What `<sb-slider>` and `slider()` take. */
export const sliderDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:block',
  props: {
    /** The visible label of the slider, and its name. */
    label: { type: 'string' },
    /** Hides `label` visually and keeps it as the accessible name. */
    hideLabel: false,
    /** Ids of the elements that name the slider, in place of `label`. */
    labelledby: { type: 'string' },
    /** Ids of elements that describe the slider. */
    describedby: { type: 'string' },
    /** The name the form submits the value under. A range submits `{name}-lower` and `{name}-upper`. */
    name: { default: '', reflect: true },
    /** The value: a number, or `[lower, upper]` for a range. What is read lies between `min` and `max`.
     * The attribute, or `value-lower` and `value-upper` for a range, sets `defaultValue`, which a form
     * reset restores. The default is `min`, or the whole range. */
    value: {
      default: 0,
      defaultProperty: 'defaultValue',
      pairAttributes: ['value-lower', 'value-upper'],
    },
    /** A slider always has a value, so this never makes a form invalid. */
    required: { default: false, reflect: true },
    disabled: { default: false, reflect: true },
    /** One thumb, or two that hold a lower and an upper value. */
    mode: { type: ['range', 'single'], default: 'single' },
    min: 0,
    max: 100,
    /** How far an arrow key moves a thumb. The user can only choose values on the steps counted from `min`,
     * so choose a `max` that is on one. */
    step: 1,
    /** How far Page Up, Page Down and Shift with an arrow key move a thumb. Default: ten steps. */
    largeStep: { type: 'number' },
    /** The name of the lower thumb of a range, which screen readers say after the name of the slider:
     * "Price Minimum". Default: the `lower` message. */
    lowerLabel: { type: 'string' },
    /** The name of the upper thumb; see `lowerLabel`. */
    upperLabel: { type: 'string' },
  },
  properties: {
    /** Tick marks along the track, for the eye only. */
    marks: undefined as readonly SliderMark[] | undefined,
    /** What a screen reader says in place of the number: a text, or a function of the value and, for a
     * range, of the thumb (`0` lower, `1` upper). A range takes the function only, because one text
     * would be said for both thumbs. */
    valueText: undefined as string | ((value: number, index: 0 | 1) => string) | undefined,
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  messages: sliderText,
  rootClass: true,
  control: {
    authored: 'input[type="range"]',
    labelClick: 'focus',
    markup: '<label>… <input type="range"></label>',
    native: ['name', 'value', 'required', 'disabled', 'min', 'max', 'step'],
    rendered: '[data-slider-thumb]',
  },
});

/** What a slider holds: a number, or the lower and upper value of a range. */
export type SliderValue = number | readonly [lower: number, upper: number];

const sameValue = (a: SliderValue, b: SliderValue): boolean => String(a) === String(b);

const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

/** The step nearest to `raw` that lies from `low` to `high`, on the grid anchored at `base` (the one
 * keyboard stepping walks), without binary noise (0.1 steps give `0.3`, not `0.30000000000000004`).
 * It is above `high` when there is no step between the two. */
const quantize = (raw: number, low: number, high: number, base: number, step: number): number => {
  if (!(step > 0)) return clamp(raw, low, high);
  const nearest = denoise(base + Math.round((raw - base) / step) * step, base, step);
  return clamp(nearest, stepsAround(low, base, step)[1], stepsAround(high, base, step)[0]);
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
// `before:`: a transparent band as high as the smallest target (24px, or 44px with a coarse pointer),
// centred on the track and still part of it for pointer events. The label's margin keeps the
// band off it. The track's own is for a slider without a label and for what follows: the band may
// lie 8px over that, as it does at 24px, and no more.
// Forced colors replace backgrounds, so the track and range take SystemColors as `progress()` does:
// an outline for the track's extent (a border would eat into the 8px track), `Highlight` for the range.
const trackBase =
  "sb:relative sb:my-[calc((var(--sb-target-min,24px)-24px)/2)] sb:flex sb:h-2 sb:w-full sb:cursor-pointer sb:touch-pan-y sb:items-center sb:rounded-full sb:bg-[color:var(--sb-surface-muted)] sb:before:absolute sb:before:inset-x-0 sb:before:inset-y-[calc((100%-var(--sb-target-min,24px))/2)] sb:before:content-[''] sb:data-[disabled]:cursor-not-allowed sb:data-[disabled]:opacity-50 sb:forced-colors:bg-[Canvas] sb:forced-colors:outline sb:forced-colors:outline-1 sb:forced-colors:[outline-color:CanvasText]";
const rangeBase =
  'sb:absolute sb:h-full sb:rounded-full sb:bg-[color:var(--sb-accent-strong)] sb:forced-colors:bg-[Highlight]';
// `forced-colors:data-[dragging]:…`: `data-dragging`'s other visual signal is `cursor-grabbing`, a
// real channel (cursor shape is never color-adjusted), but a mid-drag pointer is often occluded by
// the pointer itself, and it conveys nothing to a user who checks the thumb after releasing focus, or
// via a screenshot. `outline` + an explicit `Highlight` (a SystemColor keyword; the UA is required to
// leave an author-specified SystemColor alone, unlike `--sb-focus-ring`'s themed value) gives a second,
// glanceable signal that survives forced colors without depending on the shadow-based
// `focus-visible:ring-*` above, which forced colors suppresses entirely (`box-shadow` is one of the
// color-adjusted properties). Focus is covered by `focus:outline-hidden`, whose transparent outline
// forced colors paints, plus the ring; this is the drag-specific (non-focus) case.
// `-translate-x-1/2` plus the RTL `translate-x-1/2` centres the box on its `inset-inline-start`, in
// both directions. `translate` has no logical counterpart in CSS, so the sign flip is explicit.
// The RTL variant adds attribute selectors to the class, so it outranks the unvarianted base outright
// instead of relying on stylesheet order. Nothing else sets `translate-x` on these three boxes,
// unlike `switch.ts`'s thumb, which does not use this idiom because its
// `group-data-[state=checked]:translate-x-*` would be a rival.
const thumbBase = `sb:absolute sb:h-6 sb:min-w-[24px] sb:w-6 ${TARGET_SIZE_FIXED_BLOCK_CLASS} sb:-translate-x-1/2 sb:[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:translate-x-1/2 sb:cursor-grab sb:rounded-full sb:border sb:border-border-control sb:data-[dragging]:border-[color:var(--sb-accent-strong)] sb:bg-surface sb:shadow sb:focus:outline-hidden sb:focus-visible:ring-focus sb:focus-visible:ring-focus-ring sb:data-[dragging]:cursor-grabbing sb:forced-colors:data-[dragging]:outline sb:forced-colors:data-[dragging]:outline-2 sb:forced-colors:data-[dragging]:[outline-color:Highlight]`;
// `-translate-y-1/2` stays physical and unpaired: the BLOCK axis is not mirrored by `direction`.
const markBase =
  'sb:absolute sb:top-1/2 sb:h-1.5 sb:w-1.5 sb:-translate-x-1/2 sb:[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:translate-x-1/2 sb:-translate-y-1/2 sb:rounded-full sb:border sb:border-border-control sb:bg-surface';
const markLabelBase =
  'sb:absolute sb:top-4 sb:start-1/2 sb:-translate-x-1/2 sb:[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:translate-x-1/2 sb:whitespace-nowrap sb:text-xs sb:text-text-muted';

// A range input the author wrote keeps the browser's own track and thumb, in the accent color: CSS has no
// selector for the filled part of the track in Chromium and WebKit. Its focus indicator is an outline:
// WebKit draws no `box-shadow`, so no ring, on a control with its native appearance.
const authoredSliderClass = `sb:m-0 sb:block sb:h-6 ${TARGET_SIZE_MIN_BLOCK_CLASS} sb:w-full sb:cursor-pointer sb:rounded-full sb:accent-[var(--sb-accent-strong)] sb:focus-visible:outline-focus sb:focus-visible:outline-focus-ring sb:focus-visible:outline-offset-2 sb:disabled:cursor-not-allowed sb:disabled:opacity-50`;

/** One thumb, as the template needs it. */
interface Thumb {
  readonly ariaLabel: string | undefined;
  readonly ariaLabelledby: string | undefined;
  readonly id: string; // parse-once-exempt: the id of a DOM element
  readonly testId: string | undefined; // parse-once-exempt: the text of a DOM attribute
}

let sliderSeq = 0;

/**
 * `<sb-slider>`: a slider for a form, in one of two forms.
 *
 * ```html
 * <sb-slider><label>Volume <input type="range" name="volume" value="40"></label></sb-slider>
 * <sb-slider label="Volume" name="volume" value="40"></sb-slider>
 * <sb-slider label="Price" name="price" mode="range" value-lower="20" value-upper="80"></sb-slider>
 * ```
 *
 * In the first the author writes a native range input, which owns its value, its events and its form
 * value; the element styles it and adds `aria-valuetext` from `valueText`. In the others the element
 * renders the track and the thumbs, submits the value under `name`, and fires `input` while a thumb
 * moves and `change` when it is let go or a key moved it. `value` reads and writes the value in each.
 */
export class SliderElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(sliderDeclaration))
{
  readonly #baseId = `sb-slider-${(sliderSeq += 1)}-thumb`;
  /** The `pointerId` of the gesture in flight. Another pointer is ignored until it ends. */
  #pointer: number | null = null;
  /** The thumb a pointer drags. */
  #dragging: 0 | 1 | null = null;
  /** The value when the pointer gesture began. */
  #gestureStart: SliderValue | null = null;
  /** Value of a collapsed pair that a gesture began exactly on; the thumb to drag is chosen by
   * the first movement's value-space direction. `null` when no such gesture is in flight. */
  #pendingAt: number | null = null;

  public constructor() {
    super();
    // An authored control fires its own events; `aria-valuetext` follows them.
    this.addEventListener('input', () => {
      if (this.control !== null && this.valueText !== undefined) this.requestUpdate();
    });
  }

  /** `'range'`, as on the native control. */
  public get type(): 'range' {
    return 'range';
  }

  /** The range input an author wrote owns its value, validity and submission. */
  protected override get authoredControl(): HTMLInputElement | null {
    return this.control as HTMLInputElement | null;
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.focusTarget;
  }

  public override disconnectedCallback(): void {
    // A move or removal releases the pointer capture, and the track hears nothing of it.
    this.#endDrag();
    super.disconnectedCallback();
  }

  protected override formDisabledChanged(): void {
    if (this.isDisabled()) this.#endDrag();
    if (this.isActive) this.syncForm();
    this.requestUpdate();
  }

  protected override resetFormValue(): void {
    this.#endDrag();
    this.resetValues();
    this.requestUpdate();
  }

  /** A state is a finite number, or for a range a JSON `[lower, upper]` pair with `lower <= upper`.
   * Anything else is ignored. The mode may come later, from a script, and says then whether it fits. */
  protected override restoreFormState(state: string | null): void {
    if (state === null || state.trim() === '') return;
    let next: unknown;
    try {
      next = JSON.parse(state);
    } catch {
      return;
    }
    const pair: unknown[] = Array.isArray(next) ? next : [next, next];
    if (pair.length !== 2 || !pair.every(Number.isFinite)) return;
    if ((pair[0] as number) > (pair[1] as number)) return;
    this.#endDrag();
    this.value = next as SliderValue;
  }

  protected override formSubmission(): FormSubmission {
    if (this.control !== null) return { state: null, value: null };
    const { name, value } = this;
    const state = JSON.stringify(value);
    if (typeof value === 'number') return { state, value: state };
    // These entries name themselves, so the browser does not leave them out for want of a name.
    if (name === '') return { state, value: null };
    const entries = new FormData();
    entries.set(`${name}-lower`, String(value[0]));
    entries.set(`${name}-upper`, String(value[1]));
    return { state, value: entries };
  }

  /** The value as the mode and the limits read it. One that does not fit the mode gives the default. */
  protected override constrainOption(name: string, value: unknown): unknown {
    if (name !== 'value' && name !== 'defaultValue') return value;
    const { max, min } = this;
    const range = this.#isRange;
    if (Array.isArray(value) === range && value !== undefined) {
      const [lower, upper] = ((range ? value : [value, value]) as unknown[]).map(Number);
      if (Number.isFinite(lower) && Number.isFinite(upper)) {
        const low = clamp(lower!, min, max);
        return range ? [low, clamp(upper!, low, max)] : low;
      }
    }
    if (name === 'value') return this.defaultValue;
    return range ? [min, Math.max(min, max)] : min;
  }

  protected override optionChanged(): void {
    if (this.isActive) this.syncForm();
  }

  protected override updated(): void {
    this.syncForm();
  }

  protected override decorateTag(): { readonly class?: string } {
    return this.authoredControl === null ? {} : { class: separateLabelClass };
  }

  protected override decorate(): ControlAdditions {
    const [value] = this.#values;
    return {
      attributes: { 'aria-valuetext': this.#textOf(value!, 0) },
      class: cn(authoredSliderClass, this.rootClass),
      describedBy: [this.describedby],
      labelClass: 'sb:block sb:text-sm sb:font-semibold sb:text-app-fg',
    };
  }

  get #isRange(): boolean {
    return this.mode === 'range' && this.control === null;
  }

  /** The value of each thumb. */
  get #values(): readonly number[] {
    const { value } = this;
    return typeof value === 'number' ? [value] : value;
  }

  /** Where the thumb `index` can go: up to the other thumb of a range. */
  #limits(index: number): readonly [min: number, max: number] {
    const values = this.#values;
    return [values[index - 1] ?? this.min, values[index + 1] ?? this.max];
  }

  get #largeStep(): number {
    return this.largeStep ?? defaultLargeStep(this.step);
  }

  #thumbs(): HTMLElement[] {
    return [...this.querySelectorAll<HTMLElement>('[data-slider-thumb]')];
  }

  /** Drop any gesture in flight. Disabling a slider mid-drag must stop its pointer handlers from
   * moving it: the disabled check otherwise only runs at the start of a gesture. Pointer capture is
   * released by the browser on the pointer's own `pointerup`. */
  #endDrag(): void {
    this.#pointer = null;
    this.#dragging = null;
    this.#pendingAt = null;
    this.#gestureStart = null;
  }

  /** Move a thumb to the step nearest to `to` and report `input`, unless it stays where it is. */
  #move(index: 0 | 1, to: number): void {
    const values = this.#values;
    const from = values[index]!;
    if (to === from) return;
    const [low, high] = this.#limits(index);
    const next = quantize(to, low, high, this.min, this.step);
    if (next === from || next > high) return;
    if (values.length === 1) this.value = next;
    else this.value = index === 0 ? [next, values[1]!] : [values[0]!, next];
    this.emit('input');
  }

  /** `'rtl'` when this slider is rendered in a right-to-left context. Read per interaction (never
   * cached, never an option) so a runtime direction flip takes effect on the next keystroke or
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
    const { max, min, step } = this;
    const rect = this.querySelector('[data-slider-track]')?.getBoundingClientRect();
    const width = rect?.width ?? 0;
    // Distance from the inline-start edge: the left edge under LTR, the right edge under RTL.
    const fromInlineStart =
      this.#direction() === 'rtl' ? (rect?.right ?? 0) - clientX : clientX - (rect?.left ?? 0);
    const ratio = width === 0 ? 0 : clamp(fromInlineStart / width, 0, 1);
    const raw = min + ratio * (max - min);
    return quantize(raw, min, max, min, step);
  }

  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (this.isDisabled() || hasCommandModifier(event)) return;
    const index = this.#thumbs().indexOf(event.currentTarget as HTMLElement) as 0 | 1;
    const value = this.#values[index]!;
    const [min, max] = this.#limits(index);
    const largeStep = this.#largeStep;
    const delta = event.shiftKey ? largeStep : this.step;
    const step = this.step > 0 ? this.step : undefined;
    const moved = (by: number): number =>
      stepFrom(value, by, { max: this.max, min: this.min, step }) ?? value;
    // The horizontal pair follows the visual axis, so it inverts under RTL. `ArrowUp`/
    // `ArrowDown` (block axis) and `Home`/`End` (first/last in reading order) never do.
    const inlineDelta = this.#direction() === 'rtl' ? -delta : delta;
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = moved(inlineDelta);
        break;
      case 'ArrowLeft':
        next = moved(-inlineDelta);
        break;
      case 'ArrowUp':
        next = moved(delta);
        break;
      case 'ArrowDown':
        next = moved(-delta);
        break;
      case 'PageUp':
        next = moved(largeStep);
        break;
      case 'PageDown':
        next = moved(-largeStep);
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
    // A key press is a whole gesture: the platform commits it at once.
    const before = this.value;
    this.#move(index, next);
    if (!sameValue(before, this.value)) this.emit('change');
  };

  /** Drag the thumb `index` from here on, starting with a jump to `to`. */
  #drag(index: 0 | 1, to: number): void {
    this.#dragging = index;
    this.#move(index, to);
    // `data-dragging` shows even when the press landed exactly on the value.
    this.requestUpdate();
    this.#thumbs()[index]?.focus({ preventScroll: true });
  }

  readonly #onPointerDown = (event: PointerEvent): void => {
    if (this.isDisabled() || event.button !== 0) return;
    event.preventDefault();
    if (this.#pointer !== null && this.#pointer !== event.pointerId) return;
    this.#pointer = event.pointerId;
    try {
      const track = event.currentTarget as HTMLElement;
      track.setPointerCapture(event.pointerId);
      // Only for the gesture, so that a slider at rest has no listener for it.
      track.addEventListener('lostpointercapture', this.#onPointerUp, { once: true });
    } catch {
      // jsdom and some older browsers lack pointer capture; drag-continue then degrades to nothing
      // once the pointer leaves the track's box, but the click-to-position jump below (the
      // native-`<input type="range">` parity behaviour) still works either way.
    }
    this.#gestureStart = this.value;
    const raw = this.#valueFromClientX(event.clientX);
    const [lower, upper = lower] = this.#values as [number, number?];
    if (!this.#isRange) {
      this.#drag(0, raw);
      return;
    }
    // Nearest thumb by value-space distance, per the APG multi-thumb example; ties favor the lower
    // thumb (a tie only happens at the pair's midpoint). A coincident pair ties at every position, so
    // there the value-space direction of the pointer from the pair decides (physical left/right
    // would break RTL); a gesture starting exactly on the pair waits for its first move.
    if (lower === upper && raw === lower) {
      this.#pendingAt = raw;
      this.#thumbs()[1]?.focus({ preventScroll: true });
    } else if (lower === upper) {
      this.#drag(raw < lower ? 0 : 1, raw);
    } else {
      this.#drag(Math.abs(raw - lower) <= Math.abs(raw - upper) ? 0 : 1, raw);
    }
  };

  /** Only for a press that began with a `pointermove` ({@link startsPress}): a prevented `pointerdown` has
   * no `mousedown`. */
  readonly #onMouseDown = (event: MouseEvent): void => {
    if (this.#pointer !== null) event.preventDefault();
  };

  readonly #onPointerMove = (event: PointerEvent): void => {
    if (this.#pointer === null && startsPress(event)) {
      this.#onPointerDown(event);
      return;
    }
    // A hover move with no gesture must not force a layout read.
    if (event.pointerId !== this.#pointer) return;
    const raw = this.#valueFromClientX(event.clientX);
    if (this.#dragging !== null) {
      this.#move(this.#dragging, raw);
    } else if (raw !== this.#pendingAt) {
      const index = raw < this.#pendingAt! ? 0 : 1;
      this.#pendingAt = null;
      this.#drag(index, raw);
    }
  };

  /** The end of a pointer gesture commits what its moves set. Losing the capture is one too: the track may not
   * hear of the `pointerup` any more. */
  readonly #onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.#pointer) return;
    const start = this.#gestureStart;
    this.#endDrag();
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      // See `#onPointerDown`.
    }
    this.requestUpdate();
    if (start !== null && !sameValue(start, this.value)) this.emit('change');
  };

  readonly #onLabelClick = (): void => this.focus();

  /** The `aria-valuetext` of a thumb. */
  #textOf(value: number, index: 0 | 1): string | undefined {
    const { valueText } = this;
    if (typeof valueText === 'function') return valueText(value, index);
    return this.#isRange ? undefined : valueText;
  }

  #marksTemplate(): TemplateResult | typeof nothing {
    const { marks, max, min } = this;
    if (!marks || marks.length === 0) return nothing;
    return html`
      <div
        aria-hidden="true"
        class="sb:pointer-events-none sb:absolute sb:inset-0"
        data-slider-marks
      >
        ${marks.map(
          (mark) => html`
            <div
              class=${markBase}
              data-slider-mark
              data-value=${mark.value}
              ${styleProperties({ 'inset-inline-start': `${percentOf(mark.value, min, max)}%` })}
            >
              ${
                mark.label
                  ? html`<span class=${markLabelBase} data-slider-mark-label>${mark.label}</span>`
                  : nothing
              }
            </div>
          `
        )}
      </div>
    `;
  }

  #thumbTemplate(thumb: Thumb, value: number, index: 0 | 1): TemplateResult {
    const disabled = this.isDisabled();
    const [min, max] = this.#limits(index);
    return html`<div
      aria-describedby=${ifDefined(composeDescribedBy(this.describedby))}
      aria-disabled=${ifDefined(disabled ? 'true' : undefined)}
      aria-label=${ifDefined(thumb.ariaLabel)}
      aria-labelledby=${ifDefined(thumb.ariaLabelledby)}
      aria-orientation="horizontal"
      aria-valuemax=${max}
      aria-valuemin=${min}
      aria-valuenow=${value}
      aria-valuetext=${ifDefined(this.#textOf(value, index))}
      .autofocus=${this.autofocus && index === 0}
      class=${thumbBase}
      data-slider-thumb
      data-testid=${ifDefined(thumb.testId)}
      data-thumb-index=${ifDefined(this.#isRange ? index : undefined)}
      ?data-disabled=${disabled}
      ?data-dragging=${this.#dragging === index}
      id=${thumb.id}
      data-name=${ifDefined(this.name || undefined)}
      role="slider"
      ${styleProperties({ 'inset-inline-start': `${percentOf(value, this.min, this.max)}%` })}
      tabindex=${disabled ? '-1' : '0'}
      @keydown=${this.#onKeydown}
    ></div>`;
  }

  // The label has no `for`. The thumb is a `div[role="slider"]`, which is not a labelable form control,
  // so `<label for>` pointing at it would be invalid HTML (`valid-for`) and inert: browsers apply
  // `for` only to labelable elements. The accessible name comes from `aria-labelledby` on the thumb,
  // pointing back at this label's `id`. Without a `for` the label cannot forward a click, so the
  // click handler focuses the first thumb, the same target as `focus()`.
  protected override template(): TemplateResult {
    const { hideLabel, label, labelledby, max, min, testId } = this;
    const outside =
      label === undefined && labelledby === undefined ? this.outsideLabel() : undefined;
    const id = this.#baseId;
    const labelId = label ? `${id}-label` : undefined;
    const ariaLabelledby = labelledby ?? labelId ?? outside?.ids;
    const ariaLabel = ariaLabelledby === undefined ? outside?.text : undefined;
    const values = this.#values;
    const range = this.#isRange;
    const rangeThumb = (end: string, name: string): Thumb => ({
      ...rangeThumbName(ariaLabel, ariaLabelledby, `${id}-${end}`, name),
      id: `${id}-${end}`,
      testId: testId ? `${testId}.${end}` : undefined,
    });
    const thumbs: readonly Thumb[] = range
      ? [
          rangeThumb('lower', this.lowerLabel ?? this.text.lower),
          rangeThumb('upper', this.upperLabel ?? this.text.upper),
        ]
      : [{ ariaLabel, ariaLabelledby, id, testId }];
    const start = range ? percentOf(values[0]!, min, max) : 0;
    const end = percentOf(values.at(-1)!, min, max);
    return html`
      ${
        labelId === undefined
          ? nothing
          : html`<label
              class=${hideLabel ? visuallyHiddenClass() : 'sb:mb-[calc((var(--sb-target-min,24px)-var(--spacing)*2)/2)] sb:block sb:text-sm sb:font-semibold sb:text-app-fg'}
              id=${labelId}
              @click=${this.#onLabelClick}
              >${label}</label
            >`
      }
      <div
        class=${cn(trackBase, this.rootClass)}
        data-slider-track
        ?data-disabled=${this.isDisabled()}
        @mousedown=${this.#onMouseDown}
        @pointercancel=${this.#onPointerUp}
        @pointerdown=${this.#onPointerDown}
        @pointermove=${this.#onPointerMove}
        @pointerup=${this.#onPointerUp}
      >
        <div
          class=${rangeBase}
          ${styleProperties({ 'inset-inline-start': `${start}%`, width: `${end - start}%` })}
        ></div>
        ${thumbs.map((thumb, index) => this.#thumbTemplate(thumb, values[index]!, index as 0 | 1))}
        ${this.#marksTemplate()}
      </div>
    `;
  }
}

/**
 * `<sb-slider>` for a lit template. `onInput` receives the value while a thumb moves, `onChange` when it
 * is let go. It takes a `label` or a `labelledby`:
 *
 * ```ts
 * slider({ label: 'Volume', value: volume(), onInput: (value) => volume.set(value) });
 * ```
 */
export const slider = /* @__PURE__ */ elementFactory(SliderElement, 'slider') as (
  options: FactoryOptions<typeof sliderDeclaration> & ({ label: string } | { labelledby: string })
) => TemplateResult;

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
