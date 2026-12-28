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
  title: string;
}

type Answer = ServerResult<Task>;

const ACK: Answer = { type: 'ack', serverRevision: 2, rebaseSiblings: true };
const shed = (retryAfterMs: number): Answer => ({ type: 'retry', retryAfterMs });

/** A coordinator over the tasks `ids`, whose port asks `answer` and records when each write was sent. */
function setup(
  ids: ReadonlyArray<string>,
  answer: (id: string, attempt: number) => Answer | Promise<Answer>,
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
      async submit(intent) {
        const { id } = intent;
        const attempt = (attempts.get(id) ?? 0) + 1;
        attempts.set(id, attempt);
        sent.push({ at: performance.now() - start, id });
        return answer(id, attempt);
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

const editOf = (id: string) => ({
  id: asIntentId(id),
  entityTable: 'tasks',
  entityId: asEntityId(id),
  change: { title: 'edited' },
  expectedRevision: 1,
  auditLabel: 'task.title.update',
  ts: 1,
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
    const { c, edit, sent } = setup(['a', 'b', 'c'], (id, attempt) =>
      attempt === 1 ? shed(delays[id] ?? 0) : ACK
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
    expect(vi.getTimerCount()).toBe(0);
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
});
