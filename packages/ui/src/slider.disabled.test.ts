// Slider: setting `disabled` mid-drag ends the drag; later pointermoves commit nothing, for
// single and range sliders. The DatePicker counterpart lives in `date-picker.disabled.test.ts`.
import './test-setup.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { defineSlider, type SliderElement } from './slider.js';

beforeAll(() => defineSlider());

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function stubTrackRect(track: HTMLElement): void {
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
    bottom: 0,
    height: 0,
    left: 0,
    right: 100,
    top: 0,
    toJSON: () => ({}),
    width: 100,
    x: 0,
    y: 0,
  } as DOMRect);
}

function pointer(track: HTMLElement, type: string, clientX: number): void {
  track.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, pointerId: 1 }));
}

it.each<[string, Partial<SliderElement>]>([
  ['single', { value: 40 }],
  ['range', { mode: 'range', value: [20, 60] }],
])('%s: a slider disabled mid-drag ignores the rest of the gesture', async (_mode, options) => {
  const el = Object.assign(document.createElement('sb-slider'), { label: 'L', ...options });
  document.body.append(el);
  const moved = vi.fn();
  el.addEventListener('input', moved);
  const track = el.querySelector<HTMLElement>('[data-slider-track]')!;
  stubTrackRect(track);
  pointer(track, 'pointerdown', 40);
  pointer(track, 'pointermove', 50);
  expect(moved).toHaveBeenCalled(); // control: the drag works until then
  moved.mockClear();
  el.disabled = true;
  pointer(track, 'pointermove', 80);
  pointer(track, 'pointerup', 80);
  expect(moved).not.toHaveBeenCalled();
  await el.updateComplete;
  expect(el.querySelector('[data-dragging]')).toBeNull();
});
