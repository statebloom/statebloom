// When the coordinator sends a write again after an attempt that got no answer, and what that costs.
// The clock is faked, so the coordinator's own `setTimeout` and the submit port are driven by hand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asEntityId, asIntentId, asWorkspaceId } from '@statebloom/core';
import { countVisitsUntil } from '../test/count-visits.js';
import {
  createWritePathCoordinator,
  type CoordinatorOptions,
  type WritePathCoordinator,
} from './coordinator.js';
import { createLog, type ServerResult } from './machine.js';

interface Task {
  note?: string;
  title: string;
}

type Answer = ServerResult<Task>;

const ACK: Answer = { kind: 'ack', serverRevision: 2, rebaseSiblings: true };
const shed = (retryAfterMs: number): Answer => ({ kind: 'retry', retryAfterMs });

/** A coordinator over the tasks `ids`, whose port asks `answer` and records when each write was sent. */
function setup(
  ids: ReadonlyArray<string>,
  answer: (id: string, attempt: number, signal?: AbortSignal) => Answer | Promise<Answer>,
  options: Partial<CoordinatorOptions<Task, string>> = {}
) {
  const sent: Array<{ at: number; id: string }> = [];
  const attempts = new Map<string, number>();
  const start = performance.now();
  const c = createWritePathCoordinator<Task, string>({
    entities: { tasks: 'id' },
    initial: createLog<Task>({
      tasks: Object.fromEntries(ids.map((id) => [id, { revision: 1, value: { title: 'base' } }])),
    }),
    persistence: { write: async () => {} },
    submit: {
      async submit(intent, signal) {
        const { id } = intent;
        const attempt = (attempts.get(id) ?? 0) + 1;
        attempts.set(id, attempt);
        sent.push({ at: performance.now() - start, id });
        return answer(id, attempt, signal);
      },
    },
    workspaceId: asWorkspaceId('11111111-1111-1111-1111-111111111111'),
    ...options,
  });
  return {
    c,
    /** Makes one edit of each task, named after it. */
    async edit(...edited: string[]) {
      for (const id of edited) await c.emit(editOf(id));
    },
    sent,
    /** The writes sent since the last call. */
    sentNow: () => sent.splice(0).map((it) => it.id),
  };
}

/**
 * The option `scheduleRetry` on the faked clock, and how many of its timers wait. `vi.getTimerCount` is
 * no answer to that: it counts every faked timer of the worker, whoever made it.
 */
function retryTimer() {
  let waiting = 0;
  return {
    scheduleRetry(fn: () => void, delayMs: number): void {
      waiting += 1;
      setTimeout(() => {
        waiting -= 1;
        fn();
      }, delayMs);
    },
    waiting: () => waiting,
  };
}

const editOf = (id: string) => ({
  id: asIntentId(id),
  entityTable: 'tasks',
  entityId: asEntityId(id),
  change: { title: 'edited' },
  op: 'update' as const,
  expectedRevision: 1,
  auditLabel: 'task.title.update',
  createdAt: 1,
});

const statuses = (c: WritePathCoordinator<Task>) => c.snapshot().intents.map((it) => it.status);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the timer of the writes that wait', () => {
  it('is one for all the writes a flush got the same delay for', async () => {
    const ids = ['a', 'b', 'c', 'd'];
    const scheduleRetry = vi.fn((fn: () => void, delayMs: number) => void setTimeout(fn, delayMs));
    const { c, edit, sentNow } = setup(ids, (_id, attempt) => (attempt === 1 ? shed(2000) : ACK), {
      scheduleRetry,
    });
    await edit(...ids);
    await c.flush();
    expect(scheduleRetry.mock.calls.map(([, delayMs]) => delayMs)).toEqual([2000]);
    expect(sentNow()).toEqual(ids);

    await vi.advanceTimersByTimeAsync(1999);
    expect(sentNow()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sentNow()).toEqual(ids);
    expect(statuses(c)).toEqual(ids.map(() => 'confirmed'));
    expect(scheduleRetry).toHaveBeenCalledTimes(1);
  });

  it('sends each write once its own delay is over, whichever was given first', async () => {
    const delays: Record<string, number> = { a: 9000, b: 3000, c: 5000 };
    const { scheduleRetry, waiting } = retryTimer();
    const { c, edit, sent } = setup(
      ['a', 'b', 'c'],
      (id, attempt) => (attempt === 1 ? shed(delays[id] ?? 0) : ACK),
      { scheduleRetry }
    );
    await edit('a');
    await c.flush();
    await vi.advanceTimersByTimeAsync(1000);
    await edit('b', 'c');
    await c.flush();
    await vi.advanceTimersByTimeAsync(20_000);

    expect(sent).toEqual([
      { at: 0, id: 'a' },
      { at: 1000, id: 'b' },
      { at: 1000, id: 'c' },
      { at: 4000, id: 'b' },
      { at: 6000, id: 'c' },
      { at: 9000, id: 'a' },
    ]);
    expect(waiting()).toBe(0);
  });
});

describe('a delay no timer can wait out', () => {
  const DELAYS = [0, 0.5, -5000, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31];

  it.each(DELAYS)('of %d ms sends the write again after the default one', async (delayMs) => {
    const { c, edit, sent } = setup(['a'], (_id, attempt) => (attempt < 3 ? shed(delayMs) : ACK));
    await edit('a');
    await c.flush();
    await vi.advanceTimersByTimeAsync(4000);
    expect(sent.map((it) => it.at)).toEqual([0, 2000, 4000]);
    expect(statuses(c)).toEqual(['confirmed']);
  });

  it.each(DELAYS)('of %d ms holds a rate limit for the default one', async (delayMs) => {
    const limited: Answer = { kind: 'retry', retryAfterMs: delayMs, rateLimited: true };
    const { c, edit, sent } = setup(['a', 'b'], (id, attempt) =>
      id === 'a' && attempt < 3 ? limited : ACK
    );
    await edit('a', 'b');
    await c.flush();
    await vi.advanceTimersByTimeAsync(4000);
    expect(sent.map((it) => [it.id, it.at])).toEqual([
      ['a', 0],
      ['a', 2000],
      ['a', 4000],
      ['b', 4000],
    ]);
  });

  it('is not the longest a timer can: that one is waited out', async () => {
    const scheduleRetry = vi.fn();
    const { c, edit } = setup(['a'], () => shed(2 ** 31 - 1), { scheduleRetry });
    await edit('a');
    await c.flush();
    expect(scheduleRetry).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 2 ** 31 - 1);
  });
});

describe('a number the coordinator cannot use', () => {
  it.each<readonly [keyof CoordinatorOptions<Task>, number]>([
    ...[Number.POSITIVE_INFINITY, Number.NaN, 0, -1, 2 ** 31].map(
      (ms) => ['submitTimeoutMs', ms] as const
    ),
    ...[Number.NaN, 0, -1, 1.5].map((cap) => ['retryAttemptCap', cap] as const),
  ])('is refused by its name: %s %d', (name, value) => {
    const make = () => setup([], () => ACK, { [name]: value });
    expect(make).toThrow(RangeError);
    expect(make).toThrow(`${name} cannot be ${value}`);
  });

  it('is neither the longest timer nor a retryAttemptCap of Infinity, which gives no write up', async () => {
    const { c, edit } = setup(['a', 'b'], (id) => (id === 'a' ? shed(1000) : ACK), {
      retryAttemptCap: Number.POSITIVE_INFINITY,
      submitTimeoutMs: 2 ** 31 - 1,
    });
    await edit('a', 'b');
    await c.flush();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(c.listRejects()).toEqual([]);
    expect(c.listRetrying()).toHaveLength(1);
  });
});

describe('the attempts that count towards the cap', () => {
  it('are none of a server outage: every write is sent again until the server is back', async () => {
    const ids = ['a', 'b', 'c'];
    const { c, edit, sentNow } = setup(ids, (_id, attempt) => (attempt <= 5 ? shed(2000) : ACK));
    await edit(...ids);
    await c.flush();
    for (let round = 1; round <= 5; round++) {
      expect(sentNow()).toEqual(ids);
      expect(c.listRejects()).toEqual([]);
      expect(c.listRetrying().map((it) => it.attempt)).toEqual([round, round, round]);
      await vi.advanceTimersByTimeAsync(2000);
    }
    expect(sentNow()).toEqual(ids);
    expect(statuses(c)).toEqual(['confirmed', 'confirmed', 'confirmed']);
    expect(c.syncState()).toEqual({ conflicts: [], pending: 0, rejects: [], retrying: [] });
  });

  it('are none of an outage in which some requests die in transit', async () => {
    const { c, edit } = setup(['a', 'b'], (id, attempt) => {
      if (attempt > 5) return ACK;
      if (id === 'a') throw new TypeError('Failed to fetch');
      return shed(2000);
    });
    await edit('a', 'b');
    await c.flush();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(c.listRejects()).toEqual([]);
    expect(statuses(c)).toEqual(['confirmed', 'confirmed']);
  });

  it('are also those between which the server decided a write in another flush', async () => {
    const { c, edit, sentNow } = setup(['poison', 'b', 'c', 'd'], (id) =>
      id === 'poison' ? shed(2000) : ACK
    );
    await edit('poison');
    await c.flush();
    for (const other of ['b', 'c', 'd']) {
      expect(c.listRejects()).toEqual([]);
      sentNow();
      await vi.advanceTimersByTimeAsync(1000);
      await edit(other);
      await c.flush();
      expect(sentNow()).toEqual([other]); // the poison waits out its delay
      await vi.advanceTimersByTimeAsync(1000);
      expect(sentNow()).toEqual(['poison']);
    }
    expect(c.listRejects()).toEqual([
      expect.objectContaining({ intentId: 'poison', reason: 'unanswered' }),
    ]);
  });

  it('are at most one of an outage that starts after the server decided a write', async () => {
    let isUp = true;
    const { c, edit } = setup(['a', 'b', 'c'], (id, attempt) => {
      if (id === 'a') return isUp && attempt > 1 ? ACK : shed(2000);
      return isUp ? ACK : shed(2000);
    });
    await edit('a', 'b');
    await c.flush(); // the attempt at a counts, since b was decided
    await edit('c');
    await c.flush();
    isUp = false;
    await vi.advanceTimersByTimeAsync(60_000); // the first attempt counts, since c was decided
    expect(c.listRejects()).toEqual([]);
    isUp = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(statuses(c)).toEqual(['confirmed', 'confirmed', 'confirmed']);
  });

  it.each<[string, () => Answer]>([
    ['is shed', () => shed(2000)],
    [
      'throws',
      () => {
        throw new TypeError('Do not know how to serialize a BigInt');
      },
    ],
  ])('are those of a write that alone %s while the server decides others', async (_how, fail) => {
    const { c, edit, sentNow } = setup(['poison', 'b', 'c', 'd'], (id) =>
      id === 'poison' ? fail() : ACK
    );
    await edit('poison', 'b');
    await c.flush();
    for (const round of [[], ['c'], [], ['d']]) {
      expect(c.hasReject()).toBe(false); // a round without another write does not count
      await edit(...round);
      await vi.advanceTimersByTimeAsync(2000);
      await c.flush();
    }
    expect(c.listRejects()).toEqual([
      expect.objectContaining({ intentId: 'poison', reason: 'unanswered' }),
    ]);
    expect(c.listRetrying()).toEqual([]);
    sentNow();
    await vi.advanceTimersByTimeAsync(60_000);
    await c.flush();
    expect(sentNow()).toEqual([]);
    expect(statuses(c)[0]).toBe('queued');
  });
});

describe('an attempt whose flush ends after a later attempt', () => {
  it('leaves the write to wait out the delay that the later one got', async () => {
    vi.useFakeTimers();
    const slow = Promise.withResolvers<Answer>();
    const { c, edit, sentNow } = setup(['a', 'b'], (id, attempt) => {
      if (id === 'b') return slow.promise;
      if (attempt === 1) throw new Error('offline');
      return shed(60_000);
    });
    await edit('a', 'b');
    const first = c.flush();
    await vi.waitFor(() => expect(sentNow()).toContain('b'));
    await c.flush();
    expect(c.listRetrying()).toMatchObject([{ attempt: 1, intentId: 'a' }]);
    sentNow();

    slow.resolve(ACK);
    await first;
    await vi.advanceTimersByTimeAsync(59_000);
    expect(sentNow()).toEqual([]);
    expect(c.listRetrying()).toMatchObject([{ attempt: 1, intentId: 'a' }]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sentNow()).toEqual(['a']);
  });
});

describe('a write that two overlapping flushes come to', () => {
  it('is sent once by the flush that settles the write before it, also when that attempt fails', async () => {
    const first = Promise.withResolvers<Answer>();
    const { c, edit, sentNow } = setup(['a'], (id) => {
      if (id === 'a') return first.promise;
      throw new TypeError('Failed to fetch');
    });
    await edit('a');
    await c.emit({ ...editOf('a note'), change: { note: 'x' }, entityId: asEntityId('a') });
    const flushing = c.flush();
    await c.flush(); // holds the note behind the write on the wire, which releases it to the first flush
    first.resolve(ACK);
    await flushing;
    expect(sentNow()).toEqual(['a', 'a note']);
  });
});

describe('a write that is listed as retrying', () => {
  const reset = (): never => {
    throw new TypeError('Failed to fetch');
  };

  it('is sent again without a flush of the application after its request died in transit', async () => {
    const { c, edit, sent } = setup(['a', 'b'], (id, attempt) =>
      id === 'a' && attempt === 1 ? reset() : ACK
    );
    await edit('a', 'b');
    await c.flush();
    expect(c.listRetrying().map((it) => it.intentId)).toEqual(['a']);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual([
      { at: 0, id: 'a' },
      { at: 0, id: 'b' },
      { at: 2000, id: 'a' },
    ]);
    expect(statuses(c)).toEqual(['confirmed', 'confirmed']);
    expect(c.syncState()).toEqual({ conflicts: [], pending: 0, rejects: [], retrying: [] });
  });

  it('is not listed once every submit of a flush throws, when only the application sends it', async () => {
    let online = true;
    const { scheduleRetry, waiting } = retryTimer();
    const { c, edit } = setup(['a', 'b'], (id) => (id === 'a' || !online ? reset() : ACK), {
      scheduleRetry,
    });
    await edit('a', 'b');
    await c.flush();
    expect(c.hasRetrying()).toBe(true);
    online = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.syncState()).toEqual({ conflicts: [], pending: 1, rejects: [], retrying: [] });
    expect(waiting()).toBe(0);
  });

  it('has a flush scheduled also after the store failed to take one', async () => {
    let full = false;
    const errors: unknown[] = [];
    const { c, edit } = setup(['a'], (_id, attempt) => (attempt === 1 ? shed(1000) : ACK), {
      onFlushError: (error) => errors.push(error),
      persistence: {
        async write() {
          if (full) throw new Error('out of memory');
        },
      },
    });
    await edit('a');
    await c.flush();
    full = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(errors).toHaveLength(1);
    expect(c.hasRetrying()).toBe(true);
    full = false;
    await vi.advanceTimersByTimeAsync(2000);
    expect(statuses(c)).toEqual(['confirmed']);
    expect(c.hasRetrying()).toBe(false);
  });
});

describe('an onSubmitError that throws', () => {
  it('does not stop the flush, and its error is logged', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('reporter down');
    const { c, edit, sentNow } = setup(
      ['a', 'b'],
      (id, attempt) => {
        if (id === 'a' && attempt === 1) throw new TypeError('Failed to fetch');
        return ACK;
      },
      {
        onSubmitError() {
          throw failure;
        },
      }
    );
    await edit('a', 'b');
    await c.flush();
    expect(sentNow()).toEqual(['a', 'b']);
    expect(statuses(c)).toEqual(['queued', 'confirmed']);
    expect(logged).toHaveBeenCalledExactlyOnceWith(expect.any(String), failure);
    logged.mockRestore();

    await c.flush();
    expect(statuses(c)).toEqual(['confirmed', 'confirmed']);
  });
});

describe('a submit that resolves without a verdict', () => {
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an answer of another kind', { kind: 'ok' }],
  ])('is a failed attempt: %s', async (_name, answer) => {
    const errors: unknown[] = [];
    const { c, edit, sentNow } = setup(
      ['a', 'b'],
      // What a port without types can give.
      (id, attempt) => (id === 'a' && attempt === 1 ? (answer as unknown as Answer) : ACK),
      { onSubmitError: (id, error) => errors.push([id, error]) }
    );
    await edit('a', 'b');
    await c.flush();
    expect(sentNow()).toEqual(['a', 'b']);
    expect(statuses(c)).toEqual(['queued', 'confirmed']);
    expect(errors).toEqual([['a', expect.any(TypeError)]]);

    await vi.advanceTimersByTimeAsync(2000);
    expect(sentNow()).toEqual(['a']);
    expect(statuses(c)).toEqual(['confirmed', 'confirmed']);
  });
});

describe('a submit that never settles', () => {
  it('is given up at the deadline: its write is queued again and the next one is sent', async () => {
    const errors: Array<[string, unknown]> = [];
    const signals: Array<AbortSignal | undefined> = [];
    const { scheduleRetry, waiting } = retryTimer();
    const { c, edit, sent } = setup(
      ['a', 'b'],
      (id, attempt, signal) => {
        signals.push(signal);
        return id === 'a' && attempt === 1 ? Promise.withResolvers<Answer>().promise : ACK;
      },
      {
        onSubmitError: (id, error) => errors.push([id, error]),
        scheduleRetry,
        submitTimeoutMs: 5000,
      }
    );
    await edit('a', 'b');
    const flushing = c.flush();
    await vi.advanceTimersByTimeAsync(4999);
    expect(statuses(c)).toEqual(['pending', 'queued']);
    expect(signals.map((it) => it?.aborted)).toEqual([false]);

    await vi.advanceTimersByTimeAsync(1);
    await flushing;
    expect(statuses(c)).toEqual(['queued', 'confirmed']);
    expect(errors).toEqual([['a', expect.objectContaining({ name: 'TimeoutError' })]]);
    expect(signals.map((it) => it?.aborted)).toEqual([true, false]);

    // The server decided b, so the attempt counts and a is sent again.
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent.at(-1)).toEqual({ at: 7000, id: 'a' });
    expect(statuses(c)).toEqual(['confirmed', 'confirmed']);
    expect(waiting()).toBe(0);
    // A deadline that still ran would abort the signal of a submit that was answered in time.
    await vi.advanceTimersByTimeAsync(5000);
    expect(signals.map((it) => it?.aborted)).toEqual([true, false, false]);
  });

  it('is sent again after the deadline when the application flushed meanwhile, on reconnect', async () => {
    const { c, edit, sent } = setup(
      ['a'],
      (_id, attempt) => (attempt === 1 ? Promise.withResolvers<Answer>().promise : ACK),
      { submitTimeoutMs: 5000 }
    );
    await edit('a');
    const flushing = c.flush();
    await vi.advanceTimersByTimeAsync(1000);
    await c.flush(); // finds nothing to send: the write is on the wire
    await vi.advanceTimersByTimeAsync(4000);
    await flushing;
    expect(sent).toEqual([
      { at: 0, id: 'a' },
      { at: 5000, id: 'a' },
    ]);
    expect(statuses(c)).toEqual(['confirmed']);
  });

  it('is sent once more for such a flush, and not without end', async () => {
    const { c, edit, sent } = setup(['a'], () => Promise.withResolvers<Answer>().promise, {
      submitTimeoutMs: 5000,
    });
    await edit('a');
    void c.flush();
    await vi.advanceTimersByTimeAsync(1000);
    await c.flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent.map((it) => it.at)).toEqual([0, 5000]);
    expect(statuses(c)).toEqual(['queued']);
  });

  it('changes nothing with an answer after the deadline, and the replay settles the write once', async () => {
    const late = Promise.withResolvers<Answer>();
    const replay = Promise.withResolvers<Answer>();
    const stored: string[] = [];
    const { c, edit, sentNow } = setup(
      ['a'],
      (_id, attempt) => (attempt === 1 ? late.promise : replay.promise),
      {
        persistence: {
          async write(changes) {
            for (const it of changes) if (it.op === 'update') stored.push(`${it.set.status}`);
          },
        },
        submitTimeoutMs: 5000,
      }
    );
    await edit('a');
    void c.flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(statuses(c)).toEqual(['queued']);

    late.resolve({ kind: 'ack', serverRevision: 9, rebaseSiblings: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses(c)).toEqual(['queued']);

    const flushing = c.flush();
    await vi.advanceTimersByTimeAsync(0);
    replay.resolve(ACK);
    await flushing;
    expect(sentNow()).toEqual(['a', 'a']);
    expect(stored).toEqual(['pending', 'pending', 'confirmed']);
    expect(c.snapshot().intents[0]?.serverRevision).toBe(2);
  });

  it('is reported once when it rejects after the deadline, because of the abort', async () => {
    const onSubmitError = vi.fn();
    const { c, edit } = setup(
      ['a'],
      (_id, _attempt, signal) => {
        const { promise, reject } = Promise.withResolvers<Answer>();
        signal?.addEventListener('abort', () => reject(signal.reason as Error));
        return promise;
      },
      { onSubmitError }
    );
    await edit('a');
    const flushing = c.flush();
    await vi.advanceTimersByTimeAsync(30_000); // the default deadline
    await flushing;
    expect(onSubmitError).toHaveBeenCalledTimes(1);
    expect(statuses(c)).toEqual(['queued']);
  });
});

describe('a rate limit', () => {
  const limited: Answer = { kind: 'retry', retryAfterMs: 60_000, rateLimited: true };

  it('ends the flush, and the queue goes on in order after each delay without a write given up', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    let budget = 2; // the requests the server takes per minute
    const { c, edit, sent, sentNow } = setup(ids, () => {
      if (budget === 0) return limited;
      budget -= 1;
      return ACK;
    });
    await edit('a', 'b', 'c', 'd', 'e', 'f');
    await c.flush();
    expect(sentNow()).toEqual(['a', 'b', 'c']); // c got the 429

    // No flush gets past the limit, not even for a write made meanwhile.
    await vi.advanceTimersByTimeAsync(30_000);
    await edit('g');
    await c.flush();
    expect(sentNow()).toEqual([]);

    budget = 2;
    await vi.advanceTimersByTimeAsync(29_999);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sentNow()).toEqual(['c', 'd', 'e']);
    budget = 2;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sentNow()).toEqual(['e', 'f', 'g']);
    budget = 2;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sentNow()).toEqual(['g']);

    expect(statuses(c)).toEqual(ids.map(() => 'confirmed'));
    expect(c.listRejects()).toEqual([]);
  });

  it('holds back a write whose turn had come in another flush when the answer arrived', async () => {
    const claimed = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<Answer>();
    const { c, edit, sentNow } = setup(
      ['a', 'b'],
      (id, attempt) => (id === 'a' && attempt === 1 ? answer.promise : ACK),
      {
        persistence: {
          async write([change]) {
            const isClaim = change?.op === 'update' && change.set.status === 'pending';
            if (isClaim && change.ids.includes(asIntentId('b'))) await claimed.promise;
          },
        },
      }
    );
    await edit('a', 'b');
    const flushes = [c.flush(), c.flush()]; // the first sends a, and the second takes b
    await vi.advanceTimersByTimeAsync(0);
    answer.resolve(limited);
    await flushes[0];
    claimed.resolve();
    await flushes[1];
    expect(sentNow()).toEqual(['a']);
    expect(statuses(c)).toEqual(['queued', 'queued']);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(sentNow()).toEqual(['a', 'b']);
    expect(statuses(c)).toEqual(['confirmed', 'confirmed']);
  });

  it('holds back the writes whose own delay ends sooner', async () => {
    const { c, edit, sent } = setup(['a', 'b'], (id, attempt) => {
      if (attempt > 1) return ACK;
      return id === 'a' ? shed(2000) : limited;
    });
    await edit('a', 'b');
    await c.flush();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual([
      { at: 0, id: 'a' },
      { at: 0, id: 'b' },
      { at: 60_000, id: 'a' },
      { at: 60_000, id: 'b' },
    ]);
  });
});

describe('the work of a retry round', () => {
  /** What the round visits in which `count` writes that all were shed once are all shed again. */
  async function visits(count: number): Promise<number> {
    const ids = Array.from({ length: count }, (_, i) => `t${i}`);
    const { c, edit, sentNow } = setup(ids, () => shed(1000), { retryAttemptCap: 10 });
    c.subscribeSyncState(() => {}); // a store core has a listener
    await edit(...ids);
    await c.flush();
    sentNow();
    const visited = await countVisitsUntil(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(sentNow()).toHaveLength(count);
    vi.clearAllTimers(); // its next round is not part of the next measurement
    return visited;
  }

  it('grows with the number of writes, not with its square', async () => {
    const small = await visits(100);
    const large = await visits(400);
    expect(large).toBeLessThan(small * 4.5);
  });

  /** The same for a round in which the server accepts them all, with what the listener was told. */
  async function acked(count: number) {
    const ids = Array.from({ length: count }, (_, i) => `t${i}`);
    const { c, edit } = setup(ids, (_id, attempt) => (attempt === 1 ? shed(1000) : ACK));
    await edit(...ids);
    await c.flush();
    const states: Array<{ pending: number; retrying: number }> = [];
    c.subscribeSyncState(({ pending, retrying }) =>
      states.push({ pending, retrying: retrying.length })
    );
    const visited = await countVisitsUntil(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const listed = states.reduce((sum, it) => sum + it.retrying, 0);
    return { listed, states, visited };
  }

  it('grows no faster when the writes are all accepted', async () => {
    const small = await acked(200);
    const large = await acked(800);
    expect(large.visited).toBeLessThan(small.visited * 4.5);
    // A store core posts each state it is told, with the whole list.
    expect(large.listed).toBeLessThan(small.listed * 4.5);
    expect(large.states.at(-1)).toEqual({ pending: 0, retrying: 0 });
  });
});
