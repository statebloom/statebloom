// The store handle coalesces worker deltas per animation frame, and `bindProjection` coalesces on
// its own frame. If the two layers waited on separate frames, a delta would reach the grid two
// frames after it reached the main thread. Both layers here run on one shared frame clock, as
// `requestAnimationFrame` is in a browser.
import { describe, expect, it } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import type { ProjectionDelta } from '@statebloom/boundaries';
import { bindProjection } from '@statebloom/view/virtual-list';
import { createStore, type WorkerLike } from './client.js';
import type { StoreEvent, TabRequest } from './protocol.js';

const WS = asWorkspaceId('11111111-1111-1111-1111-111111111111');

interface Row {
  id: string;
}

async function boundGrid() {
  const posted: TabRequest[] = [];
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(message) {
      posted.push(message);
      if (message.kind === 'boot') {
        queueMicrotask(() =>
          worker.onmessage?.({
            data: { kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false },
          })
        );
      }
    },
    terminate() {},
  };
  let frameCallbacks: Array<() => void> = [];
  const raf = (fn: () => void): void => void frameCallbacks.push(fn);
  const store = await createStore({
    userId: 'user-1',
    dataDir: 'x',
    worker,
    workspaceId: WS,
    schedule: raf,
  });
  const applied: Array<ProjectionDelta<Row>> = [];
  bindProjection(
    store.source<object, Row>('tasks'),
    {},
    { apply: (delta) => applied.push(delta) },
    { schedule: raf }
  );
  const subscribe = posted.find((m) => m.kind === 'subscribe');
  if (subscribe?.kind !== 'subscribe') throw new Error('the binding never subscribed');
  return {
    applied,
    deliver(delta: ProjectionDelta<Row>) {
      const event: StoreEvent = { kind: 'delta', subscriptionId: subscribe.subscriptionId, delta };
      worker.onmessage?.({ data: event });
    },
    /** Run frames until the sink has a delta (at most 5); returns how many ran. */
    framesUntilApplied() {
      let frames = 0;
      while (applied.length === 0 && frames < 5) {
        const due = frameCallbacks;
        frameCallbacks = [];
        for (const fn of due) fn();
        frames += 1;
      }
      return frames;
    },
  };
}

describe('frames between a worker delta and a bound sink', () => {
  it('a delta reaches the sink in the first animation frame after it arrives', async () => {
    const grid = await boundGrid();
    grid.deliver({ type: 'reset', result: { rows: [], count: 0, start: 0 } });
    expect(grid.framesUntilApplied()).toBe(1);
  });

  it('a burst of deltas within one frame still reaches the sink as one apply', async () => {
    const grid = await boundGrid();
    grid.deliver({
      type: 'reset',
      result: { rows: [{ id: 'a' }, { id: 'b' }], count: 2, start: 0 },
    });
    grid.deliver({ type: 'patch', changes: [{ pos: 1, row: { id: 'B' } }], count: 2 });
    grid.deliver({ type: 'count', count: 3 });
    expect(grid.framesUntilApplied()).toBe(1);
    expect(grid.applied).toEqual([
      { type: 'reset', result: { rows: [{ id: 'a' }, { id: 'B' }], count: 3, start: 0 } },
    ]);
  });
});
