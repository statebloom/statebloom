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
  host.innerHTML = `<sb-toggle-group aria-label="Range" class="${segmentedControlClass()}" value="week">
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

/** The color of the line inside the edge that `style` draws, or `undefined` without one. */
const lineIn = (style: CSSStyleDeclaration): string | undefined =>
  /([a-z]+\([^()]*\)) 0px 0px 0px 1px inset/.exec(style.boxShadow)?.[1];

const lineOf = (segment: Element): string | undefined => lineIn(getComputedStyle(segment));

/** The pill of `track`, which draws the fill and the line of the one pressed segment. */
const pillOf = (track: Element): CSSStyleDeclaration => getComputedStyle(track, '::before');

/** Waits for the pill to be where `segment` is, since it slides there. */
async function expectPillOn(track: Element, segment: HTMLElement): Promise<void> {
  await expect
    .poll(() => {
      const { top, left, width, height } = pillOf(track);
      return [top, left, width, height].map((length) => Math.round(Number.parseFloat(length)));
    })
    .toEqual(
      [segment.offsetTop, segment.offsetLeft, segment.offsetWidth, segment.offsetHeight].map(
        Math.round
      )
    );
}

it.each(THEMES)(
  'the pressed segment has a line of 3:1 against what is beside it, %s',
  async (theme) => {
    const { segments, track } = mount(theme);
    await expectPillOn(track, segments[1]!);
    const line = lineIn(pillOf(track));
    expect(line).toBeDefined();
    expect(contrast(line!, pillOf(track).backgroundColor)).toBeGreaterThanOrEqual(3);
    expect(contrast(line!, getComputedStyle(track).backgroundColor)).toBeGreaterThanOrEqual(3);
    // The segments draw nothing of their own.
    for (const segment of segments) {
      expect(lineOf(segment)).toBeUndefined();
      expect(getComputedStyle(segment).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    }
  }
);

it('the pill follows the choice, stays under the focus ring and moves nothing', async () => {
  const { segments, track } = mount('light');
  const [, week, month] = segments;
  const height = track.getBoundingClientRect().height;
  week!.focus();
  await userEvent.keyboard('{ArrowRight}{Enter}');

  await expect.element(page.getByRole('button', { name: 'month', pressed: true })).toHaveFocus();
  expect(getComputedStyle(month!).boxShadow).toMatch(/0px 0px 0px 4px/);
  await expectPillOn(track, month!);
  expect(track.getBoundingClientRect().height).toBe(height);
});

it('the pill is on the pressed segment right to left, wrapped and after a resize', async () => {
  const { segments, track } = mount('light');
  track.dir = 'rtl';
  await expectPillOn(track, segments[1]!);
  track.style.width = `${segments[0]!.offsetWidth + 12}px`;
  expect(segments[1]!.offsetTop).toBeGreaterThan(segments[0]!.offsetTop);
  await expectPillOn(track, segments[1]!);
});

// Firefox positions by an anchor and does not animate `anchor()`.
it.skipIf(navigator.userAgent.includes('Firefox'))(
  'the pill slides to the next choice',
  async () => {
    const { segments, track } = mount('light');
    await expectPillOn(track, segments[1]!);
    segments[2]!.click();
    await expect
      .poll(() =>
        track
          .getAnimations({ subtree: true })
          .map((animation) => (animation as CSSTransition).transitionProperty)
      )
      .toContain('left');
  }
);

it('two pressed segments each draw their own mark and there is no pill', () => {
  const host = document.createElement('div');
  host.innerHTML = `<sb-toggle-group multiple aria-label="Style" class="${segmentedControlClass()}" value="bold,italic">
    ${['bold', 'italic'].map((value) => `<sb-toggle class="${segmentedItemClass()}" value="${value}">${value}</sb-toggle>`).join('')}
  </sb-toggle-group>`;
  document.body.append(host);
  // Without an anchor the pill has no size, so it paints nothing.
  expect(pillOf(host.firstElementChild!).width).toBe('0px');
  for (const segment of host.querySelectorAll('sb-toggle')) expect(lineOf(segment)).toBeDefined();
});
