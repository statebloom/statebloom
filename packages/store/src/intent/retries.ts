// What the coordinator remembers of the writes whose attempts failed, one state for each write. In memory
// only, so the `statebloom_intents` row keeps its six statuses. The transitions are pure functions of a state; the
// collection below holds the states and the lists made of them.
//
// A write has no state until an attempt at it fails, and none again once it is settled or dropped, which
// `forget` does whatever the state is.

import type { IntentId } from '@statebloom/core';
import type { Intent } from '@statebloom/boundaries';
import type { IntentRetrying, SurfacedReject } from './coordinator.js';
import { rejectOf } from './machine.js';

/** The attempts made at a write so far. */
interface Tries {
  /** Those that count towards the cap. */
  readonly counted: number;
  /** `FailedRound.decisions` of the last one; undefined until the flush of the first has ended. */
  readonly decisions: number | undefined;
}

/** Where a write stands after a failed attempt. */
export type RetryState<V> =
  /**
   * On no list. Either the flush that got a `retry` verdict on it has not ended (`dueAt` is `Infinity`), or
   * its submit threw while the server decided nothing, and any flush may send it (`dueAt` is 0).
   */
  | (Tries & { readonly dueAt: number; readonly kind: 'unlisted' })
  /** Listed as retrying. No flush sends it before `dueAt`, `Infinity` while the flush goes on. */
  | (Tries & {
      readonly dueAt: number;
      readonly kind: 'waiting';
      readonly listed: IntentRetrying<V>;
    })
  /** Listed as retrying: any flush may send it, or one has. */
  | (Tries & { readonly kind: 'retrying'; readonly listed: IntentRetrying<V> })
  /** At the cap: no flush sends it until the user chooses. */
  | { readonly kind: 'unanswered'; readonly listed: SurfacedReject<V> };

/** One attempt of a flush that left its write undecided. */
export interface FailedAttempt<V extends object> {
  readonly it: Intent<Partial<V>>;
  /** Whether the server limits the rate of every write, which says nothing about this one. */
  readonly rateLimited: boolean;
  /** The delay of a `retry` verdict; undefined for a submit that threw. */
  readonly retryAfterMs: number | undefined;
}

/** What a flush knows of its failed attempts once it has ended. */
export interface FailedRound {
  /** When it ended. */
  readonly at: number;
  readonly cap: number;
  /** Whether the server decided another write in it. */
  readonly decided: boolean;
  /** How many writes the server has decided so far, in this flush or any other. */
  readonly decisions: number;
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
  switch (state?.kind) {
    case 'waiting':
    case 'retrying':
      return { ...state, dueAt, kind: 'waiting' };
    case 'unlisted':
      return { ...state, dueAt };
    default:
      return { counted: 0, decisions: undefined, dueAt, kind: 'unlisted' };
  }
}

/** A flush sends the write: it waits for no delay any more. */
export function onSent<V>(state: RetryState<V> | undefined): RetryState<V> | undefined {
  switch (state?.kind) {
    case 'unlisted':
      return { ...state, dueAt: 0 };
    case 'waiting': {
      const { counted, decisions, listed } = state;
      return { counted, decisions, kind: 'retrying', listed };
    }
    default:
      return state;
  }
}

/**
 * The flush of a failed attempt has ended. The attempt counts when the server decided another write in that
 * flush. A `retry` verdict that is no rate limit also counts when the server decided any write since the
 * attempt before: it works, and still has no answer for this write, which a flush of its own would never
 * show. A throw does not, since a connection that comes and goes has decisions in between too. Each attempt
 * needs a decision of its own, so an outage uses up one attempt at the most.
 *
 * A throw that does not count takes the write off the list, since nothing but the application sends it again.
 */
export function onFailed<V extends object>(
  state: RetryState<V> | undefined,
  { it, rateLimited, retryAfterMs }: FailedAttempt<V>,
  { at, cap, decided, decisions }: FailedRound
): RetryState<V> {
  const tries: Tries =
    state === undefined || state.kind === 'unanswered'
      ? { counted: 0, decisions: undefined }
      : state;
  const before = tries.counted;
  const isAnswer = retryAfterMs !== undefined && !rateLimited;
  const counts =
    decided || (isAnswer && tries.decisions !== undefined && decisions > tries.decisions);
  if (!counts && retryAfterMs === undefined) {
    return { counted: before, decisions, dueAt: 0, kind: 'unlisted' };
  }
  const attempts =
    state?.kind === 'waiting' || state?.kind === 'retrying' ? state.listed.attempt : before;
  const counted = counts ? before + 1 : before;
  if (counted >= cap) {
    return { kind: 'unanswered', listed: { ...rejectOf(it), reason: 'unanswered' } };
  }
  const listed = { ...rejectOf(it), attempt: attempts + 1 };
  return retryAfterMs === undefined
    ? { counted, decisions, kind: 'retrying', listed }
    : { counted, decisions, dueAt: at + retryAfterMs, kind: 'waiting', listed };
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
  fail(attempt: FailedAttempt<V>, round: FailedRound): boolean;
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
    fail: (attempt, round) =>
      set(attempt.it.id, onFailed(states.get(attempt.it.id), attempt, round)),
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
