// The order in which the leader hands requests to its core. PGlite runs one transaction at a time, so a
// click would wait for a whole sync batch if they shared one queue. There are two:
//
//   - the user's: writes, dismissals, subscriptions, windows and the reads of a page;
//   - the sync's: `sync` and `flush`.
//
// Each runs one request at a time, in the order they arrived. A request of the sync's lane starts, and a
// `sync` under way goes on to its next chunk, when no user request is left, or after
// USER_REQUESTS_PER_CHUNK of them. A user request that arrives during a chunk therefore waits for that
// chunk alone. A `flush` never passes a user request that arrived before it: `emit` then `flush` sends
// the write.
//
// What changes whose data the store holds, or who may send it (`evict`, `evict-project`, `setAuth`,
// `boot`, `dispose` and `wipe`), runs alone: after every request before it and before every one after it,
// of both lanes. `confirmAccess` can unlock the store and is in the user's lane all the same: an
// application may confirm at every answer of its server, and a click must not wait for a whole batch each
// time. A `sync` posted behind it can overtake it only after USER_REQUESTS_PER_CHUNK others.
import type { StoreRequest } from '../protocol.js';

/**
 * How many user requests may go ahead while a chunk of a sync waits. A page that opens subscribes to a
 * dozen or two queries, which should all be answered ahead of a batch. The number has to be finite, or
 * a tab that keeps asking would stop the feed. A batch of 50,000 rows has 26 chunks (`SYNC_CHUNK_ROWS`),
 * so at most 26 times this many requests hold it up.
 */
export const USER_REQUESTS_PER_CHUNK = 32;

/** The lane of a request; `both` holds both. */
export type Lane = 'both' | 'sync' | 'user';

export function laneOf(kind: StoreRequest['kind']): Lane {
  switch (kind) {
    case 'boot':
    case 'dispose':
    case 'evict':
    case 'evict-project':
    case 'setAuth':
    case 'wipe':
      return 'both';
    case 'flush':
    case 'sync':
      return 'sync';
    case 'acknowledgeReject':
    case 'confirmAccess':
    case 'discardUnanswered':
    case 'emit':
    case 'inspect':
    case 'ping':
    case 'resolveConflict':
    case 'retryUnanswered':
    case 'setWindow':
    case 'subscribe':
    case 'subscribeSyncState':
    case 'unsubscribe':
    case 'unsubscribeSyncState':
      return 'user';
  }
}

/** One request in a lane. */
export interface Step {
  /** Whether it waits for every user request that was added before it. */
  readonly followsWrites?: boolean;
  readonly lane: Lane;
  /**
   * Runs it. It must not reject. A step of the sync's lane that has several chunks awaits
   * `betweenChunks` before each one after the first.
   */
  run(betweenChunks: () => Promise<void>): Promise<void>;
}

export interface Lanes {
  add(step: Step): void;
  /** Take out a user step that has not started. */
  drop(step: Step): void;
  /** Resolves once no step is waiting or running. */
  idle(): Promise<void>;
}

interface Placed {
  /** Its place among all steps, in the order they were added. */
  readonly at: number;
  readonly step: Step;
}

/** The steps between two that hold both lanes. */
interface Stretch {
  /** The step behind these that holds both lanes. */
  end?: Step;
  readonly sync: Placed[];
  readonly user: Placed[];
}

export function createLanes(): Lanes {
  const stretches: [Stretch, ...Stretch[]] = [{ sync: [], user: [] }];
  let added = 0;
  let userRunning: Placed | undefined;
  let isSyncRunning = false;
  let isHeld = false; // by a step that holds both
  // The user steps finished while the sync's lane waits for its turn.
  let sinceTurn = 0;
  let isPaused = false; // the sync step that runs is between two chunks
  let resume: (() => void) | undefined; // ends the pause, once it may end
  let isPumpDue = false;
  const waiters: Array<() => void> = [];

  const isSyncsTurn = (): boolean =>
    sinceTurn >= USER_REQUESTS_PER_CHUNK ||
    (userRunning === undefined && stretches[0].user.length === 0);

  async function betweenChunks(): Promise<void> {
    isPaused = true;
    // A task of its own: an engine in memory never leaves the microtask queue, so the requests posted
    // to the worker meanwhile would not arrive before the batch is over.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { promise, resolve } = Promise.withResolvers<void>();
    resume = resolve;
    pump();
    await promise;
  }

  function mayStart({ at, step }: Placed): boolean {
    if (!isSyncsTurn()) return false;
    const earliest = userRunning ?? stretches[0].user[0];
    return step.followsWrites !== true || earliest === undefined || earliest.at > at;
  }

  function pump(): void {
    if (isHeld) return;
    const [now] = stretches;
    // The sync's lane first: when it is its turn, the next user request comes after it.
    const [sync] = now.sync;
    if (resume !== undefined && isSyncsTurn()) {
      resume();
      resume = undefined;
      isPaused = false;
      sinceTurn = 0;
    }
    if (!isSyncRunning && sync !== undefined && mayStart(sync)) {
      now.sync.shift();
      sinceTurn = 0;
      isSyncRunning = true;
      void sync.step.run(betweenChunks).then(() => {
        isSyncRunning = false;
        pump();
      });
    }
    if (userRunning === undefined && !(isPaused && sinceTurn >= USER_REQUESTS_PER_CHUNK)) {
      userRunning = now.user.shift();
      void userRunning?.step.run(betweenChunks).then(() => {
        userRunning = undefined;
        if (isPaused || (!isSyncRunning && now.sync.length > 0)) sinceTurn += 1;
        pump();
      });
    }
    if (isSyncRunning || userRunning !== undefined || now.sync.length > 0) return;
    const { end } = now;
    if (end === undefined) {
      for (const resolve of waiters.splice(0)) resolve();
      return;
    }
    stretches.shift(); // there is one behind `end`
    isHeld = true;
    void end.run(betweenChunks).then(() => {
      isHeld = false;
      pump();
    });
  }

  /** Not at once: what one task adds is seen together. */
  function pumpSoon(): void {
    if (isPumpDue) return;
    isPumpDue = true;
    queueMicrotask(() => {
      isPumpDue = false;
      pump();
    });
  }

  return {
    add(step) {
      const last = stretches.at(-1) ?? stretches[0];
      if (step.lane === 'both') {
        last.end = step;
        stretches.push({ sync: [], user: [] });
      } else last[step.lane].push({ at: added++, step });
      pumpSoon();
    },
    drop(step) {
      for (const { user } of stretches) {
        const index = user.findIndex((it) => it.step === step);
        if (index >= 0) user.splice(index, 1);
      }
      pumpSoon();
    },
    idle() {
      const { promise, resolve } = Promise.withResolvers<void>();
      waiters.push(resolve);
      pumpSoon();
      return promise;
    },
  };
}
