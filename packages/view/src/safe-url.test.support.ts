// Generated URLs for comparing `isScriptUrl` with a real URL parser, shared by the Node test and the
// browser test.

const SCRIPT_PROTOCOLS: ReadonlySet<string> = new Set(['javascript:', 'vbscript:', 'data:']);
const SCHEMES = [
  'javascript',
  'vbscript',
  'data',
  'http',
  'https',
  'mailto',
  'tel',
  'blob',
  'x-data',
];
const CONTROLS = Array.from({ length: 0x21 }, (_, code) => String.fromCharCode(code));
// Look like a space or like nothing, but the URL parser keeps them.
const KEPT = [
  '\u007f',
  '\u0085',
  '\u00a0',
  '\u00ad',
  '\u200b',
  '\u2028',
  '\u2029',
  '\u3000',
  '\ufeff',
];
const PREFIXES = [
  '',
  ...CONTROLS,
  ...KEPT,
  '\t\n\r',
  ' \0 ',
  '\u0001\t\u001f',
  ' \u00a0',
  '\u00a0 ',
  '\ufeff ',
  '\t\ufeff',
  './',
  '/',
  '//',
  '\\',
  '?q=',
  '#',
  ':',
  '%20',
  '%09',
  '-',
  'x',
];

function mixedCase(text: string): string {
  return [...text].map((c, i) => (i % 2 === 0 ? c.toUpperCase() : c)).join('');
}

function percentEncoded(text: string): string {
  return `%${text.charCodeAt(0).toString(16).padStart(2, '0')}`;
}

/** URLs around every scheme: prefixes, inserted characters, case, percent-encoding, look-alikes. */
export function urlCases(): string[] {
  const cases = new Set<string>();
  for (const scheme of SCHEMES) {
    const full = `${scheme}:`;
    for (const prefix of PREFIXES) {
      for (const text of [full, full.toUpperCase(), mixedCase(full), scheme]) {
        cases.add(`${prefix}${text}alert(1)`);
        cases.add(`${prefix}${text}`);
      }
    }
    for (let at = 1; at <= full.length; at += 1) {
      const [head, tail] = [full.slice(0, at), full.slice(at)];
      for (const inserted of [...CONTROLS, ...KEPT, '\r\n\t', '\\', '/', '%0a', '%00']) {
        cases.add(`${head}${inserted}${tail}alert(1)`);
        cases.add(` \t${mixedCase(head)}${inserted}${tail}alert(1)`);
      }
      cases.add(`${head.slice(0, -1)}${percentEncoded(head.slice(-1))}${tail}alert(1)`);
    }
    // Fullwidth letters and colon, and U+017F, which case folding maps to `s`.
    cases.add(
      `${full.replaceAll(/[a-z:]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfe_e0))}1`
    );
    cases.add(`${scheme}\uff1aalert(1)`);
    cases.add(`${full.replace('s', '\u017f')}alert(1)`);
  }
  return [...cases];
}

/** What the URL parser of this runtime says, for a page at `https://example.com/`. */
export function parsesAsScriptUrl(url: string): boolean {
  try {
    return SCRIPT_PROTOCOLS.has(new URL(url, 'https://example.com/').protocol);
  } catch {
    return false; // Not a URL: a link to it goes nowhere.
  }
}
