// `radioCardClass()` and `segmentedItemClass()` around the author's own control (ADR-0041 §4, #1207): the
// item looks as it does without one, and all of it answers a press. No element is defined here, so this is
// also the page before its scripts run.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { radioCardClass } from './radio-card.js';
import { segmentedItemClass } from './segmented-control.js';

beforeAll(async () => {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = Promise.withResolvers<Event>();
  sheet.onload = loaded.resolve;
  sheet.onerror = loaded.reject;
  document.head.append(sheet);
  await loaded.promise;
});
afterEach(() => document.body.replaceChildren());

describe.each([
  ['radioCardClass()', radioCardClass(), 'radio'],
  ['segmentedItemClass()', segmentedItemClass(), 'checkbox'],
])('%s around a written control', (_name, classes, type) => {
  const write = (): HTMLElement[] => {
    document.body.innerHTML = ['a', 'b']
      .map(
        (value) =>
          `<zz-item class="${classes}"><label><input type="${type}" name="n" value="${value}">Choice</label></zz-item>`
      )
      .join('');
    return [...document.querySelectorAll<HTMLElement>('zz-item')];
  };

  it('keeps the control out of sight and answers a press at its edge', async () => {
    const [item] = write();
    const input = item!.querySelector('input')!;
    expect(input.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    await userEvent.click(item!, { position: { x: 3, y: 3 } });
    expect(input.checked).toBe(true);
  });

  it('shows which one is chosen', () => {
    const [first, second] = write();
    first!.querySelector('input')!.checked = true;
    const look = (item: HTMLElement): string => {
      const style = getComputedStyle(item);
      return `${style.boxShadow} ${style.fontWeight}`;
    };
    expect(look(first!)).not.toBe(look(second!));
  });
});
