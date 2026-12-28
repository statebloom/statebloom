// Numbers as text in a locale, both ways, for `number-input.ts`. No DOM.
//
// Rules:
//   - A wrong reading is worse than a refusal. `read()` returns `null` for everything the locale does not
//     write, and for a text that could mean a second number.
//   - `format()` never shows a number that `read()` would not give back. A format that rounds, shortens or
//     hides the sign is replaced by the full number.
//   - No table of locales: the separators and the size of the groups come from `Intl.NumberFormat`.
//
// What is refused: a group separator where the locale puts none (`1,5` in English), also in front of a zero
// (`0,123`); a second decimal separator; `1e3`; a decimal separator without decimals; more digits than a
// number holds. Digits of any script are read. A field in Arabic or Persian digits also takes the Latin
// digits with the separators the locale uses beside them, because many keyboards have only those.
import { normalizeDigits } from './digits.js';

/** One locale's way to write numbers. */
export interface NumberWriting {
  /** The text for a number while the user edits it: {@link format} without its group separators. */
  readonly edit: (value: number) => string;
  /** The text for a number. {@link read} gives the same number back. */
  readonly format: (value: number) => string;
  /** The number a user typed, or `null` for a text that is not clearly one. */
  readonly read: (text: string) => number | null;
}

/** Where a locale puts its separators. */
interface Separators {
  readonly decimal: string;
  /** Whether a number of four digits has a group separator. Spanish and Polish write `1234`. */
  readonly early: boolean;
  readonly group: string | undefined;
  /** The digits between two separators, and after the last one. India has 2 and 3. */
  readonly inner: number;
  readonly last: number;
}

// `Intl` puts these between the parts of a right-to-left number, and users paste them along. A field shows
// a number from left to right, where they would move the minus sign to its end.
const DIRECTION_MARKS = /[\u200e\u200f\u061c]/g;

/** `text` with one spelling per character: ASCII digits, spaces, apostrophes and minus signs. */
const plain = (text: string): string =>
  normalizeDigits(text)
    .replaceAll(DIRECTION_MARKS, '')
    .replaceAll(/\s/g, ' ')
    .replaceAll(/[\u2019\u02bc]/g, "'")
    .replaceAll('\u2212', '-')
    .trim();

function separatorsOf(format: Intl.NumberFormat): Separators {
  const partsOf = (value: number, type: Intl.NumberFormatPartTypes): string[] =>
    format
      .formatToParts(value)
      .filter((part) => part.type === type)
      .map((part) => plain(part.value) || ' ');
  const lengths = partsOf(12_345_678_901.5, 'integer').map((digits) => digits.length);
  return {
    decimal: partsOf(1.5, 'decimal')[0] ?? '.',
    early: partsOf(1234.5, 'group').length > 0,
    group: partsOf(12_345_678_901.5, 'group')[0],
    inner: lengths.at(-2) ?? 0,
    last: lengths.at(-1) ?? 0,
  };
}

/** The digits of `whole` without its group separators, or `null` when one is out of place. */
function ungrouped(whole: string, { early, group, inner, last }: Separators): string | null {
  const groups = group === undefined ? [whole] : whole.split(group);
  if (!groups.every((digits) => /^\d*$/.test(digits))) return null;
  if (groups.length === 1) return whole;
  const [first, ...rest] = groups as [string, ...string[]];
  if (!/^[1-9]/.test(first)) return null;
  // Where `1.234` is not how the locale writes 1234, it may be a decimal point. A space never is.
  if (!early && group !== ' ' && first.length + rest.length === 2) return null;
  // Where groups have two digits, those of three are in use as well.
  const fits = [inner, last].some(
    (size) =>
      first.length <= size &&
      rest.every((digits, index) => digits.length === (index === rest.length - 1 ? last : size))
  );
  return fits ? groups.join('') : null;
}

/** `body`, a number without its sign, with ASCII digits and a point, or `null`. */
function decimalOf(body: string, separators: Separators): string | null {
  const [whole = '', fraction, ...more] = body.split(separators.decimal);
  if (more.length > 0 || (fraction === undefined ? whole === '' : !/^\d+$/.test(fraction))) {
    return null;
  }
  const digits = ungrouped(whole, separators);
  return digits === null ? null : `${digits || '0'}.${fraction ?? '0'}`;
}

/** The number `decimal` stands for, or `null` when a number cannot hold all of its digits. */
function exactNumber(decimal: string, sign: string, exponent: string): number | null {
  const value = Number(`${sign}${decimal}${exponent}`);
  const digits = decimal.replace('.', '').replace(/^0+/, '').replace(/0+$/, '') || '0';
  const held = Math.abs(value)
    .toExponential()
    .replaceAll(/\.|e.*/g, '');
  return held === digits ? value + 0 : null; // `+ 0`: no negative zero
}

// Enough numbers to meet every form of a name, in every locale of `Intl`. A currency writes two decimals,
// so in Croatian its forms for 1 and 2 also stand beside 1.01 and 1.02. Irish has a form for 7 to 10, Filipino
// one for 4, 6 and 9, and Breton one for a million.
const PLURALS = [0, 1, 2, 3, 4, 5, 7, 11, 100, 1_000_000, 1.01, 1.02, 1.5];
const AFFIXES: ReadonlySet<string> = new Set(['currency', 'percentSign', 'unit']);

/** What stands beside the digits: `€`, `%`, `kilometers`. The longest first. */
function affixesOf(formats: readonly Intl.NumberFormat[]): string[] {
  const found = formats.flatMap((format) =>
    PLURALS.flatMap((value) => format.formatToParts(value))
      .filter(({ type }) => AFFIXES.has(type))
      .map(({ value }) => plain(value))
  );
  return [...new Set(found)].filter(Boolean).sort((a, b) => b.length - a.length);
}

function createWriting(
  locale: string,
  options: Intl.NumberFormatOptions | undefined
): NumberWriting {
  const { currency, currencyDisplay, numberingSystem, style, unit, unitDisplay } = options ?? {};
  const names: Intl.NumberFormatOptions = {
    currency,
    currencyDisplay,
    maximumFractionDigits: 20,
    numberingSystem,
    style,
    unit,
    unitDisplay,
  };
  // The author's format, the same with every digit, and the number alone.
  const formats = [
    new Intl.NumberFormat(locale, { maximumFractionDigits: 20, ...options }),
    new Intl.NumberFormat(locale, names),
    new Intl.NumberFormat(locale, { maximumFractionDigits: 20, numberingSystem: 'latn' }),
  ];
  const percent = style === 'percent';
  const separatorsIn = (system: string | undefined): Separators =>
    separatorsOf(
      new Intl.NumberFormat(locale, {
        ...names,
        minimumFractionDigits: 1,
        numberingSystem: system,
        style: percent ? 'decimal' : style,
      })
    );
  const own = separatorsIn(numberingSystem);
  const latin =
    formats[0]!.resolvedOptions().numberingSystem === 'latn' ? undefined : separatorsIn('latn');
  const affix = affixesOf(formats)
    .map((text) => text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`))
    .join('|');
  const pattern = new RegExp(`^([-+]?) ?(?:${affix})? ?([-+]?) ?(.*?) ?(?:${affix})?$`);

  const read = (text: string): number | null => {
    const [, before = '', after = '', body = ''] = pattern.exec(plain(text)) ?? [];
    if (before !== '' && after !== '') return null;
    const readings = [decimalOf(body, own)];
    if (latin !== undefined && normalizeDigits(text) === text) {
      readings.push(decimalOf(body, latin));
    }
    const [decimal, other] = readings.filter((reading) => reading !== null);
    if (decimal === undefined || (other !== undefined && other !== decimal)) return null;
    return exactNumber(decimal, before || after, percent ? 'e-2' : '');
  };

  const write = (format: Intl.NumberFormat, value: number, grouped: boolean): string =>
    format
      .formatToParts(value + 0)
      .filter(({ type }) => grouped || type !== 'group')
      .map((part) => part.value)
      .join('')
      .replaceAll(DIRECTION_MARKS, '');
  const text = (value: number, grouped: boolean): string => {
    const format = formats.find((each) => read(write(each, value, true)) === value);
    return format === undefined ? String(value) : write(format, value, grouped);
  };
  return { edit: (value) => text(value, false), format: (value) => text(value, true), read };
}

/** Where the caret at `position` of a {@link NumberWriting.format} goes in the `edit` of the same number:
 * between the same two digits. */
export function caretInEdit(formatted: string, edit: string, position: number): number {
  let at = 0;
  for (const char of formatted.slice(0, position).split('')) {
    // What `edit` lacks is a separator, and a digit follows it.
    if (char === edit[at]) at += 1;
  }
  return at;
}

const writings = new Map<string, NumberWriting>();

/** How `locale` writes numbers with these options of `Intl.NumberFormat`. Kept per locale and options. */
export function numberWriting(
  locale: string,
  options?: Intl.NumberFormatOptions | undefined
): NumberWriting {
  const key = `${locale} ${JSON.stringify(options) ?? ''}`;
  let writing = writings.get(key);
  if (writing === undefined) {
    writing = createWriting(locale, options);
    writings.set(key, writing);
  }
  return writing;
}

/** A number as a form submits it and `String()` writes it (`-1.5`, `1e+21`), or `null`. */
export function readPlainNumber(text: string): number | null {
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?$/i.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value + 0 : null;
}
