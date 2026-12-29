// What an element does with a value it cannot use (ADR-0041 §2): the default, and in development
// SB302. The declared elements report through `emitInvalidValue`; the compound elements, which have
// no declaration, read their attributes and properties with `choiceValue` and `numberValue`.
import { INVALID_ATTRIBUTE_VALUE } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

export function emitInvalidValue(
  host: Element,
  attribute: string,
  value: string,
  expected: string
): void {
  emitDiagnostic({
    code: INVALID_ATTRIBUTE_VALUE.code,
    message:
      `<${host.localName}> cannot use ${JSON.stringify(value)} as "${attribute}": ${expected}. ` +
      `It uses the default. See: ${INVALID_ATTRIBUTE_VALUE.url}.`,
    nodeName: host.localName,
    severity: 'warn',
  });
}

const reported = new WeakMap<Element, Set<string>>();

/** What the parsers below tell the report: the choices, or whether a number has to be above zero. The
 * text is written here, so that a production bundle drops it with the report. */
type Expected = readonly string[] | boolean;

/** Report each unusable value of an element once, however often a host writes it. */
function reportOnce(host: Element, attribute: string, value: unknown, expected: Expected): void {
  let seen = reported.get(host);
  if (seen === undefined) {
    seen = new Set();
    reported.set(host, seen);
  }
  const text = String(value);
  const key = `${attribute}=${text}`;
  if (seen.has(key)) return;
  seen.add(key);
  // not-ui-text: a diagnostic
  const number = `expected a number${expected === true ? ' above 0' : ''}`;
  const choices =
    typeof expected === 'boolean'
      ? undefined
      : expected.map((choice) => JSON.stringify(choice)).join(', ');
  // not-ui-text: a diagnostic
  emitInvalidValue(host, attribute, text, choices === undefined ? number : `expected ${choices}`);
}

// A bare `process.env.NODE_ENV` read in a `try`, as in `name-check-gate.ts`: a production bundle
// drops the report. A page with no `process` gets it.
let report: typeof reportOnce | undefined;
try {
  if (process.env.NODE_ENV !== 'production') report = reportOnce;
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
  report = reportOnce;
}

/** `value` when it is one of `choices`, else `fallback`. `null` and `undefined` are no value. */
export function choiceValue<T extends string>(
  host: Element,
  attribute: string,
  value: unknown,
  choices: readonly T[],
  fallback: T
): T {
  if (choices.includes(value as T)) return value as T;
  if (value !== null && value !== undefined) report?.(host, attribute, value, choices);
  return fallback;
}

/** `value` as a finite number, else `fallback`. An empty one counts as absent, as in HTML.
 * `positive` also rejects zero and below. */
export function numberValue(
  host: Element,
  attribute: string,
  value: unknown,
  fallback: number,
  positive = false
): number {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
    return fallback;
  }
  const number = Number(value);
  if (Number.isFinite(number) && (!positive || number > 0)) return number;
  report?.(host, attribute, value, positive);
  return fallback;
}
