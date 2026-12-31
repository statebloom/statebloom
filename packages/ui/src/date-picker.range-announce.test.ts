// A committed range is spoken by the picker itself through the shared announcer. The dialog's own
// live region leaves the document when the dialog closes on commit, so without this a screen-reader
// user hears nothing from the picker (#49). The announcer is mocked so each commit route is
// asserted on the exact sentence it hands over.
import './test-setup.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Announcer from '@statebloom/view/announcer';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';

const { announce } = vi.hoisted(() => ({ announce: vi.fn() }));
vi.mock('@statebloom/view/announcer', async (importOriginal) => ({
  ...(await importOriginal<typeof Announcer>()),
  announce,
}));

beforeAll(() => {
  defineDatePicker();
  // The month a value-less picker opens on is today's; pin it so the day cells below stay addressable.
  vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z'), toFake: ['Date'] });
});

afterAll(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  announce.mockClear();
});

afterEach(() => {
  document.body.replaceChildren();
});

function mountRange(overrides: PickerOptions = {}): DatePickerElement {
  const el = mountPicker({
    label: 'Reporting window',
    locale: 'en-US',
    mode: 'range',
    value: ['', ''],
    ...overrides,
  });
  return el;
}

const day = (el: DatePickerElement, date: string): HTMLElement => {
  const cell = el.querySelector<HTMLElement>(`[data-date-picker-day][data-date="${date}"]`);
  if (!cell) throw new Error(`day cell ${date} not rendered`);
  return cell;
};

const open = async (el: DatePickerElement): Promise<Promise<void>> => {
  el.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')?.click();
  await taskEnd();
  return taskEnd();
};

/** The one announcement of a commit that closed the dialog. */
const spoken = (): Promise<void> => expect.poll(() => announce.mock.calls.length).toBe(1);

describe('range commit announcement', () => {
  // Announced in the same moment as focus returns to the trigger, VoiceOver drops it (#456).
  it('announces a calendar range half a second after focus is back on the trigger', async () => {
    const el = mountRange();
    await open(el);
    day(el, '2026-06-20').click();
    await taskEnd();
    day(el, '2026-06-24').click();
    await taskEnd();
    const trigger = el.querySelector('[data-date-picker-trigger]');
    expect(document.activeElement).toBe(trigger);
    const from = performance.now();
    expect(announce).not.toHaveBeenCalled();
    await expect.poll(() => announce.mock.calls.length).toBe(1);
    expect(performance.now() - from).toBeGreaterThan(400);
  });

  it('announces the range once when the second calendar day is picked', async () => {
    const el = mountRange();
    await open(el);
    day(el, '2026-06-20').click();
    await taskEnd();
    expect(announce).not.toHaveBeenCalled(); // one endpoint is not a range yet
    day(el, '2026-06-24').click();
    await taskEnd();

    await spoken();
    expect(announce).toHaveBeenCalledWith(
      'Selected range: Saturday, June 20, 2026 to Wednesday, June 24, 2026'
    );
    expect(el.querySelector('[data-date-picker-dialog]')).toBeNull(); // the dialog's own region is gone
  });

  it('announces the swapped, ascending range for a reversed pick', async () => {
    const el = mountRange();
    await open(el);
    day(el, '2026-06-24').click();
    await taskEnd();
    day(el, '2026-06-20').click();
    await taskEnd();
    await spoken();
    expect(announce).toHaveBeenCalledWith(
      'Selected range: Saturday, June 20, 2026 to Wednesday, June 24, 2026'
    );
  });

  it('announces a preset', async () => {
    const el = mountRange();
    await open(el);
    el.querySelector<HTMLButtonElement>('[data-date-picker-preset]')?.click();
    await taskEnd();
    await spoken();
    expect(announce.mock.calls[0]?.[0]).toMatch(/^Selected range: /);
  });

  it('announces a typed range, which never opens the dialog', async () => {
    const el = mountRange({ textEntry: true });
    const start = el.querySelector<HTMLInputElement>('[data-date-picker-input-start]')!;
    const end = el.querySelector<HTMLInputElement>('[data-date-picker-input-end]')!;
    for (const [input, text] of [
      [start, '2026-06-20'],
      [end, '2026-06-26'],
    ] as const) {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await taskEnd();
    }
    end.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
    );
    await taskEnd();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(
      'Selected range: Saturday, June 20, 2026 to Friday, June 26, 2026'
    );
  });

  it('uses the rangeSelected message with the locale-formatted endpoints', async () => {
    const el = mountRange({ locale: 'de-DE' });
    el.messages = { rangeSelected: (start, end) => `Zeitraum ${start} bis ${end}` };
    await open(el);
    day(el, '2026-06-20').click();
    await taskEnd();
    day(el, '2026-06-24').click();
    await taskEnd();
    await spoken();
    expect(announce).toHaveBeenCalledWith(
      'Zeitraum Samstag, 20. Juni 2026 bis Mittwoch, 24. Juni 2026'
    );
  });
});
