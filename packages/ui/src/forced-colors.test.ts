// State and extent that forced colors must not erase, with the checked-in stylesheet: the slider's
// track and filled range, and the indeterminate checkbox's dash. Chromium only: forced colors are
// emulated over CDP, which only Chromium offers in Browser Mode.
import './test-setup.js';
import type {} from '@vitest/browser-playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cdp, page, server } from 'vitest/browser';
import { defineCheckbox } from './checkbox.js';
import { defineSlider, type SliderElement } from './slider.js';

const emulate = (value: 'active' | ''): Promise<unknown> =>
  cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value }] });

const shot = async (element: Element): Promise<string> => {
  for (const animation of document.getAnimations()) animation.finish();
  return page.screenshot({
    base64: true,
    element,
    save: false,
  }) as Promise<unknown> as Promise<string>;
};

/** Whether `part` paints any pixel of `within`. */
const isPainted = async (part: HTMLElement, within: Element): Promise<boolean> => {
  const shown = await shot(within);
  part.style.visibility = 'hidden';
  const hidden = await shot(within);
  part.style.visibility = '';
  return shown !== hidden;
};

describe.skipIf(server.browser !== 'chromium')('forced colors', () => {
  beforeAll(async () => {
    defineCheckbox();
    defineSlider();
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = new URL('../styles.css', import.meta.url).href;
    const { promise: loaded, resolve, reject } = Promise.withResolvers<Event>();
    sheet.addEventListener('load', resolve);
    sheet.addEventListener('error', reject);
    document.head.append(sheet);
    await loaded;
    await emulate('active');
  });
  afterAll(() => emulate(''));
  afterEach(() => document.body.replaceChildren());

  it('paints the indeterminate checkbox dash', async () => {
    expect(matchMedia('(forced-colors: active)').matches).toBe(true);
    const element = Object.assign(document.createElement('sb-checkbox'), {
      indeterminate: true,
      label: 'Select all',
    });
    document.body.append(element);
    const box = element.querySelector('button')!;
    expect(await isPainted(box.querySelector('span')!, box)).toBe(true);
  });

  it('paints the marks of a checkbox the author wrote', async () => {
    document.body.innerHTML = `<sb-checkbox><input type="checkbox" aria-label="A" checked></sb-checkbox>`;
    const input = document.querySelector('input')!;
    const checked = await shot(input);
    input.indeterminate = true;
    const mixed = await shot(input);
    Object.assign(input, { checked: false, indeterminate: false });
    const empty = await shot(input);
    expect(new Set([checked, mixed, empty]).size).toBe(3);
  });

  it('outlines the slider track and paints its filled range', async () => {
    const element = document.createElement('sb-slider') as SliderElement;
    element.style.display = 'block';
    element.style.width = '200px';
    element.style.padding = '16px';
    element.configuration = {
      ariaLabel: 'Volume',
      min: 0,
      max: 100,
      value: 60,
      onChange: () => {},
    };
    document.body.append(element);
    const track = element.querySelector<HTMLElement>('[data-slider-track]')!;

    const probe = document.createElement('span');
    probe.style.color = 'CanvasText';
    document.body.append(probe);
    const style = getComputedStyle(track);
    expect(style.outlineStyle).toBe('solid');
    expect(style.outlineWidth).toBe('1px');
    expect(style.outlineColor).toBe(getComputedStyle(probe).color);

    expect(await isPainted(track.firstElementChild as HTMLElement, track)).toBe(true);
  });
});
