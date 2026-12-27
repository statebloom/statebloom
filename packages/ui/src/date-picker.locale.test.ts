// The date picker's locale behaviour: the week start follows the configured locale (the runtime
// default locale is in `date-picker.default-locale.test.ts`), typed dates are read in the order the locale writes them and
// in any Unicode decimal digits, a `parse` hook replaces that reading, and the out-of-range message
// can be a function of the locale-formatted bounds.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  DatePickerElement,
  type RangeDatePickerConfiguration,
  type SingleDatePickerConfiguration,
} from './date-picker.js';

beforeAll(() => {
  if (!customElements.get('sb-date-picker-locale')) {
    customElements.define('sb-date-picker-locale', DatePickerElement);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mountSingle(overrides: Partial<SingleDatePickerConfiguration> = {}): {
  el: DatePickerElement;
  input: HTMLInputElement | null;
  onChange: ReturnType<typeof vi.fn>;
} {
  const el = document.createElement('sb-date-picker-locale') as DatePickerElement;
  document.body.append(el);
  const onChange = vi.fn();
  el.configuration = { label: 'Delivery date', onChange, ...overrides };
  return { el, input: el.querySelector<HTMLInputElement>('[data-dp-input]'), onChange };
}

function typeAndEnter(input: HTMLInputElement | null, text: string): void {
  if (!input) throw new Error('text-entry input not rendered');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
  );
}

const openCalendar = (el: DatePickerElement): void => {
  el.querySelector<HTMLButtonElement>('[data-dp-trigger]')?.click();
};

const firstCell = (el: DatePickerElement): string | undefined =>
  el.querySelector<HTMLElement>('[data-dp-day]')?.dataset['date'];

const firstColumnName = (el: DatePickerElement): string =>
  el.querySelector('thead th span:not([aria-hidden])')?.textContent?.trim() ?? '';

const error = (el: DatePickerElement): string | null =>
  el.querySelector('[data-dp-error]')?.textContent?.trim() ?? null;

describe('week start', () => {
  it('starts the week on Monday for de-DE', () => {
    const { el } = mountSingle({ locale: 'de-DE', value: '2026-06-17' });
    openCalendar(el);
    expect(firstColumnName(el)).toBe('Montag');
    // 2026-06-01 is a Monday, so the grid for June begins on it, not on Sunday 2026-05-31.
    expect(firstCell(el)).toBe('2026-06-01');
  });

  it('starts the week on Sunday for en-US', () => {
    const { el } = mountSingle({ locale: 'en-US', value: '2026-06-17' });
    openCalendar(el);
    expect(firstColumnName(el)).toBe('Sunday');
    expect(firstCell(el)).toBe('2026-05-31');
  });
});

describe('typed entry follows the locale', () => {
  it('reads dd/mm/yyyy for fr-FR', () => {
    const { input, onChange } = mountSingle({ locale: 'fr-FR', textEntry: true });
    typeAndEnter(input, '20/06/2026');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it('reads the same text as another date in a month-first locale, never guessing', () => {
    const fr = mountSingle({ locale: 'fr-FR', textEntry: true });
    typeAndEnter(fr.input, '03/04/2026');
    expect(fr.onChange).toHaveBeenCalledWith('2026-04-03');
    const us = mountSingle({ locale: 'en-US', textEntry: true });
    typeAndEnter(us.input, '03/04/2026');
    expect(us.onChange).toHaveBeenCalledWith('2026-03-04');
  });

  it('rejects text that is not a date in that order, with the typed text kept', () => {
    const { el, input, onChange } = mountSingle({ locale: 'fr-FR', textEntry: true });
    // Month 20 does not exist: this is the en-US order typed into a fr-FR field.
    typeAndEnter(input, '06/20/2026');
    expect(onChange).not.toHaveBeenCalled();
    expect(error(el)).not.toBeNull();
    expect(input?.value).toBe('06/20/2026');
  });

  it.each(['31/02/2026', '20/06/26', '20/06', '20 juin 2026', '20/06/2026 extra'])(
    'rejects %s',
    (text) => {
      const { input, onChange } = mountSingle({ locale: 'fr-FR', textEntry: true });
      typeAndEnter(input, text);
      expect(onChange).not.toHaveBeenCalled();
    }
  );

  it('keeps ISO accepted in every locale', () => {
    const { input, onChange } = mountSingle({ locale: 'fr-FR', textEntry: true });
    typeAndEnter(input, '2026-06-20');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it('uses the locale for a range endpoint too', () => {
    const el = document.createElement('sb-date-picker-locale') as DatePickerElement;
    document.body.append(el);
    const onChange = vi.fn();
    const config: RangeDatePickerConfiguration = {
      label: 'Stay',
      locale: 'fr-FR',
      mode: 'range',
      onChange,
      textEntry: true,
    };
    el.configuration = config;
    typeAndEnter(el.querySelector('[data-dp-input-start]'), '20/06/2026');
    typeAndEnter(el.querySelector('[data-dp-input-end]'), '26/06/2026');
    expect(onChange).toHaveBeenCalledWith({ end: '2026-06-26', start: '2026-06-20' });
  });

  it('reads only YYYY-MM-DD for a locale whose calendar is not Gregorian', () => {
    // Thai years are Buddhist years (2569), so a typed day/month/year cannot be read as Gregorian.
    const { input, onChange } = mountSingle({ locale: 'th-TH', textEntry: true });
    typeAndEnter(input, '20/06/2569');
    expect(onChange).not.toHaveBeenCalled();
    typeAndEnter(input, '2026-06-20');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });
});

describe('typed entry in other digits', () => {
  it('reads Arabic-Indic digits in an ISO date', () => {
    const { input, onChange } = mountSingle({ locale: 'en-US', textEntry: true });
    typeAndEnter(input, '٢٠٢٦-٠٦-٢٠');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it('reads an ar-EG date as the locale writes it, with direction marks', () => {
    const { input, onChange } = mountSingle({ locale: 'ar-EG', textEntry: true });
    typeAndEnter(input, '٢٠\u200f/٠٦\u200f/٢٠٢٦');
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it.each([
    ['Devanagari', 'hi-IN', '२०/०६/२०२६'],
    ['full-width', 'ja-JP', '２０２６/０６/２０'],
    ['Extended Arabic-Indic', 'fa-IR', '۲۰۲۶-۰۶-۲۰'],
  ])('reads %s digits', (_name, locale, text) => {
    const { input, onChange } = mountSingle({ locale, textEntry: true });
    typeAndEnter(input, text);
    expect(onChange).toHaveBeenCalledWith('2026-06-20');
  });

  it('does not read a letter that merely looks like a digit', () => {
    const { input, onChange } = mountSingle({ locale: 'en-US', textEntry: true });
    typeAndEnter(input, '2O26-06-20');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('parse hook', () => {
  const tomorrow = (text: string): Date | null =>
    text === 'tomorrow' ? new Date(2026, 5, 21) : null;

  it('reads the typed text through the hook and ignores the built-in formats', () => {
    const { el, input, onChange } = mountSingle({
      locale: 'fr-FR',
      parse: tomorrow,
      textEntry: true,
    });
    typeAndEnter(input, 'tomorrow');
    expect(onChange).toHaveBeenCalledWith('2026-06-21');
    onChange.mockClear();
    typeAndEnter(input, '2026-06-22');
    expect(onChange).not.toHaveBeenCalled();
    expect(error(el)).not.toBeNull();
  });

  it('passes the trimmed text and rejects an invalid Date', () => {
    const parse = vi.fn((_text: string) => new Date(Number.NaN));
    const { input, onChange } = mountSingle({ parse, textEntry: true });
    typeAndEnter(input, '  anything  ');
    expect(parse).toHaveBeenCalledWith('anything');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('still applies min and max to the hook result', () => {
    const { el, input, onChange } = mountSingle({
      locale: 'en-US',
      max: '2026-06-20',
      parse: tomorrow,
      textEntry: true,
    });
    typeAndEnter(input, 'tomorrow');
    expect(onChange).not.toHaveBeenCalled();
    expect(error(el)).toContain('on or before');
  });

  it('serves the typed start of a range through the hook', () => {
    const el = document.createElement('sb-date-picker-locale') as DatePickerElement;
    document.body.append(el);
    const onChange = vi.fn();
    el.configuration = {
      label: 'Stay',
      mode: 'range',
      onChange,
      parse: tomorrow,
      textEntry: true,
    };
    typeAndEnter(el.querySelector('[data-dp-input-start]'), 'tomorrow');
    // Opening the calendar adopts the typed start as the pending anchor, so it is shown selected.
    openCalendar(el);
    expect(el.querySelector('[data-date="2026-06-21"]')).toHaveAttribute('data-selected');
  });
});

describe('out-of-range message', () => {
  it('receives the locale-formatted bounds', () => {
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
    typeAndEnter(input, '01/07/2026');
    expect(outOfRange).toHaveBeenCalledWith({ max: '30 juin 2026', min: '1 juin 2026' });
    expect(error(el)).toBe('Entre 1 juin 2026 et 30 juin 2026.');
  });

  it('passes null for a bound that is not set', () => {
    const outOfRange = vi.fn(() => 'Too early.');
    const { el, input } = mountSingle({ min: '2026-06-01', textEntry: true });
    el.messages = { outOfRange };
    typeAndEnter(input, '2026-05-01');
    expect(outOfRange).toHaveBeenCalledWith(
      expect.objectContaining({ max: null, min: expect.any(String) })
    );
  });
});
