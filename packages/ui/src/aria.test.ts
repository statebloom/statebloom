// Pure-logic coverage for `composeDescribedBy`, the DOM-free helper that input, textarea, otp-input
// and date-picker use to build a stable `aria-describedby` from an ordered list of candidate ids.
// No DOM is involved, so this file runs without jsdom.
import { describe, expect, it } from 'vitest';
import { composeDescribedBy } from './aria.js';

describe('composeDescribedBy', () => {
  it('returns undefined (not an empty string) when every candidate is absent', () => {
    expect(composeDescribedBy()).toBeUndefined();
    expect(composeDescribedBy(undefined)).toBeUndefined();
    expect(composeDescribedBy(undefined, undefined)).toBeUndefined();
  });

  it('returns a single id unwrapped when only one candidate is present', () => {
    expect(composeDescribedBy('hint-id')).toBe('hint-id');
    expect(composeDescribedBy(undefined, 'error-id')).toBe('error-id');
  });

  it('joins multiple present ids with a single space, preserving call order', () => {
    expect(composeDescribedBy('hint-id', 'error-id')).toBe('hint-id error-id');
    // Order is caller-controlled, never alphabetized or otherwise reordered: a caller that wants the
    // error announced first passes it first.
    expect(composeDescribedBy('error-id', 'hint-id')).toBe('error-id hint-id');
  });

  it('drops absent candidates from the middle without leaving a double space', () => {
    expect(composeDescribedBy('a', undefined, 'c')).toBe('a c');
  });

  it('treats an empty string candidate the same as absent', () => {
    expect(composeDescribedBy('', 'error-id')).toBe('error-id');
    expect(composeDescribedBy('')).toBeUndefined();
  });
});
