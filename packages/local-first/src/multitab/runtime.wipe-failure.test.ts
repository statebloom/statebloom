// A `wipe` the store core rejects, asked for by a follower tab. Its `createStore` puts an id on it, as on
// every request, and only the tab that asked may hear the answer to that id.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStore, type WorkerLike } from '../client.js';
import type { StoreEvent } from '../protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import { createChannelBus, makeFakeLockManager, readyAtBoot, waitFor } from './testing.js';

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

it('rejects in the tab that asked, and the leader’s tab gets no answer to its id', async () => {
  const bus = createChannelBus();
  const locks = makeFakeLockManager();
  const open = async () => {
    const events: StoreEvent[] = [];
    let wipeId: string | undefined;
    const worker: WorkerLike = {
      onmessage: null,
      postMessage(req) {
        if (req.kind === 'wipe') wipeId = req.requestId;
        runtime.handleTabRequest(req);
      },
      terminate() {},
    };
    const runtime = createMultiTabRuntime({
      createCore: readyAtBoot((emit) => ({
        dispose: async () => {},
        async handle(req) {
          if (req.kind === 'wipe') throw new Error('disk I/O error');
          if (req.kind === 'dispose') emit({ kind: 'closed' });
        },
      })),
      emitToTab(event) {
        events.push(event);
        worker.onmessage?.({ data: event });
      },
      locks,
      openChannel: () => bus.open(),
    });
    const store = await createStore({
      dataDir: 'memory://notes',
      userId: 'user-a',
      watchdog: { startTimer: () => () => {} },
      worker,
      workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
    });
    events.length = 0;
    return { events, store, wipeId: () => wipeId };
  };
  const leader = await open();
  const follower = await open();

  const failure = '[store] the store core failed to wipe the store';
  await expect(follower.store.wipe()).rejects.toThrow(failure);
  await waitFor(() => leader.events.some((event) => event.kind === 'closed'));

  expect(follower.wipeId()).toBeDefined();
  expect(follower.events).toEqual([
    {
      context: { failure: 'wipe', request: 'wipe' },
      kind: 'error',
      message: failure,
      requestId: follower.wipeId(),
    },
    { kind: 'closed' },
  ]);
  expect(leader.events).toEqual([
    expect.objectContaining({ context: { failure: 'store-wiped' } }),
    { kind: 'closed' },
  ]);
});
