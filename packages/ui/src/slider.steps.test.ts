// Every value a user can choose is on a step counted from `min`, whichever way it is chosen. Real input.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { loadStyles } from './elements.test.support.js';
import { defineSlider, type SliderElement } from './slider.js';
import { pressKeys } from './user-input.test.support.js';

beforeAll(async () => {
  await loadStyles();
  defineSlider();
});
afterEach(() => document.body.replaceChildren());

function mount(options: Partial<SliderElement>) {
  const el = Object.assign(document.createElement('sb-slider'), {
    label: 'Level',
    max: 11,
    min: 0,
    step: 3,
    ...options,
  });
  document.body.append(el);
  const heard: unknown[] = [];
  el.addEventListener('input', () => heard.push(el.value));
  const track = el.querySelector<HTMLElement>('[data-slider-track]')!;
  const press = (ratio: number): Promise<void> => {
    const { height, width } = track.getBoundingClientRect();
    const x = Math.min(width - 1, Math.max(1, width * ratio));
    return userEvent.click(track, { position: { x, y: height / 2 } });
  };
  return { el, heard, press, thumbs: el.querySelectorAll<HTMLElement>('[role="slider"]') };
}

describe('a `max` between two steps', () => {
  it('pointer and keys reach the same last step', async () => {
    const { el, heard, press } = mount({ value: 0 });
    await press(1);
    expect(el.value).toBe(9);
    await pressKeys('{ArrowRight}{ArrowUp}{PageUp}{End}');
    expect(heard).toEqual([9]);
    await pressKeys('{Home}{End}');
    await pressKeys('{Home}{PageUp}');
    await pressKeys('{Home}{Shift>}{ArrowRight}{/Shift}');
    await pressKeys('{Home}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(heard).toEqual([9, 0, 9, 0, 9, 0, 9, 0, 3, 6, 9]);
  });

  it('holds for both thumbs of a range', async () => {
    const { el, heard, press, thumbs } = mount({ mode: 'range' });
    // The default is the whole range, which code gives and not the user.
    expect(el.value).toEqual([0, 11]);
    thumbs[0]!.focus();
    await pressKeys('{End}');
    expect(el.value).toEqual([9, 11]);
    await pressKeys('{Home}');
    thumbs[1]!.focus();
    await pressKeys('{ArrowLeft}{ArrowLeft}');
    await press(1);
    expect(heard).toEqual([
      [9, 11],
      [0, 11],
      [0, 9],
      [0, 6],
      [0, 9],
    ]);
  });
});

it('a key leaves a value between two steps for the next one', async () => {
  const { el, heard, thumbs } = mount({ value: 5 });
  thumbs[0]!.focus();
  await pressKeys('{ArrowRight}');
  el.value = 5;
  await pressKeys('{ArrowLeft}');
  expect(heard).toEqual([6, 3]);
});

it('a thumb stays where it is when no step is left between it and the other one', async () => {
  const { el, heard, thumbs } = mount({ mode: 'range', value: [10, 11] });
  thumbs[1]!.focus();
  await pressKeys('{Home}{ArrowLeft}{End}{ArrowRight}');
  expect(el.value).toEqual([10, 11]);
  expect(heard).toEqual([]);
});
