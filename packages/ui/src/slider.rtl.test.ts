import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineSlider, type SliderElement } from './slider.js';

// The slider's three-part direction-sensitive system, asserted as a unit:
//   1. the inline inset that positions the range/thumbs/marks (`inset-inline-start`, which mirrors
//      with the writing direction; asserted here structurally, and not measured in a browser by any
//      check in this repository);
//   2. the pointer-to-value math (`clientX` to ratio), which must measure from the inline-start edge;
//   3. the keyboard mapping's horizontal pair (`ArrowRight`/`ArrowLeft`).
// Every inversion assertion below is paired with a guard that the block axis did not invert
// (`ArrowUp`/`ArrowDown`, `PageUp`/`PageDown`, `Home`/`End`): a suite that only asserted the
// inversion would also pass if every axis had been inverted.

beforeAll(() => defineSlider());

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('dir');
  vi.restoreAllMocks();
});

interface Mounted {
  el: SliderElement;
  onChange: ReturnType<typeof vi.fn>;
  thumb: HTMLElement;
  track: HTMLElement;
}

function mount(overrides: Partial<SliderElement> = {}): Mounted {
  const el = document.createElement('sb-slider') as SliderElement;
  document.body.append(el);
  const onChange = vi.fn();
  Object.assign(el, { max: 100, min: 0, step: 10, value: 40, ...overrides });
  el.focus(); // does the pending render
  el.addEventListener('input', () => onChange(el.value));
  const thumb = el.querySelector<HTMLElement>('[data-slider-thumb]');
  const track = el.querySelector<HTMLElement>('[data-slider-track]');
  if (!thumb || !track) throw new Error('slider thumb/track not rendered');
  return { el, onChange, thumb, track };
}

function mountRange(overrides: Partial<SliderElement> = {}): {
  el: SliderElement;
  lower: HTMLElement;
  onChange: ReturnType<typeof vi.fn>;
  track: HTMLElement;
  upper: HTMLElement;
} {
  const el = document.createElement('sb-slider') as SliderElement;
  document.body.append(el);
  const onChange = vi.fn();
  Object.assign(el, { max: 100, min: 0, step: 10, mode: 'range', value: [20, 80], ...overrides });
  el.focus(); // does the pending render
  el.addEventListener('input', () => onChange(el.value));
  const thumbs = el.querySelectorAll<HTMLElement>('[data-slider-thumb]');
  const track = el.querySelector<HTMLElement>('[data-slider-track]');
  const [lower, upper] = [thumbs[0], thumbs[1]];
  if (!lower || !upper || !track) throw new Error('range slider not rendered');
  return { el, lower, onChange, track, upper };
}

const key = (target: HTMLElement, k: string, opts: Partial<KeyboardEventInit> = {}): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k, ...opts }));

/** jsdom performs no layout, so `getBoundingClientRect()` is all-zero by default. Stub it so the
 * pointer math (clientX to value) has a real left/right/width to compute against. */
function stubTrackRect(track: HTMLElement, left: number, width: number): void {
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
    bottom: 0,
    height: 0,
    left,
    right: left + width,
    toJSON: () => ({}),
    top: 0,
    width,
    x: left,
    y: 0,
  } as DOMRect);
}

const pointerDown = (track: HTMLElement, clientX: number): void =>
  void track.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, clientX, pointerId: 1 })
  );

describe('slider horizontal arrow keys under dir=rtl', () => {
  it('ArrowLeft INCREASES the value (the visually-left end of a mirrored track is the max)', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, thumb } = mount();
    key(thumb, 'ArrowLeft');
    expect(onChange).toHaveBeenCalledWith(50);
  });

  it('ArrowRight DECREASES the value', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, thumb } = mount();
    key(thumb, 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith(30);
  });

  it('carries the Shift large-step through the inverted pair', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, thumb } = mount();
    key(thumb, 'ArrowLeft', { shiftKey: true });
    expect(onChange).toHaveBeenCalledWith(100);
  });

  it('keeps the ltr mapping when the document has no direction (the default)', () => {
    const { onChange, thumb } = mount();
    key(thumb, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith(50);
    key(thumb, 'ArrowLeft');
    expect(onChange).toHaveBeenLastCalledWith(40);
  });

  it('resolves direction per-element, so a `dir="ltr"` island inside an rtl document is not inverted', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const island = document.createElement('div');
    island.setAttribute('dir', 'ltr');
    document.body.append(island);
    const el = document.createElement('sb-slider') as SliderElement;
    island.append(el);
    const onChange = vi.fn();
    Object.assign(el, { max: 100, min: 0, step: 10, value: 40 });
    el.focus(); // does the pending render
    el.addEventListener('input', () => onChange(el.value));
    const thumb = el.querySelector<HTMLElement>('[data-slider-thumb]')!;
    key(thumb, 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith(50);
  });

  it('re-reads direction on every keystroke, so a runtime direction flip takes effect immediately', () => {
    const { onChange, thumb } = mount();
    key(thumb, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith(50);
    document.documentElement.setAttribute('dir', 'rtl');
    key(thumb, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith(40);
  });
});

describe('slider BLOCK-axis keys are NOT direction-sensitive', () => {
  it('ArrowUp still increases and ArrowDown still decreases under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, thumb } = mount();
    key(thumb, 'ArrowUp');
    expect(onChange).toHaveBeenLastCalledWith(50);
    key(thumb, 'ArrowDown');
    expect(onChange).toHaveBeenLastCalledWith(40);
  });

  it('PageUp still increases and PageDown still decreases under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, thumb } = mount();
    key(thumb, 'PageUp');
    expect(onChange).toHaveBeenLastCalledWith(100);
    key(thumb, 'PageDown');
    expect(onChange).toHaveBeenLastCalledWith(0);
  });

  it('Home/End still mean min/max under rtl (first/last in reading order, not left/right)', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, thumb } = mount();
    key(thumb, 'Home');
    expect(onChange).toHaveBeenLastCalledWith(0);
    key(thumb, 'End');
    expect(onChange).toHaveBeenLastCalledWith(100);
  });
});

describe('range slider: BOTH thumbs invert their horizontal pair under rtl', () => {
  it('ArrowLeft increases the LOWER thumb, ArrowRight decreases it', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { lower, onChange } = mountRange();
    key(lower, 'ArrowLeft');
    expect(onChange).toHaveBeenLastCalledWith([30, 80]);
    key(lower, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith([20, 80]);
  });

  it('ArrowLeft increases the UPPER thumb, ArrowRight decreases it', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, upper } = mountRange();
    key(upper, 'ArrowLeft');
    expect(onChange).toHaveBeenLastCalledWith([20, 90]);
    key(upper, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith([20, 80]);
  });

  it('leaves the block axis and Home/End alone on both thumbs under rtl', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { lower, onChange, upper } = mountRange();
    key(lower, 'ArrowUp');
    expect(onChange).toHaveBeenLastCalledWith([30, 80]);
    key(upper, 'ArrowDown');
    expect(onChange).toHaveBeenLastCalledWith([30, 70]);
    key(lower, 'Home');
    expect(onChange).toHaveBeenLastCalledWith([0, 70]);
    key(upper, 'End');
    expect(onChange).toHaveBeenLastCalledWith([0, 100]);
  });

  it('keeps the ltr mapping with no document direction', () => {
    const { lower, onChange } = mountRange();
    key(lower, 'ArrowRight');
    expect(onChange).toHaveBeenLastCalledWith([30, 80]);
  });
});

describe('slider pointer math measures from the inline START edge', () => {
  it('maps a click near the visual LEFT of a mirrored track to a HIGH value', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, track } = mount();
    stubTrackRect(track, 0, 100);
    pointerDown(track, 20);
    // Mirrored: 20px from the visual left is 80% along the inline axis.
    expect(onChange).toHaveBeenCalledWith(80);
  });

  it('maps a click near the visual RIGHT of a mirrored track to a LOW value', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, track } = mount();
    stubTrackRect(track, 0, 100);
    pointerDown(track, 90);
    expect(onChange).toHaveBeenCalledWith(10);
  });

  it('accounts for a non-zero track offset (measures from rect.right, not the viewport)', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, track } = mount();
    stubTrackRect(track, 500, 200);
    // 550 is 50px from the track's visual left, so 75% along a mirrored inline axis.
    pointerDown(track, 550);
    expect(onChange).toHaveBeenCalledWith(80);
  });

  it('measures from the left edge with no document direction', () => {
    const { onChange, track } = mount();
    stubTrackRect(track, 0, 100);
    pointerDown(track, 20);
    expect(onChange).toHaveBeenCalledWith(20);
  });

  it('drags in the direction the pointer moved: moving toward the visual left RAISES the value', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, track } = mount();
    stubTrackRect(track, 0, 100);
    pointerDown(track, 50);
    expect(onChange).toHaveBeenLastCalledWith(50);
    track.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, clientX: 20, pointerId: 1 })
    );
    expect(onChange).toHaveBeenLastCalledWith(80);
  });

  it('picks the nearest RANGE thumb using mirrored pointer math', () => {
    document.documentElement.setAttribute('dir', 'rtl');
    const { onChange, track } = mountRange();
    stubTrackRect(track, 0, 100);
    // 10px from the visual left is 90 on a mirrored axis, nearest to the upper thumb (80).
    pointerDown(track, 10);
    expect(onChange).toHaveBeenLastCalledWith([20, 90]);
  });
});

describe('slider geometry uses a LOGICAL inline inset', () => {
  it('positions the thumb with inset-inline-start, never a physical left', () => {
    const { thumb } = mount({ value: 40 });
    expect(thumb.style.getPropertyValue('inset-inline-start')).toBe('40%');
    expect(thumb.style.getPropertyValue('left')).toBe('');
  });

  it('positions range fill and both thumbs with inset-inline-start', () => {
    const { el, lower, upper } = mountRange();
    expect(lower.style.getPropertyValue('inset-inline-start')).toBe('20%');
    expect(upper.style.getPropertyValue('inset-inline-start')).toBe('80%');
    const fill = el.querySelector<HTMLElement>('[data-slider-track] > div');
    expect(fill?.style.getPropertyValue('inset-inline-start')).toBe('20%');
    expect(fill?.style.getPropertyValue('left')).toBe('');
  });

  it('positions tick marks with inset-inline-start', () => {
    const { el } = mount({
      marks: [
        { label: 'Low', value: 0 },
        { label: 'High', value: 100 },
      ],
    });
    const marks = Array.from(el.querySelectorAll<HTMLElement>('[data-slider-mark]'));
    expect(marks).toHaveLength(2);
    expect(marks.map((m) => m.style.getPropertyValue('inset-inline-start'))).toEqual([
      '0%',
      '100%',
    ]);
    expect(marks.every((m) => m.style.getPropertyValue('left') === '')).toBe(true);
  });

  it('emits the SAME markup in both directions — the inline inset does the mirroring, not JS', () => {
    const { el: ltr } = mount({ value: 40 });
    const markup = (el: Element): string => el.innerHTML.replaceAll(/sb-slider-\d+/g, 'id');
    const ltrHtml = markup(ltr);
    document.documentElement.setAttribute('dir', 'rtl');
    const { el: rtl } = mount({ value: 40 });
    expect(markup(rtl)).toBe(ltrHtml);
  });
});

describe('slider keyboard decimal steps', () => {
  it('single: ArrowRight at 0.2 with step 0.1 emits 0.3, not float noise', () => {
    const { onChange, thumb } = mount({ max: 1, min: 0, step: 0.1, value: 0.2 });
    key(thumb, 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith(0.3);
  });

  it('range: ArrowRight on the lower thumb at 0.2 with step 0.1 emits 0.3', () => {
    const { lower, onChange } = mountRange({ max: 1, min: 0, step: 0.1, value: [0.2, 0.9] });
    key(lower, 'ArrowRight');
    expect(onChange).toHaveBeenCalledWith([0.3, 0.9]);
  });
});

describe('range slider hover pointermove', () => {
  it('does no layout read while no drag is active', () => {
    const { track } = mountRange();
    const rect = vi.spyOn(track, 'getBoundingClientRect');
    track.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 10 }));
    expect(rect).not.toHaveBeenCalled();
  });
});
