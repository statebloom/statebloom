// The calendar in an open shadow root, where the document sees only the host as the target of an event and
// as the focused element. Driven with real input.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { mountPicker } from './date-picker.test.support.js';
import { taskEnd } from './declared.test.support.js';
import { pressKeys } from './user-input.test.support.js';

beforeAll(() => defineDatePicker());
afterEach(() => document.body.replaceChildren());

/** A picker with a button before it, in the shadow root of a new element in `parent`. */
function mount(parent: ParentNode): {
  before: HTMLButtonElement;
  el: DatePickerElement;
  root: ShadowRoot;
} {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  const section = document.createElement('section');
  const before = document.createElement('button');
  before.textContent = 'Before';
  section.append(before);
  root.append(section);
  parent.append(host);
  const el = mountPicker({ label: 'Due', locale: 'en-US', value: '2026-06-10' }, section);
  return { before, el, root };
}
const dialog = (el: DatePickerElement) =>
  el.querySelector<HTMLElement>('[data-date-picker-dialog]');
async function open(el: DatePickerElement): Promise<void> {
  await userEvent.click(el.querySelector('[data-date-picker-trigger]')!);
  await taskEnd();
  expect(dialog(el)).not.toBeNull();
}

describe.each([
  ['a shadow root', () => mount(document.body)],
  ['a nested shadow root', () => mount(mount(document.body).root)],
])('the calendar in %s', (_name, mounted) => {
  it('takes a mouse press on a day and on a month button', async () => {
    const { el, root } = mounted();
    await open(el);
    await userEvent.click(el.querySelector('[data-date-picker-next-month]')!);
    expect(dialog(el)?.querySelector('h2')?.textContent?.trim()).toBe('July 2026');
    await userEvent.click(el.querySelector('[data-date="2026-07-15"]')!);
    expect(el.value).toBe('2026-07-15');
    expect(dialog(el)).toBeNull();
    expect(root.activeElement).toBe(el.querySelector('[data-date-picker-trigger]'));
  });

  it('closes on Escape', async () => {
    const { el, root } = mounted();
    await open(el);
    await pressKeys('{Escape}');
    expect(dialog(el)).toBeNull();
    expect(root.activeElement).toBe(el.querySelector('[data-date-picker-trigger]'));
  });

  it('moves through its controls with Tab and Shift+Tab', async () => {
    const { el, root } = mounted();
    await open(el);
    const stops = [...dialog(el)!.querySelectorAll('button, [tabindex="0"]')];
    let at = stops.indexOf(root.activeElement!);
    expect(at).toBeGreaterThan(0);
    for (let press = 0; press < stops.length; press += 1) {
      await pressKeys('{Tab}');
      at = (at + 1) % stops.length;
      expect(root.activeElement).toBe(stops[at]);
    }
    await pressKeys('{Shift>}{Tab}{/Shift}');
    expect(root.activeElement).toBe(stops.at(at - 1));
  });

  it('closes on a press beside it in the same root', async () => {
    const { before, el } = mounted();
    await open(el);
    await userEvent.click(before);
    expect(dialog(el)).toBeNull();
  });

  it('leaves Escape to an unrelated control, in the same root and outside it', async () => {
    const { before, el, root } = mounted();
    const outside = document.createElement('button');
    outside.textContent = 'Outside';
    document.body.prepend(outside);
    for (const control of [before, outside]) {
      await open(el);
      // From nothing focused, so that no `focusout` tells the picker where focus goes.
      (root.activeElement as HTMLElement).blur();
      control.focus();
      await pressKeys('{Escape}');
      expect(dialog(el)).not.toBeNull();
      await userEvent.click(control);
      expect(dialog(el)).toBeNull();
    }
  });

  it('stays open when a press on its text gives focus to an element around the host', async () => {
    const main = document.createElement('main');
    main.tabIndex = -1;
    document.body.append(main);
    const { el, root } = mounted();
    main.append(main.nextElementSibling!);
    await open(el);
    await userEvent.click(dialog(el)!.querySelector('h2')!);
    expect(document.activeElement).toBe(main);
    expect(dialog(el)).not.toBeNull();
    await pressKeys('{Tab}');
    expect(root.activeElement).toBe(dialog(el)!.querySelector('button'));
    await userEvent.click(dialog(el)!.querySelector('h2')!);
    await pressKeys('{Escape}');
    expect(dialog(el)).toBeNull();
  });
});
