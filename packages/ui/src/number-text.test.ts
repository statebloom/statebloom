// Numbers as text and back, in each engine, whose `Intl` data differ in marks and apostrophes.
import { describe, expect, it } from 'vitest';
import { caretInEdit, numberWriting, readPlainNumber } from './number-text.js';

const LOCALES = [
  'en',
  'de',
  'fr',
  'de-CH',
  'pl',
  'en-IN',
  'ar-EG',
  'fa',
  'hi',
  'es',
  'de-AT',
  'sv',
  'he',
];

const NUMBERS = [
  0,
  5,
  -5,
  0.1,
  0.1 + 0.2,
  -0.05,
  999,
  1000,
  1234,
  -1234,
  1234.5,
  12_345,
  123_456,
  1_234_567.891,
  -1_234_567.5,
  9_007_199_254_740_991,
  1e21,
  1e-7,
  123_456_789_012.34,
];

describe('what a field shows', () => {
  it.each(LOCALES)('reads back as the same number in %s', (locale) => {
    const { format, read } = numberWriting(locale);
    expect(NUMBERS.map((value) => read(format(value)))).toEqual(NUMBERS);
  });

  it.each<[string, Intl.NumberFormatOptions, readonly number[]]>([
    ['a currency', { currency: 'EUR', style: 'currency' }, NUMBERS],
    ['a currency by name', { currency: 'USD', currencyDisplay: 'name', style: 'currency' }, [1, 2]],
    ['percent', { style: 'percent' }, [0, 0.07, 0.125, -0.5, 1, 12.34, 0.123456]],
    ['a unit', { style: 'unit', unit: 'kilometer', unitDisplay: 'long' }, [0, 1, 2, 3, 5, 11, 1.5]],
    ['no groups', { useGrouping: false }, NUMBERS],
    ['a sign', { signDisplay: 'always' }, NUMBERS],
    // These lose something of the number, which is then shown in full.
    ['few decimals', { maximumFractionDigits: 1 }, NUMBERS],
    ['a short form', { notation: 'compact' }, NUMBERS],
    ['no sign', { signDisplay: 'never' }, NUMBERS],
    ['brackets', { currency: 'USD', currencySign: 'accounting', style: 'currency' }, NUMBERS],
  ])('reads back as the same number with %s', (_name, options, numbers) => {
    for (const locale of LOCALES) {
      const { format, read } = numberWriting(locale, options);
      expect(
        numbers.map((value) => read(format(value))),
        locale
      ).toEqual(numbers);
    }
  });

  // The name depends on the number, in some languages also on its decimals.
  it.each<[string, Intl.NumberFormatOptions, readonly number[]]>([
    ['sr-RS', { currency: 'EUR', style: 'currency' }, [1, 1.02, 1.2, 1.21]],
    ['hr-HR', { currency: 'USD', style: 'currency' }, [1, 1.02, 1.05, 1.21]],
    ['ga-IE', { style: 'unit', unit: 'kilometer' }, [1, 2, 6, 7, 10, 11]],
    ['fil', { style: 'unit', unit: 'kilometer' }, [1, 3, 4, 6, 9]],
    ['br', { style: 'unit', unit: 'kilometer' }, [1, 2, 3, 5, 1_000_000]],
  ])('keeps every name of a currency or a unit in %s', (locale, style, numbers) => {
    const options = { ...style, currencyDisplay: 'name', unitDisplay: 'long' } as const;
    const { format, read } = numberWriting(locale, options);
    const intl = new Intl.NumberFormat(locale, options);
    for (const value of numbers) {
      expect(format(value)).toBe(intl.format(value));
      expect(read(intl.format(value))).toBe(value);
    }
  });

  it('keeps to the format where that loses nothing', () => {
    expect(numberWriting('en', { minimumFractionDigits: 2 }).format(1234.5)).toBe('1,234.50');
    expect(numberWriting('en', { maximumFractionDigits: 1 }).format(1.25)).toBe('1.25');
    expect(numberWriting('de', { style: 'percent' }).format(0.25)).toBe('25\u00a0%');
  });

  it.each([
    ['en', undefined, '1234567.5'],
    ['de', undefined, '1234567,5'],
    ['ar-EG', undefined, '١٢٣٤٥٦٧٫٥'],
    ['pl', { currency: 'PLN', style: 'currency' }, '1234567,50\u00a0zł'],
  ] as const)('has no group separators for editing in %s', (locale, options, text) => {
    const { edit, read } = numberWriting(locale, options);
    expect(edit(1_234_567.5)).toBe(text);
    expect(read(text)).toBe(1_234_567.5);
  });

  it('keeps the caret between the same digits', () => {
    const at = (position: number) => caretInEdit('-1,234,567.5', '-1234567.5', position);
    expect([0, 1, 2, 3, 4, 6, 7, 10, 12].map(at)).toEqual([0, 1, 2, 2, 3, 5, 5, 8, 10]);
  });

  it('has no direction marks, which would move the minus sign', () => {
    for (const locale of ['ar-EG', 'fa', 'he']) {
      expect(numberWriting(locale).format(-1234.5)).not.toMatch(/[\u200e\u200f\u061c]/);
    }
  });
});

describe('what a user types', () => {
  it.each<[string, string, number]>([
    ['en', '1,234.5', 1234.5],
    ['en', ' 1234.5 ', 1234.5],
    ['en', '.5', 0.5],
    ['en', '-.5', -0.5],
    ['en', '\u22125', -5],
    ['en', '+5', 5],
    ['en', '- 5', -5],
    ['en', '-0', 0],
    ['en', '007', 7],
    ['en', '１２.５', 12.5],
    ['de', '1,5', 1.5],
    ['de', '1.234', 1234],
    ['de', '1.234,5', 1234.5],
    ['de', '0,123', 0.123],
    ['fr', '1 234,5', 1234.5],
    ['fr', '1\u00a0234,5', 1234.5],
    ['fr', '1\u202f234,5', 1234.5],
    ['de-CH', "1'234.5", 1234.5],
    ['de-CH', '1\u2019234.5', 1234.5],
    ['pl', '1234,5', 1234.5],
    ['pl', '1 234,5', 1234.5],
    ['es', '1.234.567', 1_234_567],
    ['en-IN', '12,34,567.5', 1_234_567.5],
    ['en-IN', '1,234,567.5', 1_234_567.5],
    ['hi', '12,34,567', 1_234_567],
    ['ar-EG', '١٬٢٣٤٫٥', 1234.5],
    ['ar-EG', '\u061c-١٫٥', -1.5],
    ['ar-EG', '1٫5', 1.5],
    ['ar-EG', '1,234.5', 1234.5],
    ['fa', '\u200e\u2212۱٬۲۳۴٫۵', -1234.5],
    ['fa', '-1.5', -1.5],
  ])('%s: %j is %d', (locale, text, value) => {
    expect(numberWriting(locale).read(text)).toBe(value);
  });

  it.each<[string, string]>([
    ['en', '1,5'],
    ['en', '1,23'],
    ['en', '1,2345'],
    ['en', '1234,567'],
    ['en', '12,34,567'],
    ['en', '0,123'],
    ['en', ',123'],
    ['en', '1,,234'],
    ['en', '1.234,5'],
    ['en', '1.2.3'],
    ['en', '1.234,567'],
    ['en', '1 234'],
    ['en', '5.'],
    ['en', '.'],
    ['en', '-'],
    ['en', '--5'],
    ['en', '5-'],
    ['en', '(5)'],
    ['en', '1e3'],
    ['en', '0x10'],
    ['en', 'abc'],
    ['en', '5 kg'],
    ['en', '$5'],
    ['en', '5%'],
    ['en', '1/2'],
    ['en', 'Infinity'],
    ['en', '9007199254740993'],
    ['en', `1${'0'.repeat(400)}`],
    ['de', '1.5'],
    ['de', '1,234.5'],
    ['de', '0.123'],
    ['de', '1.234.5'],
    ['de', "1'234"],
    ['fr', '1.5'],
    ['fr', '1 5'],
    ['fr', '1  234'],
    ['de-CH', '1,5'],
    ['de-CH', "1'5"],
    ['pl', '1.5'],
    ['pl', '12 34'],
    // Spanish writes 1234 without a point, so this can be a decimal point.
    ['es', '1.234'],
    ['en-IN', '1,5'],
    ['en-IN', '1,23,4567'],
    // A comma with Arabic digits is in use for both separators.
    ['ar-EG', '١,٢٣٤'],
    ['ar-EG', '١٬٥'],
    ['ar-EG', '1,5'],
    ['fa', '۱٬۵'],
    ['fa', '1,5'],
    ['fa', '۱/۵'],
  ])('%s: %j is refused', (locale, text) => {
    expect(numberWriting(locale).read(text)).toBeNull();
  });

  it('reads the number of a format with or without what stands beside it', () => {
    const euro = numberWriting('de', { currency: 'EUR', style: 'currency' });
    expect(['5', '5 €', '€5', '-5,50€', '5 $', '5 € 6'].map(euro.read)).toEqual([
      5,
      5,
      5,
      -5.5,
      null,
      null,
    ]);
    const percent = numberWriting('en', { style: 'percent' });
    expect(['25', '25%', '12.5 %'].map(percent.read)).toEqual([0.25, 0.25, 0.125]);
  });
});

it('reads the plain text a form submits, and nothing else', () => {
  expect(['1.5', '-2', '.5', '1e+21', '1e-7', '-0'].map(readPlainNumber)).toEqual([
    1.5, -2, 0.5, 1e21, 1e-7, 0,
  ]);
  for (const text of ['', ' ', '1,5', 'abc', '1.', '+1', '1e999', '0x10']) {
    expect(readPlainNumber(text), text).toBeNull();
  }
});
