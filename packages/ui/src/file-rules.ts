// What `file-input.ts` knows about files: how a name and a size are shown, and which limit a file breaks.
// No DOM and no text; the messages are in the element.
//
// A file name is text from outside. The person who picks a file is often not the one who named it.

/** Control characters, line and paragraph separators, and the characters that set the direction of text. */
const UNSEEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu;
/** A letter of a right-to-left script. */
const RIGHT_TO_LEFT =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/**
 * `name` with a visible sign for each character that shows nothing itself: `exe[U+202E]gnp.txt`. Without
 * it the direction character would show that name as `exetxt.png`.
 */
export function visibleName(name: string): string {
  return name.replaceAll(
    UNSEEN,
    (char) => `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`
  );
}

/**
 * {@link visibleName} for use inside a sentence. A right-to-left name is isolated, as `<bdi>` does in
 * markup, so that it does not reorder the words around it.
 */
export function nameInText(name: string): string {
  const shown = visibleName(name);
  return RIGHT_TO_LEFT.test(shown) ? `\u2068${shown}\u2069` : shown;
}

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;

/** By locale and unit: a list of files is rendered again at each step of an upload. */
const formatters = new Map<string, Intl.NumberFormat>();

/** `bytes` for people, in steps of 1000: `512 bytes`, `1.2 MB`. */
export function formatSize(bytes: number, locale: string | undefined): string {
  let step = 0;
  let value = bytes;
  // As it is shown, with one decimal: 999,950 bytes are 1 MB and not 1,000 kB.
  while (Math.round(value * 10) >= 10_000 && step < UNITS.length - 1) {
    value /= 1000;
    step += 1;
  }
  const unit = UNITS[step]!;
  const key = `${locale} ${unit}`;
  let formatter = formatters.get(key);
  if (formatter === undefined) {
    formatter = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
      style: 'unit',
      unit,
      unitDisplay: step === 0 ? 'long' : 'short',
    });
    formatters.set(key, formatter);
  }
  return formatter.format(value);
}

/** The entries of an `accept` list, in lower case. One that is neither an extension nor a `type/subtype`,
 * such as `*` or `pdf`, is left out, as browsers do: their dialog shows every file for it. */
export function acceptedTypes(accept: string | undefined): readonly string[] {
  return (accept ?? '')
    .toLowerCase()
    .split(',')
    .map((type) => type.trim())
    .filter((type) => /^(?:\..|[^/]+\/[^/]+$)/.test(type));
}

/**
 * Whether `file` fits an `accept` list. The browser takes `type` from the extension and leaves it empty
 * for one it does not know, which says nothing against a list of MIME types.
 */
function isAccepted(file: File, types: readonly string[]): boolean {
  if (types.length === 0) return true;
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  return types.some((accepted) => {
    if (accepted.startsWith('.')) return name.endsWith(accepted);
    if (type === '' || accepted === '*/*') return true;
    return accepted.endsWith('/*') ? type.startsWith(accepted.slice(0, -1)) : type === accepted;
  });
}

/** What a set of files has to keep to. */
export interface FileLimits {
  readonly maxCount: number;
  readonly maxSize: number;
  readonly types: readonly string[];
}

/** The limit the file at `index` breaks, or `undefined`. One is enough: the file has to go either way. */
export function brokenLimit(
  file: File,
  index: number,
  { maxCount, maxSize, types }: FileLimits
): 'count' | 'size' | 'type' | undefined {
  if (!isAccepted(file, types)) return 'type';
  if (file.size > maxSize) return 'size';
  return index >= maxCount ? 'count' : undefined;
}

/** Whether both lists hold the same `File` objects in the same order. */
export function sameFiles(a: ArrayLike<File>, b: ArrayLike<File>): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
  return true;
}

/** `held` and the files of `added` that it does not have yet. A file picked twice is a new object each
 * time, so what the browser says about it is compared. */
export function joinFiles(held: readonly File[], added: readonly File[]): readonly File[] {
  const joined = [...held];
  for (const file of added) {
    const known = joined.some(
      (other) =>
        other === file ||
        (other.name === file.name &&
          other.size === file.size &&
          other.lastModified === file.lastModified &&
          other.webkitRelativePath === file.webkitRelativePath)
    );
    if (!known) joined.push(file);
  }
  return joined;
}
