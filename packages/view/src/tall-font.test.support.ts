// A font made in memory whose lines are four times as high as its size, for tests of a web font that
// loads. Its one glyph, a triangle, stands for `A`.

/** Big-endian bytes: each entry is a value and its size in bytes. */
function pack(fields: ReadonlyArray<readonly [value: number, size: 1 | 2 | 4 | 8]>): Uint8Array {
  const bytes: number[] = [];
  for (const [value, size] of fields) {
    for (let at = size - 1; at >= 0; at--) bytes.push(Math.floor(value / 256 ** at) & 0xff);
  }
  return Uint8Array.from(bytes);
}
const words = (...values: number[]): Uint8Array =>
  pack(values.map((value) => [value & 0xff_ff, 2] as const));
const join = (...parts: readonly Uint8Array[]): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const UNITS = 1000;
const ASCENT = 3000;
const DESCENT = 1000;

function tables(): ReadonlyArray<readonly [tag: string, data: Uint8Array]> {
  // One contour of three points on the curve, with 16-bit coordinates.
  const glyph = join(
    words(1, 0, 0, 500, 500, 2, 0),
    Uint8Array.of(1, 1, 1),
    words(0, 500, -250, 0, 0, 500),
    Uint8Array.of(0)
  );
  const name = (id: number, at: number) => words(3, 1, 1033, id, 8, at);
  return [
    [
      'OS/2',
      join(
        words(4, 500, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 250, 0),
        new Uint8Array(10 + 16),
        Uint8Array.of(0x54, 0x45, 0x53, 0x54),
        words(0x40, 0x41, 0x41, ASCENT, -DESCENT, 0, ASCENT, DESCENT),
        new Uint8Array(8),
        words(500, 500, 0, 0x20, 0)
      ),
    ],
    [
      'cmap',
      join(
        words(0, 1, 3, 1, 0, 12),
        words(4, 32, 0, 4, 4, 1, 0, 0x41, 0xff_ff, 0, 0x41, 0xff_ff, 1 - 0x41, 1, 0, 0)
      ),
    ],
    ['glyf', join(glyph, glyph)],
    [
      'head',
      join(
        words(1, 0, 1, 0, 0, 0, 0x5f_0f, 0x3c_f5, 0, UNITS),
        new Uint8Array(16),
        words(0, 0, 500, 500, 0, 8, 2, 0, 0)
      ),
    ],
    ['hhea', words(1, 0, ASCENT, -DESCENT, 0, 500, 0, 0, 500, 1, 0, 0, 0, 0, 0, 0, 0, 2)],
    ['hmtx', words(500, 0, 500, 0)],
    ['loca', words(0, glyph.length / 2, glyph.length)],
    ['maxp', words(1, 0, 2, 3, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)],
    [
      'name',
      join(
        words(0, 4, 54),
        name(1, 0),
        name(2, 0),
        name(4, 0),
        name(6, 0),
        words(84, 97, 108, 108)
      ),
    ],
    ['post', join(words(3, 0, 0, 0, -75, 50), new Uint8Array(20))],
  ];
}

const checksum = (data: Uint8Array): number => {
  let sum = 0;
  data.forEach((byte, at) => (sum = (sum + byte * 256 ** (3 - (at % 4))) % 2 ** 32));
  return sum;
};

/** The font as a TrueType file. */
export function tallFont(): Uint8Array<ArrayBuffer> {
  const all = tables();
  const records: Uint8Array[] = [];
  const bodies: Uint8Array[] = [];
  let offset = 12 + 16 * all.length;
  for (const [tag, data] of all) {
    records.push(
      Uint8Array.from(tag, (letter) => letter.charCodeAt(0)),
      pack([
        [checksum(data), 4],
        [offset, 4],
        [data.length, 4],
      ])
    );
    const padded = new Uint8Array(Math.ceil(data.length / 4) * 4);
    padded.set(data);
    bodies.push(padded);
    offset += padded.length;
  }
  return new Uint8Array(join(words(1, 0, all.length, 128, 3, 32), ...records, ...bodies));
}
