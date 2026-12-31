// The first press after a drag of selected text. WebKit on macOS announces it with a `pointermove` in place
// of a `pointerdown` (#1041), so there the input below takes that path; elsewhere it is an ordinary press.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { loadStyles } from './elements.test.support.js';
import { defineDatePicker } from './date-picker.js';
import { defineNumberInput } from './number-input.js';
import { defineSlider } from './slider.js';

beforeAll(async () => {
  await loadStyles();
  defineDatePicker();
  defineNumberInput();
  defineSlider();
});
afterEach(async () => {
  document.body.replaceChildren();
  // A text drag leaves WebKit's button down until the next press, and the page serves the next test
  // files too: the first press of one of them would arrive as a `pointermove` (#1078).
  await userEvent.click(document.documentElement, { force: true, position: { x: 5, y: 5 } });
});

const inside = <E extends HTMLElement>(host: Element, selector: string): E =>
  host.querySelector<E>(selector)!;

type Configured = HTMLElement & { updateComplete: Promise<unknown>; value: unknown };

/** `<tag>` between a text to drag and a button. */
async function mount(tag: string, options: object) {
  const [text, button] = [document.createElement('p'), document.createElement('button')];
  text.textContent = 'Some text to drag';
  text.style.cssText = 'font-size:30px;width:300px';
  button.textContent = 'Save';
  button.style.marginTop = '300px';
  const el = Object.assign(document.createElement(tag), options) as Configured;
  document.body.append(text, el, button);
  await el.updateComplete;
  const heard: Array<[type: string, value: unknown]> = [];
  for (const type of ['input', 'change']) {
    el.addEventListener(type, () => heard.push([type, el.value]));
  }
  return { button, el, heard, text };
}

/** Drags the selected text of `source` onto `target`. WebKit on macOS does that only when the press on the
 * text is held, so this blocks the page during it. */
async function dragText(source: Element, target: Element): Promise<void> {
  if (source.localName === 'input') (source as HTMLInputElement).select();
  else getSelection()!.selectAllChildren(source);
  const hold = (): void => {
    const end = performance.now() + 400;
    while (performance.now() < end);
  };
  addEventListener('pointerdown', hold, { capture: true, once: true });
  await userEvent.dragAndDrop(source, target);
}

describe('the first press after a drag of selected text', () => {
  it('on a slider moves the thumb, and the drag goes on from there', async () => {
    const { button, el, heard, text } = await mount('sb-slider', { label: 'Level', value: 0 });
    const track = inside(el, '[data-slider-track]');
    const { height, width } = track.getBoundingClientRect();
    const at = (ratio: number) => ({ x: Math.round(width * ratio), y: height / 2 });
    await dragText(text, button);

    await userEvent.click(track, { position: at(0.3) });
    expect(heard.map(([type]) => type)).toEqual(['input', 'change']);
    expect(el.value).toBeGreaterThan(25);
    expect(el.value).toBeLessThan(35);
    expect(document.activeElement?.getAttribute('role')).toBe('slider');

    await dragText(text, button);
    await userEvent.dragAndDrop(track, track, { sourcePosition: at(0.3), targetPosition: at(0.7) });
    expect(el.value).toBeGreaterThan(65);
    expect(heard.filter(([type]) => type === 'change')).toHaveLength(2);
    const settled = el.value;
    await userEvent.hover(track, { position: at(0.1) });
    expect(el.value).toBe(settled);
  });

  it('outside an open date picker closes it', async () => {
    const { button, el, text } = await mount('sb-date-picker', { label: 'Due' });
    await dragText(text, button);
    const trigger = inside(el, 'button[aria-haspopup="dialog"]');
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('true'));

    await userEvent.click(text);
    await vi.waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
  });

  it('on a step button steps once and focuses the field', async () => {
    const { button, el, heard, text } = await mount('sb-number-input', {
      label: 'Seats',
      value: 2,
    });
    await dragText(text, button);
    await userEvent.click(inside(el, '[data-number-step="1"]'));
    expect(heard).toEqual([
      ['input', 3],
      ['change', 3],
    ]);
    expect(document.activeElement).toBe(inside(el, 'input'));
  });

  it('on a button below a field gets its click: the message of the field waits for it', async () => {
    const { button, el, text } = await mount('sb-number-input', { label: 'Seats' });
    button.style.marginTop = '0';
    button.style.display = 'block';
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    await dragText(text, button);
    const field = inside<HTMLInputElement>(el, 'input');
    field.focus();
    await userEvent.keyboard('1x');
    await userEvent.click(button);
    expect(clicked).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
  });

  it('a drag of the text of a field does not hold back the message of the field', async () => {
    const { button, el } = await mount('sb-number-input', { label: 'Seats' });
    const field = inside<HTMLInputElement>(el, 'input');
    field.focus();
    await userEvent.keyboard('1x2x3x');
    await dragText(field, button);
    field.focus();
    field.blur();
    await vi.waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
  });
});
