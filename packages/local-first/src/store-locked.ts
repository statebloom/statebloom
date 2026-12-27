// The offline limit as both sides of the worker know it; `offline-limit.ts` is the worker's side. Kept
// apart from it, and from `protocol.ts`, so that a page loads this alone.

/**
 * `context.failure` of an `error` event: the store core refused a request because the store is locked,
 * past its `offlineLimitMs`. The other fields of `context` are those of a `'request'` failure.
 */
export const STORE_LOCKED_FAILURE = 'store-locked';

/**
 * A read or a write of a store that is locked: its application gave `offlineLimitMs`, and has not
 * called `confirmAccess()` for longer than that. Nothing was read or stored, and nothing is deleted. The
 * message is fixed.
 */
export class StoreLockedError extends Error {
  readonly failure = STORE_LOCKED_FAILURE;

  constructor() {
    super('[store] the local store is locked: access was not confirmed for too long');
    this.name = 'StoreLockedError';
  }
}

/**
 * How far a clock may fall behind the latest time it has shown: a device corrects its clock by seconds.
 * One set back by more would make the store look younger than it is.
 */
export const CLOCK_TOLERANCE_MS = 5 * 60_000;
