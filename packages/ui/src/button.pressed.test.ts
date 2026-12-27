// A toggle `button()` (`aria-pressed`) with the checked-in stylesheet: pressed looks different from
// unpressed in every variant, without changing size or losing the focus ring.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from '@statebloom/view/view';
import { button, type ButtonVariant } from './button.js';
import { tab } from './tab.test.support.js';

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const { promise: loaded, resolve, reject } = Promise.withResolvers<Event>();
  sheet.addEventListener('load', resolve);
  sheet.addEventListener('error', reject);
  document.head.append(sheet);
  await loaded;
});
afterEach(() => document.body.replaceChildren());

// The frame is a border, not a colour or a shadow, so it is also there under forced colors.
const frame = (element: Element): string => {
  const style = getComputedStyle(element, '::after');
  return style.content === 'none' ? 'none' : `${style.borderTopStyle} ${style.borderTopWidth}`;
};

describe('toggle button', () => {
  it.each<ButtonVariant>(['primary', 'outline', 'ghost', 'subtle'])(
    '%s shows a frame only while pressed, at the same size',
    async (variant) => {
      const host = document.createElement('div');
      document.body.append(host);
      let pressed = false;
      const draw = (): void => {
        render(
          button(
            {
              variant,
              attrs: { 'aria-pressed': pressed },
              onClick: () => {
                pressed = !pressed;
                draw();
              },
            },
            'Offline'
          ),
          host
        );
      };
      draw();
      const element = host.querySelector('button')!;
      const { width, height } = element.getBoundingClientRect();
      expect(frame(element)).toBe('none');

      await userEvent.click(element);
      expect(frame(element)).toBe('solid 2px');
      expect(element.getBoundingClientRect()).toMatchObject({ width, height });

      await userEvent.click(element);
      expect(frame(element)).toBe('none');
    }
  );

  it('keeps the focus ring while pressed', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    render(button({ attrs: { 'aria-pressed': true } }, 'Offline'), host);
    const element = host.querySelector('button')!;
    await tab();
    expect(document.activeElement).toBe(element);
    await expect.poll(() => getComputedStyle(element).boxShadow).not.toBe('none');
    expect(frame(element)).toBe('solid 2px');
  });
});
