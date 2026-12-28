// The date picker's locale behaviour: the week start follows the configured locale (the runtime
// default locale is in `date-picker.default-locale.test.ts`), typed dates are read in the order the locale writes them and
// in any Unicode decimal digits, a `parse` hook replaces that reading, and the out-of-range message
// can be a function of the locale-formatted bounds.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineDatePicker, type DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import { mountPicker, type PickerOptions } from './date-picker.test.support.js';

beforeAll(() => {
  defineDatePicker();
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mountSingle(overrides: PickerOptions = {}): {
  el: DatePickerElement;
  input: HTMLInputElement | null;
  onChange: ReturnType<typeof vi.fn>;
} {
  const onChange = vi.fn();
  const el = mountPicker({ label: 'Delivery date', onChange, ...overrides });
  return { el, input: el.querySelector<HTMLInputElement>('[data-dp-input]'), onChange };
}

async function typeAndEnter(input: HTMLInputElement | null, text: string): Promise<void> {
  if (!input) throw new Error('text-entry input not rendered');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await taskEnd();
  input.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
  );
  await taskEnd();
}

const openCalendar = async (el: DatePickerElement): Promise<void> => {
  el.querySelector<HTMLButtonElement>('[data-dp-trigger]')?.click();
  await taskEnd();
};

const firstCell = (el: DatePickerElement): string | undefined =>
  el.querySelector<HTMLElement>('[data-dp-day]')?.dataset['date'];

const firstColumnName = (el: DatePickerElement): string =>
  el.querySelector('thead th span:not([aria-hidden])')?.textContent?.trim() ?? '';

const error = (el: DatePickerElement): string | null =>
  el.querySelector('[data-dp-error]')?.textContent?.trim() ?? null;

describe('week start', () => {
  it('starts the week on Monday for de-DE', async () => {
    const { el } = mountSingle({ locale: 'de-DE', value: '2026-06-17' });
    await openCalendar(el);
    expect(firstColumnName(el)).toBe('Montag');
    // 2026-06-01 is a Monday, so the grid for June begins on it, not on Sunday 2026-05-31.
    expect(firstCell(el)).toBe('2026-06-01');
  });

  it('starts the week on Sunday for en-US', async () => {
    const { el } = mountSingle({ locale: 'en-US', value: '2026-06-17' });
    await openCalendar(el);
    expect(firstColumnName(el)).toBe('Sunday');
    expect(firstCell(el)).toBe('2026-05-31');
  });
});

describe('typed entry follows the locale', () => {
  it('reads dd/mm/yyyy for fr-FR', async () => {
    const { input, onChange } = mountSingle({ locale: 'fr-FR', textEntry: true });
    await typeAndEnter(input, '20/06/2026');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it('reads the same text as another date in a month-first locale, never guessing', async () => {
    const fr = mountSingle({ locale: 'fr-FR', textEntry: true });
    await typeAndEnter(fr.input, '03/04/2026');
    expect(fr.onChange).toHaveBeenCalledWith('2026-04-03');
    const us = mountSingle({ locale: 'en-US', textEntry: true });
    await typeAndEnter(us.input, '03/04/2026');
    expect(us.onChange).toHaveBeenCalledWith('2026-03-04');
  });

  it('rejects text that is not a date in that order, with the typed text kept', async () => {
    const { el, input, onChange } = mountSingle({ locale: 'fr-FR', textEntry: true });
    // Month 20 does not exist: this is the en-US order typed into a fr-FR field.
    await typeAndEnter(input, '06/20/2026');
    expect(onChange).not.toHaveBeenCalled();
    expect(error(el)).not.toBeNull();
    expect(input?.value).toBe('06/20/2026');
  });

  it.each(['31/02/2026', '20/06/26', '20/06', '20 juin 2026', '20/06/2026 extra'])(
    'rejects %s',
    async (text) => {
      const { input, onChange } = mountSingle({ locale: 'fr-FR', textEntry: true });
      await typeAndEnter(input, text);
      expect(onChange).not.toHaveBeenCalled();
    }
  );

  it('keeps ISO accepted in every locale', async () => {
    const { input, onChange } = mountSingle({ locale: 'fr-FR', textEntry: true });
    await typeAndEnter(input, '2026-06-20');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it('uses the locale for a range endpoint too', async () => {
    const onChange = vi.fn();
    const el = mountPicker({
      label: 'Stay',
      locale: 'fr-FR',
      mode: 'range',
      onChange,
      textEntry: true,
    });
    await typeAndEnter(el.querySelector('[data-dp-input-start]'), '20/06/2026');
    await typeAndEnter(el.querySelector('[data-dp-input-end]'), '26/06/2026');
    expect(onChange).toHaveBeenCalledWith(['2026-06-20', '2026-06-26']);
  });

  it('reads only YYYY-MM-DD for a locale whose calendar is not Gregorian', async () => {
    // Thai years are Buddhist years (2569), so a typed day/month/year cannot be read as Gregorian.
    const { input, onChange } = mountSingle({ locale: 'th-TH', textEntry: true });
    await typeAndEnter(input, '20/06/2569');
    expect(onChange).not.toHaveBeenCalled();
    await typeAndEnter(input, '2026-06-20');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });
});

describe('typed entry in other digits', () => {
  it('reads Arabic-Indic digits in an ISO date', async () => {
    const { input, onChange } = mountSingle({ locale: 'en-US', textEntry: true });
    await typeAndEnter(input, '٢٠٢٦-٠٦-٢٠');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it('reads an ar-EG date as the locale writes it, with direction marks', async () => {
    const { input, onChange } = mountSingle({ locale: 'ar-EG', textEntry: true });
    await typeAndEnter(input, '٢٠\u200f/٠٦\u200f/٢٠٢٦');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it.each([
    ['Devanagari', 'hi-IN', '२०/०६/२०२६'],
    ['full-width', 'ja-JP', '２０２６/０６/２０'],
    ['Extended Arabic-Indic', 'fa-IR', '۲۰۲۶-۰۶-۲۰'],
  ])('reads %s digits', async (_name, locale, text) => {
    const { input, onChange } = mountSingle({ locale, textEntry: true });
    await typeAndEnter(input, text);
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it('does not read a letter that merely looks like a digit', async () => {
    const { input, onChange } = mountSingle({ locale: 'en-US', textEntry: true });
    await typeAndEnter(input, '2O26-06-20');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('parse hook', () => {
  const tomorrow = (text: string): Date | null =>
    text === 'tomorrow' ? new Date(2026, 5, 21) : null;

  it('reads the typed text through the hook and ignores the built-in formats', async () => {
    const { el, input, onChange } = mountSingle({
      locale: 'fr-FR',
      parse: tomorrow,
      textEntry: true,
    });
    await typeAndEnter(input, 'tomorrow');
    expect(onChange).toHaveBeenCalledWith('2026-06-21');
    onChange.mockClear();
    await typeAndEnter(input, '2026-06-22');
    expect(onChange).not.toHaveBeenCalled();
    expect(error(el)).not.toBeNull();
  });

  it('passes the trimmed text and rejects an invalid Date', async () => {
    const parse = vi.fn((_text: string) => new Date(Number.NaN));
    const { input, onChange } = mountSingle({ parse, textEntry: true });
    await typeAndEnter(input, '  anything  ');
    expect(parse).toHaveBeenCalledWith('anything');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('still applies min and max to the hook result', async () => {
    const { el, input, onChange } = mountSingle({
      locale: 'en-US',
      max: '2026-06-20',
      parse: tomorrow,
      textEntry: true,
    });
    await typeAndEnter(input, 'tomorrow');
    expect(onChange).not.toHaveBeenCalled();
    expect(error(el)).toContain('on or before');
  });

  it('serves the typed start of a range through the hook', async () => {
    const onChange = vi.fn();
    const el = mountPicker({
      label: 'Stay',
      mode: 'range',
      onChange,
      parse: tomorrow,
      textEntry: true,
    });
    await typeAndEnter(el.querySelector('[data-dp-input-start]'), 'tomorrow');
    // Opening the calendar adopts the typed start as the pending anchor, so it is shown selected.
    await openCalendar(el);
    expect(el.querySelector('[data-date="2026-06-21"]')).toHaveAttribute('data-selected');
  });
});

describe('out-of-range message', () => {
  it('receives the locale-formatted bounds', async () => {
    const outOfRange = vi.fn(
      ({ max, min }: { max: string | null; min: string | null }) => `Entre ${min} et ${max}.`
    );
    const { el, input } = mountSingle({
      locale: 'fr-FR',
      max: '2026-06-30',
      min: '2026-06-01',
      textEntry: true,
    });
    el.messages = { outOfRange };
    await typeAndEnter(input, '01/07/2026');
    expect(outOfRange).toHaveBeenCalledWith({ max: '30 juin 2026', min: '1 juin 2026' });
    expect(error(el)).toBe('Entre 1 juin 2026 et 30 juin 2026.');
  });

  it('passes null for a bound that is not set', async () => {
    const outOfRange = vi.fn(() => 'Too early.');
    const { el, input } = mountSingle({ min: '2026-06-01', textEntry: true });
    el.messages = { outOfRange };
    await typeAndEnter(input, '2026-05-01');
    expect(outOfRange).toHaveBeenCalledWith(
      expect.objectContaining({ max: null, min: expect.any(String) })
    );
  });
});

describe('a malformed locale', () => {
  // `en_US` is how POSIX writes it, and `Intl` throws for it.
  it('gives the default locale and a diagnostic', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    document.body.innerHTML =
      '<sb-date-picker label="Date" locale="en_US" value="2026-06-20" text-entry></sb-date-picker>' +
      '<sb-date-picker label="Date" locale="en_US" value="2026-06-20"></sb-date-picker>' +
      '<sb-date-picker label="Date" value="2026-06-20"></sb-date-picker>';
    const [entry, malformed, plain] = document.querySelectorAll('sb-date-picker');
    const shown = (el: Element, selector: string) =>
      el.querySelector(selector)?.textContent.trim() ?? '';
    expect(shown(malformed!, 'button')).toContain('2026');
    expect(shown(malformed!, 'button')).toBe(shown(plain!, 'button'));
    const reports = warn.mock.calls.map(String).filter((text) => text.includes('SB302'));
    expect(reports).toHaveLength(2);

    const headings: string[] = [];
    for (const el of [malformed!, plain!]) {
      await userEvent.click(el.querySelector('[data-dp-trigger]')!);
      headings.push(shown(el, 'h2'));
      await userEvent.keyboard('{Escape}');
    }
    expect(headings[0]).toContain('2026');
    expect(headings[0]).toBe(headings[1]);

    await userEvent.fill(entry!.querySelector('input')!, '2026-06-25');
    await userEvent.keyboard('{Enter}');
    expect(entry!.value).toBe('2026-06-25');
  });
});
