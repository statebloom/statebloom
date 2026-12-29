// What the coordinator remembers of the writes whose attempts failed, one state for each write. In memory
// only, so the `intents` row keeps its six statuses. The transitions are pure functions of a state; the
// collection below holds the states and the lists made of them.
//
// A write has no state until an attempt at it fails, and none again once it is settled or dropped, which
// `forget` does whatever the state is.

import type { IntentId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import type { IntentRetrying, SurfacedReject } from './coordinator.js';
import { rejectOf } from './machine.js';

/** Where a write stands after a failed attempt. `counted` are the attempts that count towards the cap. */
export type RetryState<V> =
  /**
   * On no list. Either the flush that got a `retry` verdict on it has not ended (`dueAt` is `Infinity`), or
   * its submit threw while the server decided nothing, and any flush may send it (`dueAt` is 0).
   */
  | { readonly counted: number; readonly dueAt: number; readonly kind: 'unlisted' }
  /** Listed as retrying. No flush sends it before `dueAt`, `Infinity` while the flush goes on. */
  | {
      readonly counted: number;
      readonly dueAt: number;
      readonly kind: 'waiting';
      readonly listed: IntentRetrying<V>;
    }
  /** Listed as retrying: any flush may send it, or one has. */
  | { readonly counted: number; readonly kind: 'retrying'; readonly listed: IntentRetrying<V> }
  /** At the cap: no flush sends it until the user chooses. */
  | { readonly kind: 'unanswered'; readonly listed: SurfacedReject<V> };

/** What a flush knows of a failed attempt once it has ended. */
export interface FailedRound {
  /** When it ended. */
  readonly at: number;
  readonly cap: number;
  /** Whether the server decided another write in it, so that the attempt counts. */
  readonly counts: boolean;
}

/** When a write in `state` may be sent, `Infinity` when a flush may not decide that. */
function dueAtOf(state: RetryState<unknown> | undefined): number {
  switch (state?.kind) {
    case 'unlisted':
    case 'waiting':
      return state.dueAt;
    case 'unanswered':
      return Number.POSITIVE_INFINITY;
    default:
      return 0;
  }
}

/** A `retry` verdict arrived: no flush sends the write before the one that got the verdict has ended. */
export function onVerdict<V>(state: RetryState<V> | undefined): RetryState<V> {
  const dueAt = Number.POSITIVE_INFINITY;
  if (state?.kind === 'waiting' || state?.kind === 'retrying') {
    return { counted: state.counted, dueAt, kind: 'waiting', listed: state.listed };
  }
  return { counted: state?.kind === 'unlisted' ? state.counted : 0, dueAt, kind: 'unlisted' };
}

/** A flush sends the write: it waits for no delay any more. */
export function onSent<V>(state: RetryState<V> | undefined): RetryState<V> | undefined {
  switch (state?.kind) {
    case 'unlisted':
      return { ...state, dueAt: 0 };
    case 'waiting':
      return { counted: state.counted, kind: 'retrying', listed: state.listed };
    default:
      return state;
  }
}

/**
 * The flush in which an attempt at `it` failed has ended. `retryAfterMs` is the delay of a `retry` verdict,
 * undefined for a submit that threw. A throw that does not count takes the write off the list, since
 * nothing but the application sends it again.
 */
export function onFailed<V extends object>(
  state: RetryState<V> | undefined,
  it: Intent<Partial<V>>,
  retryAfterMs: number | undefined,
  { at, cap, counts }: FailedRound
): RetryState<V> | undefined {
  const before = state === undefined || state.kind === 'unanswered' ? 0 : state.counted;
  if (!counts && retryAfterMs === undefined) {
    return before === 0 ? undefined : { counted: before, dueAt: 0, kind: 'unlisted' };
  }
  const attempts =
    state?.kind === 'waiting' || state?.kind === 'retrying' ? state.listed.attempt : before;
  const counted = counts ? before + 1 : before;
  if (counted >= cap) {
    return { kind: 'unanswered', listed: { ...rejectOf(it), reason: 'unanswered' } };
  }
  const listed = { ...rejectOf(it), attempt: attempts + 1 };
  return retryAfterMs === undefined
    ? { counted, kind: 'retrying', listed }
    : { counted, dueAt: at + retryAfterMs, kind: 'waiting', listed };
}

/** The list a write in `state` is on. */
function listOf(state: RetryState<unknown> | undefined): 'retrying' | 'unanswered' | undefined {
  switch (state?.kind) {
    case 'retrying':
    case 'waiting':
      return 'retrying';
    case 'unanswered':
      return 'unanswered';
    default:
      return undefined;
  }
}

/** The entry the lists show for a write in `state`. */
function entryOf(state: RetryState<unknown> | undefined): object | undefined {
  return state === undefined || state.kind === 'unlisted' ? undefined : state.listed;
}

/** The retry states of a coordinator's writes, by intent id. */
export interface Retries<V extends object> {
  clear(): void;
  /** When the write may be sent: 0 for at once, `Infinity` for not before its flush or the user says so. */
  dueAt(id: IntentId): number;
  /** Applies {@link onFailed}. True when a list changed. */
  fail(it: Intent<Partial<V>>, retryAfterMs: number | undefined, round: FailedRound): boolean;
  /** Forgets everything about the write, whichever state it is in. */
  forget(id: IntentId): void;
  isUnanswered(id: IntentId): boolean;
  /** The writes being retried, in the order they were listed; the same array until one changes. */
  retrying(): ReadonlyArray<IntentRetrying<V>>;
  readonly retryingCount: number;
  /** Applies {@link onSent}. */
  sent(id: IntentId): void;
  /** The writes at the cap, in the order they got there; the same array until one changes. */
  unanswered(): ReadonlyArray<SurfacedReject<V>>;
  /** Applies {@link onVerdict}. */
  verdict(id: IntentId): void;
}

export function createRetries<V extends object>(): Retries<V> {
  const states = new Map<IntentId, RetryState<V>>();
  // Read after every ack, so it is counted along.
  let retryingCount = 0;
  let retrying: ReadonlyArray<IntentRetrying<V>> | undefined;
  let unanswered: ReadonlyArray<SurfacedReject<V>> | undefined;

  /** Puts `next` in place of the write's state. True when a list changed. */
  function set(id: IntentId, next: RetryState<V> | undefined): boolean {
    const state = states.get(id);
    const from = listOf(state);
    const to = listOf(next);
    // A write new on a list is its last one: a `set` alone would keep the place it had before.
    if (from !== to || next === undefined) states.delete(id);
    if (next !== undefined) states.set(id, next);
    if (from !== to) retryingCount += Number(to === 'retrying') - Number(from === 'retrying');
    if (entryOf(state) === entryOf(next)) return false;
    if (from === 'retrying' || to === 'retrying') retrying = undefined;
    if (from === 'unanswered' || to === 'unanswered') unanswered = undefined;
    return true;
  }

  return {
    clear() {
      states.clear();
      retryingCount = 0;
      retrying = undefined;
      unanswered = undefined;
    },
    dueAt: (id) => dueAtOf(states.get(id)),
    fail: (it, retryAfterMs, round) =>
      set(it.id, onFailed(states.get(it.id), it, retryAfterMs, round)),
    forget(id) {
      set(id, undefined);
    },
    isUnanswered: (id) => states.get(id)?.kind === 'unanswered',
    retrying() {
      retrying ??= [...states.values()].flatMap((state) =>
        state.kind === 'waiting' || state.kind === 'retrying' ? [state.listed] : []
      );
      return retrying;
    },
    get retryingCount() {
      return retryingCount;
    },
    sent(id) {
      set(id, onSent(states.get(id)));
    },
    unanswered() {
      unanswered ??= [...states.values()].flatMap((state) =>
        state.kind === 'unanswered' ? [state.listed] : []
      );
      return unanswered;
    },
    verdict(id) {
      set(id, onVerdict(states.get(id)));
    },
  };
}
