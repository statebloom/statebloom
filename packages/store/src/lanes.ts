// The order in which `runStoreCore` hands requests to its core. PGlite runs one transaction at a time, so a
// click would wait for a whole sync batch if they shared one queue. There are two:
//
//   - the user's: writes, dismissals, subscriptions, windows and reads;
//   - the sync's: `sync` and `flush`.
//
// Each runs one request at a time, in the order they arrived. A request of the sync's lane starts, and a
// `sync` under way goes on to its next chunk, when no user request is left, or after
// USER_REQUESTS_PER_CHUNK of them. A user request that arrives during a chunk, or during one of several
// small batches, therefore waits for that one alone. A `flush` never passes a user request that arrived
// before it: `emit` then `flush` sends the write.
//
// What removes data or says who may send it (`revokeWorkspace`, `revokeProject` and `setAuth`), and `boot` and
// `dispose`, runs alone: after every request before it and before every one after it, of both lanes.
import type { StoreRequest } from './protocol.js';

/**
 * How many user requests may go ahead while a chunk of a sync waits. A page that opens subscribes to a
 * dozen or two queries, which should all be answered ahead of a batch. The number has to be finite, or
 * a page that keeps asking would stop the feed. A batch of 50,000 rows has 26 chunks (`SYNC_CHUNK_ROWS`),
 * so at most 26 times this many requests hold it up.
 */
export const USER_REQUESTS_PER_CHUNK = 32;

/** The lane of a request; `both` holds both. */
export type Lane = 'both' | 'sync' | 'user';

export function laneOf(kind: StoreRequest['kind']): Lane {
  switch (kind) {
    case 'boot':
    case 'dispose':
    case 'revokeWorkspace':
    case 'revokeProject':
    case 'setAuth':
      return 'both';
    case 'flush':
    case 'sync':
      return 'sync';
    case 'acknowledgeReject':
    case 'discardUnanswered':
    case 'emit':
    case 'inspect':
    case 'ping':
    case 'clearConflict':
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

/**
 * Resolves in a task of its own. An engine in memory never leaves the microtask queue, so the requests posted
 * to the worker meanwhile would not arrive before its work is over. Not with a timer: a browser makes nested
 * ones wait 4 ms each.
 */
export function nextTask(): Promise<void> {
  const { port1, port2 } = new MessageChannel();
  const { promise, resolve } = Promise.withResolvers<void>();
  port1.onmessage = () => {
    port1.close();
    resolve();
  };
  port2.postMessage(null);
  return promise;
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

  const isSyncsTurn = (): boolean =>
    sinceTurn >= USER_REQUESTS_PER_CHUNK ||
    (userRunning === undefined && stretches[0].user.length === 0);

  async function betweenChunks(): Promise<void> {
    isPaused = true;
    await nextTask();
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
      void sync.step.run(betweenChunks).then(async () => {
        if (now.sync.length > 0) await nextTask();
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
    if (end === undefined) return;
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
  };
}
