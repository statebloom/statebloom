import './test-setup.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from '@statebloom/view';
import { renderInto, taskEnd } from './declared.test.support.js';
import { defineSlider, slider, type SliderElement } from './slider.js';

beforeAll(() => defineSlider());

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

interface Mounted {
  el: SliderElement;
  onInput: ReturnType<typeof vi.fn>;
  thumb: HTMLElement;
  track: HTMLElement;
}

function create(options: Partial<SliderElement>) {
  const el = Object.assign(document.createElement('sb-slider'), { max: 100, min: 0, step: 10 });
  Object.assign(el, options);
  const onInput = vi.fn();
  el.addEventListener('input', () => onInput(el.value));
  document.body.append(el);
  return { el, onInput, track: el.querySelector<HTMLElement>('[data-slider-track]')! };
}

function mount(options: Partial<SliderElement> = {}): Mounted {
  const { el, onInput, track } = create({ value: 40, ...options });
  return { el, onInput, thumb: el.querySelector<HTMLElement>('[data-slider-thumb]')!, track };
}

/** Press a key, and wait for the render it causes. */
const key = (
  target: HTMLElement,
  k: string,
  opts: Partial<KeyboardEventInit> = {}
): Promise<void> => {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k, ...opts }));
  return taskEnd();
};

/** jsdom performs no layout, so `getBoundingClientRect()` is all-zero by default. Stub it so
 * pointer-position math (clientX to value) has a real width/left to compute against. */
function stubTrackRect(track: HTMLElement, left: number, width: number): void {
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
    bottom: 0,
    height: 0,
    left,
    right: left + width,
    top: 0,
    toJSON: () => ({}),
    width,
    x: left,
    y: 0,
  } as DOMRect);
}

describe('SliderElement a11y', () => {
  it('renders role=slider with correct aria-value* and horizontal orientation', () => {
    const { thumb } = mount({ max: 100, min: 0, value: 40 });
    expect(thumb).toHaveAttribute('role', 'slider');
    expect(thumb).toHaveAttribute('aria-valuemin', '0');
    expect(thumb).toHaveAttribute('aria-valuemax', '100');
    expect(thumb).toHaveAttribute('aria-valuenow', '40');
    expect(thumb).toHaveAttribute('aria-orientation', 'horizontal');
    expect(thumb).toHaveAttribute('tabindex', '0');
  });

  it('increments by step on ArrowRight/ArrowUp and decrements on ArrowLeft/ArrowDown', async () => {
    const { thumb, onInput } = mount({ step: 10, value: 40 });
    await key(thumb, 'ArrowRight');
    expect(onInput).toHaveBeenLastCalledWith(50);
    await key(thumb, 'ArrowUp');
    expect(onInput).toHaveBeenLastCalledWith(60);
    await key(thumb, 'ArrowLeft');
    expect(onInput).toHaveBeenLastCalledWith(50);
    await key(thumb, 'ArrowDown');
    expect(onInput).toHaveBeenLastCalledWith(40);
  });

  it.each([
    [0.07, 'PageUp', false, 0.7],
    [0.07, 'ArrowRight', true, 0.7],
    [0.09, 'PageUp', false, 0.9],
    [0.09, 'ArrowRight', true, 0.9],
  ])('ten steps of %d with %s give no binary noise', async (step, name, shiftKey, expected) => {
    const { el, thumb } = mount({ max: 1, name: 'level', step, value: 0 });
    const form = document.createElement('form');
    document.body.append(form);
    form.append(el);
    await key(thumb, name, { shiftKey });
    expect(el.value).toBe(expected);
    expect(thumb).toHaveAttribute('aria-valuenow', String(expected));
    expect(new FormData(form).get('level')).toBe(String(expected));
  });

  it('jumps to min/max on Home/End', async () => {
    const { thumb, onInput } = mount({ max: 100, min: 0, value: 40 });
    await key(thumb, 'End');
    expect(onInput).toHaveBeenLastCalledWith(100);
    await key(thumb, 'Home');
    expect(onInput).toHaveBeenLastCalledWith(0);
  });

  it('uses largeStep (default step*10) on PageUp/PageDown and Shift+Arrow', async () => {
    const { thumb, onInput } = mount({ step: 1, value: 40 });
    await key(thumb, 'PageUp');
    expect(onInput).toHaveBeenLastCalledWith(50);
    await key(thumb, 'PageDown');
    expect(onInput).toHaveBeenLastCalledWith(40);
    await key(thumb, 'ArrowRight', { shiftKey: true });
    expect(onInput).toHaveBeenLastCalledWith(50);
  });

  it('honors a configured largeStep override', async () => {
    const { thumb, onInput } = mount({ largeStep: 25, step: 1, value: 40 });
    await key(thumb, 'PageUp');
    expect(onInput).toHaveBeenLastCalledWith(65);
  });

  it('clamps at min and max — never calls onInput past the bounds', async () => {
    const { thumb, onInput } = mount({ max: 100, min: 0, step: 10, value: 100 });
    await key(thumb, 'ArrowRight');
    expect(onInput).not.toHaveBeenCalled();
    expect(thumb).toHaveAttribute('aria-valuenow', '100');

    const { thumb: thumb2, onInput: onInput2 } = mount({ max: 100, min: 0, step: 10, value: 0 });
    await key(thumb2, 'ArrowLeft');
    expect(onInput2).not.toHaveBeenCalled();
    expect(thumb2).toHaveAttribute('aria-valuenow', '0');
  });

  it('jumps the value to the clicked track position on pointerdown', async () => {
    const { track, onInput } = mount({ max: 100, min: 0, step: 10, value: 0 });
    stubTrackRect(track, 0, 200);
    await down(track, 150);
    // 150/200 = 75%, so 75, rounded to the nearest step (10): 80
    expect(onInput).toHaveBeenCalledWith(80);
  });

  it('sets data-dragging during a pointer drag and clears it on pointerup', async () => {
    const { track } = mount({ max: 100, min: 0, step: 1, value: 0 });
    stubTrackRect(track, 0, 100);
    await down(track, 10);
    expect(track.querySelector('[data-slider-thumb]')).toHaveAttribute('data-dragging');

    await moveTo(track, 60);
    expect(track.querySelector('[data-slider-thumb]')).toHaveAttribute('aria-valuenow', '60');

    await up(track, 60);
    expect(track.querySelector('[data-slider-thumb]')).not.toHaveAttribute('data-dragging');
  });

  // `data-dragging`'s only visual signal is `cursor-grabbing` (never rendered by
  // jsdom, and easily occluded by the pointer itself even when it is). The thumb's class string
  // must carry a `forced-colors:` outline treatment keyed off `data-[dragging]` so a mid-drag/
  // post-drag inspection (including a screenshot) has a real channel, independent of cursor shape.
  it('carries a forced-colors outline treatment keyed off data-[dragging] on the thumb class', () => {
    const { thumb } = mount({ max: 100, min: 0, value: 40 });
    const cls = thumb.getAttribute('class') ?? '';
    expect(cls).toContain('sb:forced-colors:data-[dragging]:outline');
    expect(cls).toContain('[outline-color:Highlight]');
    expect(cls).not.toContain('forced-color-adjust');
  });

  it('blocks keyboard and pointer interaction when disabled, and reflects aria-disabled/data-disabled', async () => {
    const { thumb, track, onInput } = mount({ disabled: true, value: 40 });
    expect(thumb).toHaveAttribute('aria-disabled', 'true');
    expect(thumb).toHaveAttribute('data-disabled');
    expect(track).toHaveAttribute('data-disabled');
    expect(thumb).toHaveAttribute('tabindex', '-1');

    stubTrackRect(track, 0, 100);
    await key(thumb, 'ArrowRight');
    await down(track, 90);
    expect(onInput).not.toHaveBeenCalled();
    expect(thumb).toHaveAttribute('aria-valuenow', '40');
  });

  it('is described by `describedby`', () => {
    const { thumb } = mount({ describedby: 'help', label: 'Volume' });
    expect(thumb).toHaveAttribute('aria-describedby', 'help');
  });

  it('renders a self-owned label associated to the thumb id when `label` is provided', () => {
    const { el, thumb } = mount({ label: 'Volume', value: 40 });
    const label = el.querySelector('label');
    expect(label).not.toBeNull();
    expect(label?.textContent?.trim()).toBe('Volume');
    // `<label for>` does not drive accessible-name computation for a non-native `role="slider"`
    // element (axe-core flags it as nameless), so `aria-labelledby` is the authoritative channel.
    // `for` applies only to labelable form controls, so on a `div[role="slider"]` it would be both
    // invalid HTML (html-validate `valid-for`) and inert. Asserted as an absence so the attribute
    // cannot return; the positive assertion below is what pins the naming.
    expect(label?.hasAttribute('for')).toBe(false);
    expect(label?.id).not.toBe('');
    expect(thumb).toHaveAttribute('aria-labelledby', label!.id);
  });

  it('one value renders exactly one role=slider thumb', () => {
    const { el, thumb } = mount({ value: 40 });
    expect([...el.querySelectorAll('[role="slider"], [data-slider-thumb]')]).toEqual([thumb]);
    expect(thumb).toHaveAttribute('aria-valuenow', '40');
  });
});

interface MountedRange {
  el: SliderElement;
  lower: HTMLElement;
  onInput: ReturnType<typeof vi.fn>;
  track: HTMLElement;
  upper: HTMLElement;
}

function mountRange(options: Partial<SliderElement> = {}): MountedRange {
  const { el, onInput, track } = create({ mode: 'range', value: [20, 60], ...options });
  const [lower, upper] = el.querySelectorAll<HTMLElement>('[data-slider-thumb]');
  return { el, lower: lower!, onInput, track, upper: upper! };
}

describe('SliderElement range mode', () => {
  it('renders two role=slider thumbs with aria-value* reflecting the no-crossover bounds', () => {
    const { lower, upper } = mountRange({ max: 100, min: 0, value: [20, 60] });
    expect(lower).toHaveAttribute('role', 'slider');
    expect(upper).toHaveAttribute('role', 'slider');
    // Lower thumb: full min, but its max is clamped to the upper thumb's current value.
    expect(lower).toHaveAttribute('aria-valuenow', '20');
    expect(lower).toHaveAttribute('aria-valuemin', '0');
    expect(lower).toHaveAttribute('aria-valuemax', '60');
    // Upper thumb: full max, but its min is clamped to the lower thumb's current value.
    expect(upper).toHaveAttribute('aria-valuenow', '60');
    expect(upper).toHaveAttribute('aria-valuemin', '20');
    expect(upper).toHaveAttribute('aria-valuemax', '100');
  });

  it('gives each thumb its own tabindex and id so both are independently keyboard-operable', () => {
    const { lower, upper } = mountRange({ value: [20, 60] });
    expect(lower).toHaveAttribute('tabindex', '0');
    expect(upper).toHaveAttribute('tabindex', '0');
    expect(lower.id).not.toBe(upper.id);
  });

  it('clamps the lower thumb at the upper thumb value on ArrowRight — no crossover', async () => {
    const { lower, onInput } = mountRange({ max: 100, min: 0, step: 10, value: [50, 60] });
    await key(lower, 'ArrowRight');
    expect(onInput).toHaveBeenLastCalledWith([60, 60]);
    onInput.mockClear();
    // Already pinned at the upper thumb's value — must not exceed it, and must not fire onInput.
    await key(lower, 'ArrowRight');
    expect(onInput).not.toHaveBeenCalled();
    expect(lower).toHaveAttribute('aria-valuenow', '60');
  });

  it('clamps the upper thumb at the lower thumb value on ArrowLeft — no crossover', async () => {
    const { upper, onInput } = mountRange({ max: 100, min: 0, step: 10, value: [40, 50] });
    await key(upper, 'ArrowLeft');
    expect(onInput).toHaveBeenLastCalledWith([40, 40]);
    onInput.mockClear();
    // Already pinned at the lower thumb's value — must not go below it, and must not fire onInput.
    await key(upper, 'ArrowLeft');
    expect(onInput).not.toHaveBeenCalled();
    expect(upper).toHaveAttribute('aria-valuenow', '40');
  });

  it('supports the full keyboard model (largeStep/Home/End) independently on each thumb', async () => {
    const { lower, upper, onInput } = mountRange({ max: 100, min: 0, step: 1, value: [20, 60] });
    await key(lower, 'Home');
    expect(onInput).toHaveBeenLastCalledWith([0, 60]);
    await key(upper, 'End');
    expect(onInput).toHaveBeenLastCalledWith([0, 100]);
    await key(upper, 'PageDown');
    expect(onInput).toHaveBeenLastCalledWith([0, 90]);
  });

  it('calls onInput with a correctly-ordered [lower, upper] tuple, never crossed', async () => {
    const { lower, upper, onInput } = mountRange({ max: 100, min: 0, step: 5, value: [20, 80] });
    await key(lower, 'ArrowRight');
    expect(onInput).toHaveBeenLastCalledWith([25, 80]);
    await key(upper, 'ArrowLeft');
    expect(onInput).toHaveBeenLastCalledWith([25, 75]);
    for (const call of onInput.mock.calls) {
      const [tuple] = call as [[number, number]];
      expect(tuple[0]).toBeLessThanOrEqual(tuple[1]);
    }
  });

  it('renders the range fill BETWEEN the two thumbs, not from the inline-start edge', () => {
    const { track } = mountRange({ max: 100, min: 0, value: [20, 60] });
    const fill = track.firstElementChild as HTMLElement;
    // The fill is positioned with the logical `inset-inline-start`, not the physical `left`, so it
    // mirrors under `dir=rtl`; the direction-specific behavior is asserted in `slider.rtl.test.ts`.
    expect(fill.style.getPropertyValue('inset-inline-start')).toBe('20%');
    expect(fill.style.width).toBe('40%');
  });

  it('pointerdown on the track moves the NEAREST thumb', async () => {
    const { track, onInput } = mountRange({ max: 100, min: 0, step: 10, value: [20, 80] });
    stubTrackRect(track, 0, 100);
    // clientX 5 gives raw value 10, nearer to the lower thumb (20) than the upper (80).
    await down(track, 5);
    expect(onInput).toHaveBeenLastCalledWith([10, 80]);

    document.body.replaceChildren();
    const { track: track2, onInput: onInput2 } = mountRange({
      max: 100,
      min: 0,
      step: 10,
      value: [20, 80],
    });
    stubTrackRect(track2, 0, 100);
    // clientX 90 gives raw value 90, nearer to the upper thumb (80) than the lower (20).
    await down(track2, 90);
    expect(onInput2).toHaveBeenLastCalledWith([20, 90]);
  });

  it('blocks keyboard interaction on both thumbs when disabled', async () => {
    const { lower, upper, onInput } = mountRange({ disabled: true, value: [20, 60] });
    expect(lower).toHaveAttribute('tabindex', '-1');
    expect(upper).toHaveAttribute('tabindex', '-1');
    await key(lower, 'ArrowRight');
    await key(upper, 'ArrowLeft');
    expect(onInput).not.toHaveBeenCalled();
  });
});

/** The accessible name a screen reader computes for a thumb, for the two forms this element uses:
 * `aria-label`, or `aria-labelledby` ids resolved in order (a thumb referencing itself contributes
 * its own `aria-label`). */
function accessibleName(thumb: HTMLElement): string {
  const ids = thumb.getAttribute('aria-labelledby');
  if (!ids) return thumb.getAttribute('aria-label') ?? '';
  return ids
    .split(' ')
    .map((id) => {
      const target = document.getElementById(id);
      return target === thumb ? thumb.getAttribute('aria-label') : target?.textContent?.trim();
    })
    .join(' ');
}

describe('SliderElement range thumb names and value text', () => {
  it('names the two thumbs apart, after the slider name, whichever way the slider is named', () => {
    const byOwnLabel = mountRange({ label: 'Price' });
    expect(accessibleName(byOwnLabel.lower)).toBe('Price Minimum');
    expect(accessibleName(byOwnLabel.upper)).toBe('Price Maximum');

    const external = document.createElement('span');
    external.id = 'price-heading';
    external.textContent = 'Price';
    document.body.append(external);
    const byExternal = mountRange({ labelledby: 'price-heading' });
    expect(accessibleName(byExternal.lower)).toBe('Price Minimum');
    expect(accessibleName(byExternal.upper)).toBe('Price Maximum');

    expect(accessibleName(mountRange().lower)).toBe('Minimum');
  });

  it('uses the caller supplied thumb copy', () => {
    const { lower, upper } = mountRange({
      label: 'Prix',
      lowerLabel: 'minimum',
      upperLabel: 'maximum',
    });
    expect(accessibleName(lower)).toBe('Prix minimum');
    expect(accessibleName(upper)).toBe('Prix maximum');
  });

  it('computes aria-valuetext per thumb from its value and index', async () => {
    const valueText = vi.fn(
      (value: number, index: 0 | 1) => `${index === 0 ? 'from' : 'to'} $${value}`
    );
    const { lower, upper } = mountRange({ value: [20, 60], valueText });
    expect(lower).toHaveAttribute('aria-valuetext', 'from $20');
    expect(upper).toHaveAttribute('aria-valuetext', 'to $60');
    await key(lower, 'ArrowRight');
    expect(lower).toHaveAttribute('aria-valuetext', 'from $30');
    expect(upper).toHaveAttribute('aria-valuetext', 'to $60');
  });

  it('omits aria-valuetext in range mode without valueText', () => {
    const { lower, upper } = mountRange();
    expect(lower).not.toHaveAttribute('aria-valuetext');
    expect(upper).not.toHaveAttribute('aria-valuetext');
  });

  it('keeps a single slider valueText as a string and also takes a function', () => {
    expect(mount({ valueText: 'Forty' }).thumb).toHaveAttribute('aria-valuetext', 'Forty');
    expect(mount({ value: 40, valueText: (v: number) => `${v}%` }).thumb).toHaveAttribute(
      'aria-valuetext',
      '40%'
    );
  });
});

describe('SliderElement marks/ticks', () => {
  it('renders one tick per mark, positioned by value, aria-hidden and pointer-events-none', () => {
    const { el } = mount({
      marks: [{ value: 0 }, { value: 50 }, { value: 100 }],
      max: 100,
      min: 0,
      value: 50,
    });
    const wrapper = el.querySelector('[data-slider-marks]');
    expect(wrapper).toHaveAttribute('aria-hidden', 'true');
    expect(wrapper?.className).toContain('sb:pointer-events-none');

    const marks = el.querySelectorAll<HTMLElement>('[data-slider-mark]');
    expect(marks).toHaveLength(3);
    // Marks use the logical `inset-inline-start` too (see the range-fill test above).
    expect(marks[0]?.style.getPropertyValue('inset-inline-start')).toBe('0%');
    expect(marks[1]?.style.getPropertyValue('inset-inline-start')).toBe('50%');
    expect(marks[2]?.style.getPropertyValue('inset-inline-start')).toBe('100%');
  });

  it('renders a label under a mark only when one is provided', () => {
    const { el } = mount({
      marks: [{ label: 'Low', value: 0 }, { value: 50 }, { label: 'High', value: 100 }],
      max: 100,
      min: 0,
      value: 50,
    });
    const labels = el.querySelectorAll<HTMLElement>('[data-slider-mark-label]');
    expect(labels).toHaveLength(2);
    expect(labels[0]?.textContent).toBe('Low');
    expect(labels[1]?.textContent).toBe('High');
  });

  it('renders no marks wrapper when `marks` is omitted (the default)', () => {
    const { el } = mount({ value: 40 });
    expect(el.querySelector('[data-slider-marks]')).toBeNull();
  });

  it('renders marks in range mode too', () => {
    const { el } = mountRange({
      marks: [{ value: 25 }, { value: 75 }],
      max: 100,
      min: 0,
      value: [20, 80],
    });
    expect(el.querySelectorAll('[data-slider-mark]')).toHaveLength(2);
  });
});

const pointer =
  (type: string) =>
  (track: HTMLElement, clientX = 0): Promise<void> => {
    track.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, pointerId: 1 }));
    return taskEnd();
  };
const down = pointer('pointerdown');
const moveTo = pointer('pointermove');
const up = pointer('pointerup');

describe('SliderElement pointer quantization', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('dir');
  });

  it('snaps relative to min so min/max and odd grid values are reachable (LTR)', async () => {
    const { thumb, track, onInput } = mount({ max: 9, min: 1, step: 2, value: 5 });
    stubTrackRect(track, 0, 80);
    await down(track, 0);
    expect(onInput).toHaveBeenLastCalledWith(1);
    expect(thumb).toHaveAttribute('aria-valuenow', '1');
    await moveTo(track, 40); // raw 5
    expect(thumb).toHaveAttribute('aria-valuenow', '5');
    await moveTo(track, 50); // raw 6.0: nearest grid values 5 / 7, a tie rounds up to 7
    expect(thumb).toHaveAttribute('aria-valuenow', '7');
    await moveTo(track, 80);
    expect(onInput).toHaveBeenLastCalledWith(9);
    expect(thumb).toHaveAttribute('aria-valuenow', '9');
    await up(track);
    // Keyboard agrees with the pointer grid.
    await key(thumb, 'ArrowLeft');
    expect(thumb).toHaveAttribute('aria-valuenow', '7');
  });

  it('min-relative snapping mirrors under RTL', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { thumb, track, onInput } = mount({ max: 9, min: 1, step: 2, value: 5 });
    stubTrackRect(track, 0, 80);
    await down(track, 80); // under RTL the inline-start edge is the right edge, so this is min
    expect(onInput).toHaveBeenLastCalledWith(1);
    expect(thumb).toHaveAttribute('aria-valuenow', '1');
    await moveTo(track, 0);
    expect(onInput).toHaveBeenLastCalledWith(9);
    expect(thumb).toHaveAttribute('aria-valuenow', '9');
  });

  it('range sliders use the same min-relative grid', async () => {
    const { lower, upper, track, onInput } = mountRange({
      max: 9,
      min: 1,
      step: 2,
      value: [3, 7],
    });
    stubTrackRect(track, 0, 80);
    await down(track, 0);
    expect(onInput).toHaveBeenLastCalledWith([1, 7]);
    expect(lower).toHaveAttribute('aria-valuenow', '1');
    await up(track);
    await down(track, 80);
    expect(onInput).toHaveBeenLastCalledWith([1, 9]);
    expect(upper).toHaveAttribute('aria-valuenow', '9');
  });

  it('decimal steps emit canonical values in callbacks and ARIA', async () => {
    const { thumb, track, onInput } = mount({ max: 1, min: 0, step: 0.1, value: 0 });
    stubTrackRect(track, 0, 100);
    await down(track, 30);
    expect(onInput).toHaveBeenLastCalledWith(0.3);
    expect(thumb).toHaveAttribute('aria-valuenow', '0.3');
    await moveTo(track, 70);
    expect(onInput).toHaveBeenLastCalledWith(0.7);
    expect(thumb).toHaveAttribute('aria-valuenow', '0.7');
    await moveTo(track, 100);
    expect(onInput).toHaveBeenLastCalledWith(1);
  });

  it('keeps configured precision (fine steps, decimal min)', async () => {
    const { thumb, track, onInput } = mount({ max: 1, min: 0.005, step: 0.01, value: 0.505 });
    stubTrackRect(track, 0, 1000);
    await down(track, 300);
    // raw ≈ 0.3 snaps to the grid 0.005 + n*0.01 at 0.305 (precision of 3 decimals preserved).
    expect(onInput).toHaveBeenLastCalledWith(0.305);
    expect(thumb).toHaveAttribute('aria-valuenow', '0.305');
  });

  it('range decimal steps emit canonical tuples', async () => {
    const { track, onInput } = mountRange({ max: 1, min: 0, step: 0.1, value: [0, 1] });
    stubTrackRect(track, 0, 100);
    await down(track, 30);
    expect(onInput).toHaveBeenLastCalledWith([0.3, 1]);
  });

  it('disabled sliders ignore pointer input', async () => {
    const { track, onInput } = mount({ disabled: true, max: 9, min: 1, step: 2, value: 5 });
    stubTrackRect(track, 0, 80);
    await down(track, 0);
    expect(onInput).not.toHaveBeenCalled();
  });
});

describe('SliderElement coincident range thumbs', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('dir');
  });

  const aria = (...thumbs: HTMLElement[]): (string | null)[] =>
    thumbs.map((t) => t.getAttribute('aria-valuenow'));

  it('click and drag toward higher values moves the upper thumb off [0,0]', async () => {
    const { lower, upper, track, onInput } = mountRange({
      max: 100,
      min: 0,
      step: 1,
      value: [0, 0],
    });
    stubTrackRect(track, 0, 100);
    await down(track, 80);
    expect(onInput).toHaveBeenLastCalledWith([0, 80]);
    expect(aria(lower, upper)).toEqual(['0', '80']);
    await moveTo(track, 90);
    expect(onInput).toHaveBeenLastCalledWith([0, 90]);
    expect(aria(lower, upper)).toEqual(['0', '90']);
    await up(track);
  });

  it('a collapsed midpoint pair expands upward or downward from a click', async () => {
    const a = mountRange({ max: 100, min: 0, step: 1, value: [50, 50] });
    stubTrackRect(a.track, 0, 100);
    await down(a.track, 70);
    expect(a.onInput).toHaveBeenLastCalledWith([50, 70]);
    document.body.replaceChildren();
    const b = mountRange({ max: 100, min: 0, step: 1, value: [50, 50] });
    stubTrackRect(b.track, 0, 100);
    await down(b.track, 30);
    expect(b.onInput).toHaveBeenLastCalledWith([30, 50]);
    expect(aria(b.lower, b.upper)).toEqual(['30', '50']);
  });

  it('a gesture beginning exactly on the overlapping thumbs expands either way', async () => {
    const a = mountRange({ max: 100, min: 0, step: 1, value: [50, 50] });
    stubTrackRect(a.track, 0, 100);
    await down(a.track, 50);
    expect(a.onInput).not.toHaveBeenCalled();
    await moveTo(a.track, 50);
    expect(a.onInput).not.toHaveBeenCalled();
    await moveTo(a.track, 60);
    expect(a.onInput).toHaveBeenLastCalledWith([50, 60]);
    await moveTo(a.track, 75);
    expect(a.onInput).toHaveBeenLastCalledWith([50, 75]);
    await moveTo(a.track, 40); // upper thumb cannot cross below lower
    expect(a.onInput).toHaveBeenLastCalledWith([50, 50]);
    await up(a.track);

    document.body.replaceChildren();
    const b = mountRange({ max: 100, min: 0, step: 1, value: [50, 50] });
    stubTrackRect(b.track, 0, 100);
    await down(b.track, 50);
    await moveTo(b.track, 35);
    expect(b.onInput).toHaveBeenLastCalledWith([35, 50]);
    expect(aria(b.lower, b.upper)).toEqual(['35', '50']);
    await up(b.track);
  });

  it('RTL mirrors the geometry but keeps value-space semantics', async () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const a = mountRange({ max: 100, min: 0, step: 1, value: [0, 0] });
    stubTrackRect(a.track, 0, 100);
    await down(a.track, 20); // 20px from the right edge: value 80
    expect(a.onInput).toHaveBeenLastCalledWith([0, 80]);
    expect(aria(a.lower, a.upper)).toEqual(['0', '80']);
    await up(a.track);

    document.body.replaceChildren();
    const b = mountRange({ max: 100, min: 0, step: 1, value: [50, 50] });
    stubTrackRect(b.track, 0, 100);
    await down(b.track, 50);
    await moveTo(b.track, 40); // physically left = higher value under RTL
    expect(b.onInput).toHaveBeenLastCalledWith([50, 60]);
    await moveTo(b.track, 70); // lower value: upper thumb collapses back; lower is not dragged
    expect(b.onInput).toHaveBeenLastCalledWith([50, 50]);
    await up(b.track);

    document.body.replaceChildren();
    const c = mountRange({ max: 100, min: 0, step: 1, value: [50, 50] });
    stubTrackRect(c.track, 0, 100);
    await down(c.track, 50);
    await moveTo(c.track, 60); // physically right = lower value under RTL
    expect(c.onInput).toHaveBeenLastCalledWith([40, 50]);
  });

  it('non-coincident selection, no-crossover, keyboard and disabled still hold', async () => {
    const { lower, upper, track, onInput } = mountRange({
      max: 100,
      min: 0,
      step: 10,
      value: [20, 80],
    });
    stubTrackRect(track, 0, 100);
    await down(track, 90);
    expect(onInput).toHaveBeenLastCalledWith([20, 90]);
    await moveTo(track, 0); // dragged upper thumb stops at the lower thumb
    expect(onInput).toHaveBeenLastCalledWith([20, 20]);
    await up(track);
    await key(upper, 'ArrowRight');
    expect(onInput).toHaveBeenLastCalledWith([20, 30]);
    expect(aria(lower, upper)).toEqual(['20', '30']);

    document.body.replaceChildren();
    const d = mountRange({ disabled: true, value: [0, 0] });
    stubTrackRect(d.track, 0, 100);
    await down(d.track, 80);
    expect(d.onInput).not.toHaveBeenCalled();
  });
});

// The override contract (§2/§9): the consumer `class` goes through `cn`, so with the merge entry
// loaded (`test-setup.ts` loads it, as a host does at boot) a conflicting utility replaces the
// track's own instead of both landing on the element.
describe('SliderElement class override', () => {
  it('a conflicting consumer class replaces the track default, single and range', () => {
    for (const { track } of [mount({ rootClass: 'h-3' }), mountRange({ rootClass: 'h-3' })]) {
      expect(track.classList.contains('h-3')).toBe(true);
      expect(track.classList.contains('sb:h-2')).toBe(false);
    }
  });
});

describe('SliderElement named from outside (#399)', () => {
  it('by the element `labelledby` names, or by a `<label for>` the tag, whose click focuses it', () => {
    document.body.innerHTML = `<span id="v">Volume</span><sb-slider labelledby="v"></sb-slider>
      <label for="s">Speed</label><sb-slider id="s"></sb-slider>
      <label for="r">Price</label><sb-slider id="r" mode="range"></sb-slider>`;
    for (const name of ['Volume', 'Speed', 'Price Minimum', 'Price Maximum']) {
      expect(page.getByRole('slider', { exact: true, name }).elements()).toHaveLength(1);
    }
    document.querySelector('label')!.click();
    expect(document.activeElement?.closest('sb-slider')?.id).toBe('s');
  });
});

describe('from HTML alone', () => {
  const entries = () => [...new FormData(document.querySelector('form')!)];

  it('attributes give one value or a range, its default and its limits', async () => {
    document.body.innerHTML = `<form>
      <sb-slider label="Volume" name="v" value="40" step="5" large-step="20"></sb-slider>
      <sb-slider label="Price" name="p" mode="range" value-lower="20" value-upper="500"></sb-slider>
      <sb-slider label="All" name="a" mode="range" min="10" max="30"></sb-slider>
      <sb-slider label="Low" name="l" min="7"></sb-slider>
    </form>`;
    const [volume, price, all, low] = document.querySelectorAll('sb-slider');
    expect([volume!.value, price!.value, all!.value, low!.value]).toEqual([
      40,
      [20, 100],
      [10, 30],
      7,
    ]);
    expect(entries()).toEqual([
      ['v', '40'],
      ['p-lower', '20'],
      ['p-upper', '100'],
      ['a-lower', '10'],
      ['a-upper', '30'],
      ['l', '7'],
    ]);
    volume!.focus();
    await userEvent.keyboard('{PageUp}{ArrowUp}');
    expect(volume!.value).toBe(65);
    document.querySelector('form')!.reset();
    expect(volume!.value).toBe(40);
  });

  it('styles a range input the author wrote and says `valueText` for it', async () => {
    document.body.innerHTML = `<form><sb-slider describedby="d">
      <label>Volume <input type="range" name="v" value="40" step="10"></label>
    </sb-slider><p id="d">In percent.</p></form>`;
    const el = document.querySelector('sb-slider')!;
    const input = document.querySelector('input')!;
    expect(page.getByRole('slider', { exact: true, name: 'Volume' }).element()).toBe(input);
    expect(input.getAttribute('aria-describedby')).toBe('d');
    expect(input.classList).toContain('sb:h-6');
    el.valueText = (value) => `${value} percent`;
    await el.updateComplete;
    expect(input.getAttribute('aria-valuetext')).toBe('40 percent');
    const heard: unknown[] = [];
    el.addEventListener('change', (event) => heard.push(event.target, el.value));
    input.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(heard).toEqual([input, 50]);
    await expect.poll(() => input.getAttribute('aria-valuetext')).toBe('50 percent');
    expect(entries()).toEqual([['v', '50']]);
    el.value = 500;
    expect([input.value, el.value]).toEqual(['100', 100]);
  });
});

describe('slider()', () => {
  it('reports every move to onInput and the end of one to onChange', async () => {
    const onChange = vi.fn();
    const onInput = vi.fn();
    const host = renderInto(slider({ label: 'Level', onChange, onInput, value: 40 }));
    const track = host.querySelector<HTMLElement>('[data-slider-track]')!;
    stubTrackRect(track, 0, 100);
    await down(track, 50);
    await moveTo(track, 60);
    expect(onInput.mock.calls.map(([value]) => value)).toEqual([50, 60]);
    expect(onChange).not.toHaveBeenCalled();
    await up(track, 60);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(60, expect.any(Event));
  });

  it('writes `value` on every render, which undoes a move the host refused', async () => {
    const template = () => slider({ label: 'Level', mode: 'range', value: [20, 60] });
    const host = renderInto(template());
    const el = host.querySelector('sb-slider')!;
    await key(el.querySelector<HTMLElement>('[role="slider"]')!, 'ArrowRight');
    expect(el.value).toEqual([21, 60]);
    render(template(), host);
    expect(el.value).toEqual([20, 60]);
  });
});

// WebKit paints no `box-shadow` on a native range, so a ring would leave it without any indicator.
describe('the focus indicator of an authored range input', () => {
  const sheet = document.createElement('link');

  beforeAll(async () => {
    sheet.rel = 'stylesheet';
    sheet.href = new URL('../styles.css', import.meta.url).href;
    const loaded = new Promise((resolve) => sheet.addEventListener('load', resolve));
    document.head.append(sheet);
    await loaded;
  });

  afterAll(() => sheet.remove());

  it('is an outline', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<sb-slider><label>Volume <input type="range"></label></sb-slider>';
    document.body.append(root);
    await taskEnd();
    const input = root.querySelector('input')!;
    // A key press first: the focus that follows is then shown as the keyboard's.
    await userEvent.keyboard('{Shift}');
    input.focus();
    expect(input.matches(':focus-visible')).toBe(true);
    const { outlineStyle, outlineWidth } = getComputedStyle(input);
    expect(outlineStyle).toBe('solid');
    expect(Number.parseFloat(outlineWidth)).toBeGreaterThan(0);
  });
});
