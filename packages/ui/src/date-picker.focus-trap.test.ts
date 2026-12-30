// The calendar dialog's focus trap moves focus itself on every Tab and Shift+Tab, so containment
// does not depend on which controls the browser's own Tab visits (#232: with macOS keyboard
// navigation off, Safari's Tab skips the month, preset and Clear buttons and left the calendar for
// the next text field). jsdom has no sequential focus navigation, so whatever focus does after a
// dispatched Tab, the picker did it. `date-picker.focus.browser.test.ts` drives real key presses.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineDialog, type DialogElement } from '@statebloom/view/overlays';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker } from './date-picker.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  document.body.replaceChildren();
});

async function tab(init: KeyboardEventInit = {}): Promise<boolean> {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Tab',
    ...init,
  });
  target.dispatchEvent(event);
  await taskEnd();
  return event.defaultPrevented;
}

const dialogOf = (el: Element): HTMLElement =>
  el.querySelector<HTMLElement>('[data-date-picker-dialog]')!;

function picker(parent: Element = document.body): DatePickerElement {
  const el = mountPicker({ label: 'Report period', mode: 'range', value: ['', ''] }, parent);
  return el;
}

async function open(el: DatePickerElement): Promise<HTMLElement[]> {
  el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')!.click();
  await taskEnd();
  const dialog = dialogOf(el);
  expect(dialog).not.toBeNull();
  return Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]'));
}

describe('DatePickerElement focus trap', () => {
  it('claims every Tab inside the calendar and cycles its controls without leaving', async () => {
    const before = document.createElement('input');
    document.body.append(before);
    const el = picker();
    document.body.append(document.createElement('input'));
    const stops = await open(el);
    expect(stops.length).toBeGreaterThan(2);
    stops[0]!.focus();
    for (let turn = 0; turn < 2 * stops.length; turn++) {
      expect(await tab()).toBe(true);
      expect(document.activeElement).toBe(stops[(turn + 1) % stops.length]);
    }
    for (let turn = 0; turn < stops.length; turn++) {
      expect(await tab({ shiftKey: true })).toBe(true);
      expect(document.activeElement).toBe(stops.at(-1 - (turn % stops.length)));
    }
    expect(dialogOf(el)).not.toBeNull();
  });

  it('handles Option+Tab (Alt) like Tab and leaves Ctrl+Tab and Cmd+Tab to the browser', async () => {
    const el = picker();
    const stops = await open(el);
    stops.at(-1)!.focus();
    expect(await tab({ altKey: true })).toBe(true);
    expect(document.activeElement).toBe(stops[0]);
    expect(await tab({ ctrlKey: true })).toBe(false);
    expect(await tab({ metaKey: true })).toBe(false);
    expect(document.activeElement).toBe(stops[0]);
  });

  it('enters the calendar on a Tab pressed with nothing focused', async () => {
    const el = picker();
    const stops = await open(el);
    (document.activeElement as HTMLElement | null)?.blur();
    expect(await tab()).toBe(true);
    expect(document.activeElement).toBe(stops[0]);
  });

  it("keeps the calendar trap ahead of an enclosing modal dialog's trap", async () => {
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
    }
    defineDialog('sb-dialog');
    const content = document.createElement('div');
    const overlay = document.createElement('sb-dialog') as DialogElement;
    Object.assign(overlay, { body: content, heading: 'Move task', open: true });
    document.body.append(overlay);
    const el = picker(content);
    const stops = await open(el);
    stops.at(-1)!.focus();
    expect(await tab()).toBe(true);
    // The overlay's own trap would have moved on past the calendar, closing it.
    expect(document.activeElement).toBe(stops[0]);
    expect(dialogOf(el)).not.toBeNull();
  });
});
