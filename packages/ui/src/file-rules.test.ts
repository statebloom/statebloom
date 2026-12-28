// What `file-input.ts` knows about files. The element's own tests are in `file-input.test.ts`.
import { describe, expect, it } from 'vitest';
import { acceptedTypes, brokenLimit, formatSize, nameInText, visibleName } from './file-rules.js';

describe('visibleName', () => {
  it.each([
    ['exe\u202Egnp.txt', 'exe[U+202E]gnp.txt'],
    ['a\u2066b\u2069\u200F.pdf', 'a[U+2066]b[U+2069][U+200F].pdf'],
    ['bell\u0007tab\tline\n.txt', 'bell[U+0007]tab[U+0009]line[U+000A].txt'],
    ['c1\u0085sep\u2028.txt', 'c1[U+0085]sep[U+2028].txt'],
    ['<img src=x onerror=alert(1)>.png', '<img src=x onerror=alert(1)>.png'],
    ['Größe 🏳️‍🌈 تقرير.pdf', 'Größe 🏳️‍🌈 تقرير.pdf'],
  ])('%j', (name, shown) => expect(visibleName(name)).toBe(shown));
});

it('isolates a right-to-left name in a sentence, and no other', () => {
  expect(nameInText('תמונה.png')).toBe('\u2068תמונה.png\u2069');
  expect(nameInText('photo.png')).toBe('photo.png');
});

it.each([
  [1, '1 byte'],
  [999, '999 bytes'],
  [1500, '1.5 kB'],
  [5_000_000, '5 MB'],
  // Just under a unit: the unit fits what is shown after rounding.
  [999_949, '999.9 kB'],
  [999_950, '1 MB'],
  [999_999, '1 MB'],
  [999_999_999, '1 GB'],
  [5e12, '5,000 GB'],
])('shows %i bytes as %s', (bytes, text) => expect(formatSize(bytes, 'en')).toBe(text));

describe('brokenLimit', () => {
  const file = (name: string, type = '', size = 1): File =>
    new File(['x'.repeat(size)], name, { type });
  const limits = (accept: string) => ({
    maxCount: Infinity,
    maxSize: Infinity,
    types: acceptedTypes(accept),
  });

  it.each([
    ['', file('a.exe'), undefined],
    ['.pdf, .PNG', file('photo.png', 'image/png'), undefined],
    ['.pdf', file('A.PDF'), undefined],
    ['.pdf', file('a.txt', 'text/plain'), 'type'],
    ['.pdf', file('pdf'), 'type'],
    ['image/*', file('a.webp', 'image/webp'), undefined],
    ['image/*', file('a.txt', 'text/plain'), 'type'],
    ['image/png', file('a.jpg', 'image/jpeg'), 'type'],
    ['*/*', file('photo.png', 'image/png'), undefined],
    ['*/*', file('data.xyz'), undefined],
    ['.pdf, */*', file('photo.png', 'image/png'), undefined],
    // No extension and no type: the browser leaves such an entry out of its filter.
    ['*', file('photo.png', 'image/png'), undefined],
    ['pdf, ., image/, /png', file('photo.png', 'image/png'), undefined],
    ['*, image/png', file('a.txt', 'text/plain'), 'type'],
    // The browser does not know the extension, so nothing says that the file is wrong.
    ['image/heic', file('a.heic'), undefined],
  ])('accept=%j', (accept, chosen, broken) => {
    expect(brokenLimit(chosen, 0, limits(accept))).toBe(broken);
  });

  it('allows a file of exactly the limit, and no byte more', () => {
    const upTo = { ...limits(''), maxSize: 5 };
    expect(brokenLimit(file('a', '', 5), 0, upTo)).toBeUndefined();
    expect(brokenLimit(file('a', '', 6), 0, upTo)).toBe('size');
  });
});
