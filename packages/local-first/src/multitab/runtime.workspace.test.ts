// `memory://` names no storage two tabs could share, only the store core they do. Tabs of one workspace
// share one; a tab of another workspace has a core of its own, though the README gives both one `dataDir`.
import { asWorkspaceId, type WorkspaceId } from '@statebloom/core';
import { describe, expect, it } from 'vitest';
import type { StoreEvent, StoreRequest } from '../protocol.js';
import { clientLockName, lockScope } from './names.js';
import type { ChannelLike } from './protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import { createChannelBus, makeFakeLockManager, readyAtBoot, waitFor } from './testing.js';

const FIRST = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');
const SECOND = asWorkspaceId('22222222-2222-4222-8222-222222222222');

const emitOf = (id: string): StoreRequest => ({
  kind: 'emit',
  spec: {
    auditLabel: 'note.create',
    change: {},
    entityId: 'note-1',
    entityTable: 'notes',
    expectedRevision: 0,
    id,
    ts: 1,
  },
});

/** An origin whose channels reach only the tabs that open the same name, as the browser's do. */
function origin() {
  const buses = new Map<string, { open(): ChannelLike }>();
  const locks = makeFakeLockManager();
  /** Each write a core was given, with the tab whose core it is. */
  const stored: string[] = [];
  return {
    locks,
    stored,
    async open(tab: string, dataDir: string, workspaceId: WorkspaceId) {
      const events: StoreEvent[] = [];
      const runtime = createMultiTabRuntime({
        clientId: tab,
        createCore: readyAtBoot((emit) => ({
          dispose: async () => {},
          async handle(req) {
            if (req.kind === 'emit') stored.push(`${req.spec.id} in ${tab}`);
            else if (req.kind === 'dispose') emit({ kind: 'closed' });
          },
        })),
        emitToTab: (event) => events.push(event),
        locks,
        openChannel(name) {
          const bus = buses.get(name) ?? createChannelBus();
          buses.set(name, bus);
          return bus.open();
        },
      });
      runtime.handleTabRequest({ dataDir, kind: 'boot', userId: 'user-a', workspaceId });
      await waitFor(() => events.some((event) => event.kind === 'ready'));
      return { events, runtime };
    },
  };
}

describe('tabs of one user on one directory in memory', () => {
  it.each(['memory://', 'memory://notes', 'idb://'])(
    'have a store core for each workspace on %s, which leads for itself',
    async (dataDir) => {
      const { open, stored } = origin();
      const first = await open('tab-1', dataDir, FIRST);
      const second = await open('tab-2', dataDir, SECOND);
      expect(second.events).toContainEqual({ isLeader: true, kind: 'role' });

      first.runtime.handleTabRequest(emitOf('one'));
      second.runtime.handleTabRequest(emitOf('two'));
      await waitFor(() => stored.length === 2);
      expect(stored.toSorted()).toEqual(['one in tab-1', 'two in tab-2']);
      for (const { runtime } of [first, second]) await runtime.dispose();
    }
  );

  it('share the core of their workspace, however its id is spelled', async () => {
    const { open, stored } = origin();
    const first = await open('tab-1', 'memory://', FIRST);
    const second = await open('tab-2', 'memory://', asWorkspaceId(FIRST.toUpperCase()));
    expect(second.events).not.toContainEqual({ isLeader: true, kind: 'role' });

    second.runtime.handleTabRequest(emitOf('two'));
    await waitFor(() => stored.length === 1);
    expect(stored).toEqual(['two in tab-1']);
    for (const { runtime } of [second, first]) await runtime.dispose();
  });

  it('are waited for by a wipe of their leader', async () => {
    const { locks, open } = origin();
    const { events, runtime } = await open('tab-1', 'memory://', FIRST);
    const { promise: isOpen, resolve: close } = Promise.withResolvers<void>();
    const name = clientLockName(lockScope('memory://', FIRST), 'tab-2');
    void locks.request(name, { mode: 'exclusive' }, () => isOpen);
    runtime.handleTabRequest({ kind: 'wipe' });
    await waitFor(() => false, 5);
    expect(events).not.toContainEqual({ kind: 'closed' });
    close();
    await waitFor(() => events.some((event) => event.kind === 'closed'));
    expect(events).toContainEqual({ kind: 'closed' });
  });
});
