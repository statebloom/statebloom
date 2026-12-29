// Unicode decimal digits as ASCII, shared by the controls that read typed digits (`date-picker.ts`,
// `otp-input.ts`): an IME in full-width mode and several keyboards type digits that are not ASCII.

const DECIMAL_DIGITS = /\p{Nd}/gu;
const DECIMAL_DIGIT = /^\p{Nd}$/u;
const asciiDigits = new Map<string, string>();

/** The ASCII digit a Unicode decimal digit stands for. Unicode encodes every decimal digit set as ten
 * contiguous code points from zero, so the digit is the count of `Nd` code points directly before
 * this one, modulo ten (the sets that sit next to each other, such as the mathematical digits, are
 * whole multiples of ten). Cached per character. */
function asciiDigit(char: string): string {
  const known = asciiDigits.get(char);
  if (known !== undefined) return known;
  const code = char.codePointAt(0) ?? 0;
  let before = 0;
  while (DECIMAL_DIGIT.test(String.fromCodePoint(code - before - 1))) before += 1;
  const digit = String(before % 10);
  asciiDigits.set(char, digit);
  return digit;
}

/** `text` with every Unicode decimal digit (Arabic-Indic, Devanagari, full-width, …) as its ASCII
 * digit. ASCII digits and every other character are left as they are. */
export function normalizeDigits(text: string): string {
  return text.replaceAll(DECIMAL_DIGITS, (char) => (char <= '9' ? char : asciiDigit(char)));
}
