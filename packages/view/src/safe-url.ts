// The check that keeps a link from running script. A `javascript:` or `vbscript:` link runs its body
// in the page, and a `data:` link opens a document its author wrote. Every other scheme passes, and
// so does every relative URL. The guard of `render()` (`script-sinks.ts`) reads the scheme here too,
// and refuses the first two only.
//
// The scheme is read as the URL parser reads it (https://url.spec.whatwg.org/#concept-basic-url-parser):
//   - Leading U+0000 to U+0020 is skipped. Nothing else is: a leading no-break space or byte order
//     mark, which `trim()` would remove, makes the URL relative.
//   - Tab, line feed and carriage return are removed wherever they are.
//   - Case is ignored, for ASCII letters only (a RegExp with `i` and without `u`).
// Text only: no DOM and no base URL, so it also runs on a server. `safe-url.test.ts` compares it with
// the engine's own parser.
//
// The report is development-only: it is reached only from a bare `process.env.NODE_ENV` branch, so a
// production bundle drops it (`safe-url.node.test.ts`).
import { SCRIPT_URL_REFUSED } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

// oxlint-disable-next-line no-control-regex -- the URL parser skips exactly these
const SKIPPED_BY_URL_PARSER = /^[\0- ]+|[\t\n\r]/g;
const SCRIPT_SCHEME = /^(?:javascript|vbscript):/i;
// Settles most URLs without a copy.
// oxlint-disable-next-line no-control-regex -- as above
const MAY_RUN_SCRIPT = /^[\0- ]*[jv]/i;
const DATA_SCHEME = /^data:/i;

/** `url` without the characters the URL parser skips, so its scheme is what it starts with. */
export function urlStart(url: string): string {
  return url.replaceAll(SKIPPED_BY_URL_PARSER, '');
}

/** Whether the URL parser would read `url` as `javascript:` or `vbscript:`, which `render()` refuses. */
export function runsScript(url: string): boolean {
  return MAY_RUN_SCRIPT.test(url) && SCRIPT_SCHEME.test(urlStart(url));
}

/** Whether `prefix` is a script URL, or text added to its end could make it one. */
export function couldBecomeScriptUrl(prefix: string): boolean {
  const start = urlStart(prefix).toLowerCase();
  return runsScript(start) || 'javascript:'.startsWith(start) || 'vbscript:'.startsWith(start);
}

/** Whether the URL parser would read `url` as `javascript:`, `vbscript:` or `data:`. */
export function isScriptUrl(url: string): boolean {
  return runsScript(url) || DATA_SCHEME.test(urlStart(url));
}

// A template that renders again passes the same URL again: still one mistake.
const reported = new Set<string>();

function reportRefusal(url: string): void {
  if (reported.has(url)) return;
  reported.add(url);
  emitDiagnostic({
    code: SCRIPT_URL_REFUSED.code,
    // The URL is untrusted and may hold private data, so it is not printed.
    message:
      'safeUrl() refused a URL that could run script (javascript:, vbscript: or data:), so the link ' +
      `has no destination. Use another scheme, or a <button> for an action. See: ${SCRIPT_URL_REFUSED.url}.`,
    severity: 'warn',
  });
}

/**
 * Check a link's URL before it is written: returns `url` unchanged, or `undefined` when following it
 * could run script (`javascript:`, `vbscript:` and `data:`). The scheme is read as the browser reads
 * it, so leading spaces, embedded line breaks and mixed case do not hide it. Relative URLs and every
 * other scheme pass.
 *
 * ```ts
 * html`<a href=${ifDefined(safeUrl(profile.website))}>Website</a>`;
 * ```
 *
 * Development builds report each refused URL once (SB208), without printing it. `safeUrl` does not
 * check where a URL leads: `//other.example` passes. It is for links and other navigation. An
 * `<img src>` runs no script, so a `data:` image needs no check.
 */
export function safeUrl(url: string): string | undefined {
  // Untyped code can pass a `URL`, an array or `undefined`. Convert it once, as an attribute binding
  // would, so the text that is checked is the text that is written.
  const text = String(url ?? '');
  if (!isScriptUrl(text)) return text;
  // A bare `process.env.NODE_ENV` read in a `try`: only the bare expression folds in a production
  // bundle, and a page with no `process` (an import map) gets no warning (see `flush-trace.ts`).
  try {
    if (process.env.NODE_ENV !== 'production') reportRefusal(text);
  } catch (error) {
    if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
      throw error;
    }
  }
  return undefined;
}
