// Per-subscription delta coalescing on the store handle. Deltas that arrive within one scheduled
// frame are delivered together at the frame, and a reset supersedes whatever is pending. A patch is
// relative to the window before it, so it must never supersede a pending reset: the subscriber would
// apply it to a window it never received. A cold boot produces exactly that sequence (a reset per
// ingested batch, then a patch, all inside one frame), and it would leave `undefined` holes in the
// app's projection rows. Headless: a fake worker and an injected `schedule` that queues the frame
// until the test runs it.
import { describe, expect, it } from 'vitest';
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { createStore, type WorkerLike } from './client.js';
import type { StoreEvent, StoreRequest } from './protocol.js';

const BOOT_WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');

interface Row {
  name: string;
}

function harness() {
  let onmessage: ((e: { data: StoreEvent }) => void) | null = null;
  const subscriptionIds: Array<string> = [];
  const worker: WorkerLike = {
    postMessage(req: StoreRequest) {
      if (req.kind === 'boot') {
        onmessage?.({
          data: { kind: 'ready', timing: { phases: {}, totalMs: 0 } },
        });
      }
      if (req.kind === 'subscribe') subscriptionIds.push(req.subscriptionId);
      if (req.kind === 'evict-project' && req.requestId !== undefined) {
        onmessage?.({ data: { kind: 'answered', requestId: req.requestId } });
      }
      if (req.kind === 'dispose') onmessage?.({ data: { kind: 'closed' } });
    },
    set onmessage(fn) {
      onmessage = fn;
    },
    get onmessage() {
      return onmessage;
    },
    terminate() {},
  };
  const frames: Array<() => void> = [];
  const deliver = (delta: ProjectionDelta<Row>): void => {
    const subscriptionId = subscriptionIds.at(-1);
    if (subscriptionId === undefined) throw new Error('no subscription to deliver to');
    onmessage?.({ data: { kind: 'delta', subscriptionId, delta } });
  };
  const runFrame = (): void => {
    for (const frame of frames.splice(0)) frame();
  };
  return { deliver, frames, runFrame, worker };
}

const reset = (names: ReadonlyArray<string>): ProjectionDelta<Row> => ({
  type: 'reset',
  result: { count: names.length, rows: names.map((name) => ({ name })), start: 0 },
});

const patch = (pos: number, name: string, count: number): ProjectionDelta<Row> => ({
  type: 'patch',
  changes: [{ pos, row: { name } }],
  count,
});

async function subscribed() {
  const h = harness();
  const store = await createStore({
    userId: 'user-1',
    schedule: (flush) => h.frames.push(flush),
    worker: h.worker,
    workspaceId: BOOT_WS,
  });
  const received: Array<ProjectionDelta<Row>> = [];
  store
    .source<{ workspaceId: string }, Row>('projects-list')
    .subscribe({ workspaceId: BOOT_WS }, (delta) => received.push(delta));
  return { ...h, received, store };
}

describe('store handle delta coalescing', () => {
  it('a patch arriving in the same frame as a reset is delivered after it, not instead of it', async () => {
    const { deliver, received, runFrame, store } = await subscribed();

    deliver(reset(['Pilot']));
    deliver(reset(['Pilot', 'New']));
    deliver(patch(1, 'New (archived)', 2));
    runFrame();

    expect(received).toEqual([reset(['Pilot', 'New']), patch(1, 'New (archived)', 2)]);
    await store.destroy();
  });

  it('delivers no rows after an eviction resolved that were read before it', async () => {
    const { deliver, received, runFrame, store } = await subscribed();
    deliver(reset(['Secret']));

    await store.evictProject(asProjectId('project-1'));
    expect(received).toEqual([reset(['Secret'])]); // while the eviction was pending
    received.length = 0;
    deliver(reset([]));
    runFrame();

    expect(received).toEqual([reset([])]);
    await store.destroy();
  });

  it('a reset supersedes every delta pending before it in the frame', async () => {
    const { deliver, received, runFrame, store } = await subscribed();

    deliver(reset(['Pilot']));
    deliver(patch(0, 'Pilot (renamed)', 1));
    deliver(reset(['Pilot', 'New']));
    runFrame();

    expect(received).toEqual([reset(['Pilot', 'New'])]);
    await store.destroy();
  });

  it('patches within one frame are delivered once; the latest row per position wins', async () => {
    const { deliver, received, runFrame, store } = await subscribed();
    deliver(reset(['A', 'B']));
    runFrame();
    received.length = 0;

    deliver(patch(0, 'A1', 2));
    deliver(patch(1, 'B1', 2));
    deliver(patch(0, 'A2', 3));
    runFrame();

    expect(received).toEqual([
      {
        type: 'patch',
        changes: [
          { pos: 0, row: { name: 'A2' } },
          { pos: 1, row: { name: 'B1' } },
        ],
        count: 3,
      },
    ]);
    await store.destroy();
  });

  it('k patches to one row with no frame deliver one change', async () => {
    const { deliver, received, runFrame, store } = await subscribed();
    deliver(reset(['A']));
    runFrame();
    received.length = 0;

    for (let n = 0; n < 5000; n++) deliver(patch(0, `A${n}`, 1));
    runFrame();

    expect(received).toEqual([patch(0, 'A4999', 1)]);
    await store.destroy();
  });

  it('a reset-then-patch burst in one frame still delivers both', async () => {
    const { deliver, received, runFrame, store } = await subscribed();
    deliver(reset(['A', 'B']));
    deliver(patch(1, 'B1', 2));
    deliver(patch(1, 'B2', 2));
    runFrame();

    expect(received).toEqual([reset(['A', 'B']), patch(1, 'B2', 2)]);
    await store.destroy();
  });

  it('a patch is never folded across a count delta between patches', async () => {
    const { deliver, received, runFrame, store } = await subscribed();
    deliver(reset(['A']));
    runFrame();
    received.length = 0;

    deliver(patch(0, 'A1', 1));
    deliver({ type: 'count', count: 2 });
    deliver(patch(0, 'A2', 2));
    runFrame();

    expect(received).toEqual([patch(0, 'A1', 1), { type: 'count', count: 2 }, patch(0, 'A2', 2)]);
    await store.destroy();
  });
});
