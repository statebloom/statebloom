// The runtime as an application gets it: imported by package name, so through the `exports` map and
// the built `dist` (`pnpm test` builds every package before it runs the tests), and wired as the
// README's worker is, with the platform's own `BroadcastChannel`.
import { asWorkspaceId } from '@statebloom/core';
import {
  createMultiTabRuntime,
  createStore,
  type LockManagerLike,
  type StoreHandle,
  type WorkerLike,
} from '@statebloom/local-first/internal';
import { describe, expect, it } from 'vitest';
import { makeFakeLockManager, waitFor } from './testing.js';

describe('createMultiTabRuntime from @statebloom/local-first/internal', () => {
  it('lets two tabs share one store core and passes the lead on when the first closes', async () => {
    const locks = makeFakeLockManager();
    const booted: string[] = [];
    const a = await openTab('a', locks, booted);
    const b = await openTab('b', locks, booted);
    const roles: boolean[] = [];
    b.onRole((isLeader) => roles.push(isLeader));
    expect(booted).toEqual(['a']);

    await b.inspect(); // answered by tab a's core
    await a.destroy();
    await waitFor(() => booted.length === 2);

    expect(booted).toEqual(['a', 'b']);
    expect(roles).toEqual([false, true]);
    await b.destroy();
  });
});

/** Opens a tab whose worker is wired as the README shows, with a core that records its boots. */
function openTab(name: string, locks: LockManagerLike, booted: string[]): Promise<StoreHandle> {
  const worker: WorkerLike = {
    onmessage: null,
    postMessage: (request) => runtime.handleTabRequest(request),
    terminate: () => {},
  };
  const runtime = createMultiTabRuntime({
    createCore: (emit) => ({
      async handle(req) {
        if (req.kind === 'boot') {
          booted.push(name);
          emit({ kind: 'ready', timing: { phases: {}, totalMs: 0 }, warm: false });
        } else if (req.kind === 'inspect') {
          emit({
            kind: 'inspection',
            snapshot: { conflicts: [], intents: [], subscriptions: [], traces: [] },
          });
        } else if (req.kind === 'dispose') emit({ kind: 'closed' });
      },
      async dispose() {},
    }),
    emitToTab: (event) => worker.onmessage?.({ data: event }),
    locks,
    openChannel: (channel) => new BroadcastChannel(channel),
  });
  return createStore({
    dataDir: 'memory://entry-test',
    userId: 'user-a',
    worker,
    workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
  });
}
