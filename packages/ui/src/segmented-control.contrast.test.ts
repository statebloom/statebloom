// The mark of the pressed segment as each engine computes it, in every theme the package ships: the state
// must not rest on the weight of the text (#534, WCAG 1.4.11).
import './test-setup.js';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { defineToggleGroup } from '@statebloom/view/primitives';
import { segmentedControlClass, segmentedItemClass } from './segmented-control.js';

const THEMES = [
  'light',
  'dark',
  'high-contrast',
  'dark-high-contrast',
  'latte',
  'frappe',
  'macchiato',
  'mocha',
];

const sheets: HTMLLinkElement[] = [];

beforeAll(async () => {
  defineToggleGroup();
  for (const file of ['../styles.css', '../themes/catppuccin.css']) {
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = new URL(file, import.meta.url).href;
    const loaded = Promise.withResolvers<Event>();
    sheet.onload = loaded.resolve;
    sheet.onerror = loaded.reject;
    document.head.append(sheet);
    sheets.push(sheet);
    await loaded.promise;
  }
});
afterAll(() => {
  for (const sheet of sheets) sheet.remove();
});
afterEach(() => document.body.replaceChildren());

function mount(theme: string): { segments: HTMLElement[]; track: HTMLElement } {
  const host = document.createElement('div');
  host.dataset.theme = theme;
  host.innerHTML = `<sb-toggle-group aria-label="Range" class="${segmentedControlClass()}" type="single" value="week">
    ${['day', 'week', 'month'].map((value) => `<sb-toggle class="${segmentedItemClass()}" value="${value}">${value}</sb-toggle>`).join('')}
  </sb-toggle-group>`;
  document.body.append(host);
  return {
    segments: [...host.querySelectorAll<HTMLElement>('sb-toggle')],
    track: host.querySelector<HTMLElement>('sb-toggle-group')!,
  };
}

/** The relative luminance of a CSS colour as the engine paints it. */
function luminance(color: string): number {
  const context = new OffscreenCanvas(1, 1).getContext('2d')!;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
  expect(alpha, color).toBe(255);
  const [red, green, blue] = [r!, g!, b!]
    .map((channel) => channel / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

function contrast(x: string, y: string): number {
  const [darker, lighter] = [luminance(x), luminance(y)].sort((p, q) => p - q);
  return (lighter! + 0.05) / (darker! + 0.05);
}

/** The color of the line inside the edge of `segment`, or `undefined` without one. */
const lineOf = (segment: Element): string | undefined =>
  /([a-z]+\([^()]*\)) 0px 0px 0px 1px inset/.exec(getComputedStyle(segment).boxShadow)?.[1];

it.each(THEMES)('the pressed segment has a line of 3:1 against what is beside it, %s', (theme) => {
  const { segments, track } = mount(theme);
  const [day, week, month] = segments;
  const line = lineOf(week!);
  expect(line).toBeDefined();
  expect(contrast(line!, getComputedStyle(week!).backgroundColor)).toBeGreaterThanOrEqual(3);
  expect(contrast(line!, getComputedStyle(track).backgroundColor)).toBeGreaterThanOrEqual(3);
  // The others are bare track.
  for (const other of [day!, month!]) {
    expect(lineOf(other)).toBeUndefined();
    expect(getComputedStyle(other).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  }
});

it('the line follows the choice, stays under the focus ring and moves nothing', async () => {
  const { segments, track } = mount('light');
  const [, week, month] = segments;
  const height = track.getBoundingClientRect().height;
  week!.focus();
  await userEvent.keyboard('{ArrowRight}{Enter}');

  await expect.element(page.getByRole('button', { name: 'month', pressed: true })).toHaveFocus();
  expect(getComputedStyle(month!).boxShadow).toMatch(/0px 0px 0px 4px/);
  expect(lineOf(month!)).toBeDefined();
  expect(lineOf(week!)).toBeUndefined();
  expect(track.getBoundingClientRect().height).toBe(height);
});
