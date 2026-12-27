// PII redaction, enforced by the type system. A `Redacted` value can only be
// produced by `redact()`, so it is impossible to place raw params into a trace event
// without first stripping string content. Numbers/booleans pass through (window and
// pagination params are the useful, non-PII signal for perf debugging); strings — which
// carry titles, names, free text — are replaced with a type tag; structure is preserved
// so the dev inspector can still render the shape.

import type { Brand } from '@statebloom/core';

/** Opaque, redacted payload. The brand makes redaction unforgeable. */
export type Redacted = Brand<unknown, 'Redacted'>;

const STRING_TAG = '‹str›';
const FN_TAG = '‹fn›';
const SYMBOL_TAG = '‹sym›';
const NUM_TAG = '‹num›';
const BOOL_TAG = '‹bool›';
const MAX_DEPTH = 4;

/** Options for {@link redact}. */
export interface RedactOptions {
  /**
   * `'keep'` (default): booleans pass through. `'tag'`: a boolean becomes a type tag that does not
   * say which value it was, for user payloads such as an intent `change`, where a flag (a consent, a
   * diagnosis) is as private as a string.
   */
  booleans?: 'keep' | 'tag';
  /**
   * `'keep'` (default): numbers pass through and bigints become numbers — right for projection
   * params, where window and pagination values are the useful non-PII signal. `'tag'`: numbers and
   * bigints become a type tag too, for user payloads such as an intent `change`, where a
   * number (a salary, a phone number, an OTP) is as private as a string.
   */
  numbers?: 'keep' | 'tag';
}

function redactValue(value: unknown, depth: number, options: RedactOptions): unknown {
  if (value === null || value === undefined) return value;
  switch (typeof value) {
    case 'number':
      return options.numbers === 'tag' ? NUM_TAG : value;
    case 'boolean':
      return options.booleans === 'tag' ? BOOL_TAG : value;
    case 'bigint':
      return options.numbers === 'tag' ? NUM_TAG : Number(value);
    case 'string':
      return STRING_TAG;
    case 'function':
      return FN_TAG;
    case 'symbol':
      return SYMBOL_TAG; // never `toString()`: `Symbol('secret')` would leak its description
    case 'object': {
      if (depth >= MAX_DEPTH) return '‹…›';
      if (Array.isArray(value)) {
        return value.slice(0, 50).map((v) => redactValue(v, depth + 1, options));
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        // defineProperty, not `out[k] =`: an own `"__proto__"` key (e.g. from JSON.parse) would
        // otherwise hit the Object.prototype setter and swap `out`'s prototype instead of copying.
        Object.defineProperty(out, k, {
          value: redactValue(v, depth + 1, options),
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

/** Strip string/PII content from arbitrary params, preserving numbers and booleans unless
 * `options` tags them. */
export function redact(value: unknown, options: RedactOptions = {}): Redacted {
  return redactValue(value, 0, options) as Redacted;
}
