// A one-shot `query()` settles as its answer arrives, not at the next frame: a hidden tab runs no
// `requestAnimationFrame` but still receives messages. Here `schedule` only collects its callbacks.
import { describe, expect, it, vi } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import { createStore, type WorkerLike } from './client.js';
import type { StoreEvent, TabRequest } from './protocol.js';
import { REQUEST_FAILURE } from './request-failure.js';

interface Row {
  readonly id: string;
}

async function boot(options: { answerInPost?: boolean; traced?: boolean } = {}) {
  const posted: TabRequest[] = [];
  const frames: Array<() => void> = [];
  const answer = (data: StoreEvent): void => worker.onmessage?.({ data });
  const reset = (subscriptionId: string, count: number): void =>
    answer({
      kind: 'delta',
      subscriptionId,
      delta: { type: 'reset', result: { rows: [], count, start: 0 } },
    });
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(req) {
      posted.push(req);
      if (req.kind === 'boot') {
        answer({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
      } else if (req.kind === 'dispose') {
        answer({ kind: 'closed' });
      } else if (req.kind === 'subscribe' && options.answerInPost === true) {
        reset(req.subscriptionId, 9);
      }
    },
    terminate() {},
  };
  const store = await createStore({
    dataDir: 'memory://',
    schedule: (flush) => frames.push(flush),
    userId: 'user-1',
    watchdog: { startTimer: () => () => {} },
    worker,
    workspaceId: asWorkspaceId('33333333-3333-4333-8333-333333333333'),
    ...(options.traced === true && { trace: { enabled: true } }),
  });
  const ids = (kind: 'subscribe' | 'unsubscribe'): string[] =>
    posted.flatMap((req) => (req.kind === kind ? [req.subscriptionId] : []));
  const runFrames = (): void => {
    for (const frame of frames.splice(0)) frame();
  };
  return {
    answer,
    ids,
    posted,
    reset,
    runFrames,
    source: store.source<object, Row>('notes'),
    store,
  };
}

/** Records how `read` settles, so a test can look without waiting for it. */
function watch<T>(read: Promise<T>): { settled: Array<T | string> } {
  const settled: Array<T | string> = [];
  read.then(
    (value) => settled.push(value),
    (error: Error) => settled.push(error.message)
  );
  return { settled };
}
// Enough turns for a promise chain, with no timer and no frame.
async function microtasks(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe('query() while no frame runs', () => {
  it.each([false, true])('settles and unsubscribes on its answer (traced: %s)', async (traced) => {
    const { ids, reset, runFrames, source } = await boot({ traced });
    const { settled } = watch(source.query({}));
    await microtasks();
    const [id] = ids('subscribe');
    expect(settled).toEqual([]);

    reset(id!, 3);
    await microtasks();
    expect(settled).toEqual([{ rows: [], count: 3, start: 0 }]);
    expect(ids('unsubscribe')).toEqual([id]);

    reset(id!, 4); // sent before the worker saw the unsubscribe
    runFrames();
    await microtasks();
    expect(settled).toHaveLength(1);
    expect(ids('unsubscribe')).toEqual([id]);
  });

  it('takes the first of two resets and skips what precedes a reset', async () => {
    const { answer, ids, reset, source } = await boot();
    const { settled } = watch(source.query({}));
    const [id] = ids('subscribe');
    answer({
      kind: 'delta',
      subscriptionId: id!,
      delta: { type: 'patch', changes: [], count: 1 },
    });
    await microtasks();
    expect(settled).toEqual([]);
    expect(ids('unsubscribe')).toEqual([]);
    reset(id!, 5);
    reset(id!, 6);
    await microtasks();
    expect(settled).toEqual([{ rows: [], count: 5, start: 0 }]);
  });

  it('settles when the worker answers inside the post', async () => {
    const { ids, source } = await boot({ answerInPost: true });
    const { settled } = watch(source.query({}));
    await microtasks();
    expect(settled).toEqual([{ rows: [], count: 9, start: 0 }]);
    expect(ids('unsubscribe')).toEqual(ids('subscribe'));
  });

  it('leaves a live subscription batched by frame, with its window', async () => {
    const { ids, posted, reset, runFrames, source } = await boot();
    const onFrame = vi.fn();
    source.subscribeFrames!({}, onFrame);
    const { settled } = watch(source.query({}));
    const [live, once] = ids('subscribe');
    reset(live!, 1);
    reset(once!, 2);
    reset(live!, 3);
    await microtasks();
    expect(settled).toEqual([{ rows: [], count: 2, start: 0 }]);
    expect(onFrame).not.toHaveBeenCalled();

    runFrames();
    expect(onFrame.mock.calls).toEqual([
      [[{ type: 'reset', result: { rows: [], count: 3, start: 0 } }]],
    ]);
    source.setWindow!(10, 20);
    runFrames();
    expect(posted.at(-1)).toMatchObject({
      kind: 'setWindow',
      subscriptionId: live,
      start: 10,
      end: 20,
    });
    expect(ids('unsubscribe')).toEqual([once]);
  });

  it('rejects a refused read and one open when the store closes', async () => {
    const { answer, ids, source, store } = await boot();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refused = watch(source.query({}));
    const open = watch(source.query({}));
    answer({
      kind: 'error',
      message: 'no such projection',
      context: {
        failure: REQUEST_FAILURE,
        request: 'subscribe',
        subscriptionId: ids('subscribe')[0]!,
      },
    });
    await microtasks();
    expect(refused.settled).toEqual(['[store] the store core failed to answer the read']);
    expect(open.settled).toEqual([]);
    await store.destroy();
    await microtasks();
    expect(open.settled).toEqual([expect.stringMatching(/before the read was answered/)]);
    error.mockRestore();
  });
});
