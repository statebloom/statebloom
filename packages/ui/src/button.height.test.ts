// The four `button()` variants at one size, with the checked-in stylesheet: a mixed row (Cancel
// beside Save) lines up.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { render } from '@statebloom/view';
import { button, type ButtonSize, type ButtonVariant } from './button.js';

const variants: readonly ButtonVariant[] = ['primary', 'outline', 'ghost', 'subtle'];

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = new Promise((resolve, reject) => {
    sheet.addEventListener('load', resolve);
    sheet.addEventListener('error', reject);
  });
  document.head.append(sheet);
  await loaded;
});
afterEach(() => document.body.replaceChildren());

describe('button height', () => {
  it.each<[ButtonSize, number]>([
    ['sm', 32],
    ['md', 40],
    ['lg', 48],
  ])('every variant at size %s is %ipx tall', (size, height) => {
    const heights = variants.map((variant) => {
      const host = document.createElement('div');
      document.body.append(host);
      render(button({ size, variant }, 'Save'), host);
      return [variant, host.querySelector('button')!.getBoundingClientRect().height];
    });
    expect(heights).toEqual(variants.map((variant) => [variant, height]));
  });
});
