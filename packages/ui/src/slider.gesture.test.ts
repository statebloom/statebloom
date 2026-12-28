// A drag that ends without a `pointerup` on the track: later moves with no button held change nothing. Real
// mouse input; the second finger is in `slider.touch.browser.test.ts`.
import './test-setup.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { loadStyles } from './elements.test.support.js';
import { defineSlider } from './slider.js';

beforeAll(async () => {
  await loadStyles();
  defineSlider();
});
afterEach(() => document.body.replaceChildren());

function mount() {
  const el = Object.assign(document.createElement('sb-slider'), { label: 'Level', value: 0 });
  document.body.append(el);
  const track = el.querySelector<HTMLElement>('[data-slider-track]')!;
  const at = (ratio: number) => {
    const { height, width } = track.getBoundingClientRect();
    return { x: Math.round(width * ratio), y: height / 2 };
  };
  return {
    at,
    /** Press at `from`, move to `to` with the button held and let go there. */
    drag: (from: number, to: number) =>
      userEvent.dragAndDrop(track, track, { sourcePosition: at(from), targetPosition: at(to) }),
    el,
    hover: (ratio: number) => userEvent.hover(track, { position: at(ratio) }),
    track,
  };
}

it.each([
  ['removed and put back', (el: HTMLElement) => (el.remove(), document.body.append(el))],
  [
    'moved to another parent',
    (el: HTMLElement) => {
      const parent = document.createElement('div');
      document.body.append(parent);
      parent.append(el);
    },
  ],
])('a slider %s mid-drag stays where it was', async (_name, move) => {
  const { drag, el, hover } = mount();
  el.addEventListener('pointerdown', () => move(el), { once: true });
  await drag(0.2, 0.6);
  await hover(0.8);
  expect(Math.round(el.value as number)).toBeGreaterThan(15);
  expect(Math.round(el.value as number)).toBeLessThan(25);
  await el.updateComplete;
  expect(el.querySelector('[data-dragging]')).toBeNull();
  // The next drag works.
  await drag(0.3, 0.7);
  expect(el.value).toBeGreaterThan(65);
});

it('a drag whose pointer capture is lost commits what it moved, and ends', async () => {
  const { at, el, hover, track } = mount();
  const beside = document.createElement('p');
  beside.textContent = 'Beside';
  document.body.append(beside);
  const changed = vi.fn();
  el.addEventListener('change', () => changed(el.value));
  track.addEventListener('pointermove', ({ pointerId }) => {
    if (track.hasPointerCapture(pointerId)) track.releasePointerCapture(pointerId);
  });
  let atLoss: unknown;
  track.addEventListener('lostpointercapture', () => (atLoss = el.value), { once: true });
  // The button is let go where the track does not hear it.
  await userEvent.dragAndDrop(track, beside, { sourcePosition: at(0.2) });
  await hover(0.9);
  expect(atLoss).toBeGreaterThan(0);
  expect(el.value).toBe(atLoss);
  expect(changed).toHaveBeenCalledExactlyOnceWith(atLoss);
});
