// PII redaction, enforced by the type system. A `Redacted` value can only be
// produced by `redact()`, so it is impossible to place raw params into a trace event
// without first stripping user content. Strings (titles, names, free text), numbers (phone
// and account numbers, salaries) and keys that are not plain identifiers are replaced with a
// tag; structure is preserved so the dev inspector can still render the shape. The window and
// pagination numbers that make a trace useful for performance work stay readable.

import type { Brand } from '@statebloom/core';

/** Opaque, redacted payload. The brand makes redaction unforgeable. */
export type Redacted = Brand<unknown, 'Redacted'>;

const STRING_TAG = '‹str›';
const FN_TAG = '‹fn›';
const SYMBOL_TAG = '‹sym›';
const NUM_TAG = '‹num›';
const BOOL_TAG = '‹bool›';
const BINARY_TAG = '‹bin›';
const MAX_DEPTH = 4;

// The only params whose number is worth reading, so the only ones that keep it: the window and
// pagination names, and the counts StateBloom's own spans carry. A name is not proof of what a
// value is, so it must also be an integer no larger than MAX_PARAM, which rules out most phone
// and account numbers.
const PARAM_NAMES: ReadonlySet<string> = new Set([
  'changes',
  'count',
  'deltas',
  'end',
  'limit',
  'offset',
  'start',
]);
const MAX_PARAM = 10_000_000;

// A key that reads as a field name. Any other key can be data itself (an email, a phone number).
const PLAIN_KEY = /^[A-Za-z_$][\w$-]{0,63}$/;

/** Options for {@link redact}. */
export interface RedactOptions {
  /**
   * `'keep'` (default): booleans pass through. `'tag'`: a boolean becomes a type tag that does not
   * say which value it was, for user payloads such as an intent `change`, where a flag (a consent, a
   * diagnosis) is as private as a string.
   */
  booleans?: 'keep' | 'tag';
  /**
   * Omitted (default): a number stays only when it is a direct member of the params named
   * `changes`, `count`, `deltas`, `end`, `limit`, `offset` or `start`, and is an integer from 0 to
   * 10,000,000; every other number and every bigint becomes a type tag. `'tag'`: those become a
   * tag too, for user payloads such as an intent `change`, where any number can be private.
   * `'keep'`: every number passes through and bigints become numbers. Only for values that are
   * not user data, such as measured durations.
   */
  numbers?: 'keep' | 'tag';
}

function keepsNumber(name: string | undefined, value: number): boolean {
  return (
    name !== undefined &&
    PARAM_NAMES.has(name) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_PARAM
  );
}

/** `name` is the key of a direct member of the params, and `undefined` anywhere else. */
function redactValue(
  value: unknown,
  depth: number,
  options: RedactOptions,
  name?: string
): unknown {
  if (value === null || value === undefined) return value;
  switch (typeof value) {
    case 'number':
      if (options.numbers === 'keep') return value;
      return options.numbers !== 'tag' && keepsNumber(name, value) ? value : NUM_TAG;
    case 'boolean':
      return options.booleans === 'tag' ? BOOL_TAG : value;
    case 'bigint':
      return options.numbers === 'keep' ? Number(value) : NUM_TAG;
    case 'string':
      return STRING_TAG;
    case 'function':
      return FN_TAG;
    case 'symbol':
      return SYMBOL_TAG; // never `toString()`: `Symbol('secret')` would leak its description
    case 'object': {
      // A typed array's entries are its bytes, one per element and without the arrays' cap.
      if (ArrayBuffer.isView(value)) return BINARY_TAG;
      if (depth >= MAX_DEPTH) return '‹…›';
      if (Array.isArray(value)) {
        return value.slice(0, 50).map((v) => redactValue(v, depth + 1, options));
      }
      const out: Record<string, unknown> = {};
      // Numbered, so that two tagged keys stay two entries.
      let taggedKeys = 0;
      for (const [k, v] of Object.entries(value)) {
        // defineProperty, not `out[k] =`: an own `"__proto__"` key (e.g. from JSON.parse) would
        // otherwise hit the Object.prototype setter and swap `out`'s prototype instead of copying.
        Object.defineProperty(out, PLAIN_KEY.test(k) ? k : `‹key ${++taggedKeys}›`, {
          value: redactValue(v, depth + 1, options, depth === 0 ? k : undefined),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      return out;
    }
    default:
      return '‹?›';
  }
}

/** Strip PII from arbitrary params: strings, numbers, bigints and keys that are not plain
 * identifiers become tags, except the window and count numbers {@link RedactOptions.numbers}
 * names. Booleans pass through unless `options` tags them. */
export function redact(value: unknown, options: RedactOptions = {}): Redacted {
  return redactValue(value, 0, options) as Redacted;
}
