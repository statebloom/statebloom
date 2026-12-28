// A `createCore` that throws, as `createStoreCore` does for a wrong option. No core exists then, so the
// tab cannot lead: it reports the failure, answers what its page waits on, and lets another tab lead.
import { asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import { ClientSchemaError } from '../client-schema-error.js';
import { createMultiTabRuntime } from './runtime.js';
import {
  createChannelBus,
  makeFakeLockManager,
  makeFakeRegistry,
  readyAtBoot,
  waitFor,
} from './testing.js';

const FAILED: StoreEvent = { kind: 'error', message: '[store] the store core failed to boot' };
const CLOSED: StoreEvent = { kind: 'closed' };
const EMIT: StoreRequest = {
  kind: 'emit',
  spec: {
    auditLabel: 'note.create',
    change: {},
    entityId: 'note-1',
    entityTable: 'notes',
    expectedRevision: 0,
    id: 'intent-1',
    ts: 1,
  },
};

const throwing = (): StoreCore => {
  throw new RangeError('offlineLimitMs of the application');
};
const working = readyAtBoot((emit) => ({
  dispose: async () => {},
  async handle(req) {
    if (req.kind === 'dispose') emit(CLOSED);
  },
}));

/** Opens tabs of one store on one origin; `locks` is absent in a browser without Web Locks. */
function origin(dataDir: string, locks: ReturnType<typeof makeFakeLockManager> | undefined) {
  const bus = createChannelBus();
  const registry = makeFakeRegistry();
  return (createCore: (emit: (event: StoreEvent) => void) => StoreCore) => {
    const events: StoreEvent[] = [];
    const runtime = createMultiTabRuntime({
      createCore,
      emitToTab: (event) => events.push(event),
      ...(locks === undefined ? {} : { locks }),
      openChannel: () => bus.open(),
      registry,
    });
    runtime.handleTabRequest({
      dataDir,
      kind: 'boot',
      userId: 'user-a',
      workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
    });
    const has = (kind: StoreEvent['kind']) => () => events.some((event) => event.kind === kind);
    return { events, has, runtime };
  };
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

describe('a tab whose createCore throws', () => {
  // A store in memory leads inside the lock's callback, one with an entry only after the registry is read.
  it.each(['memory://notes', 'idb://notes'])(
    'on %s reports it, answers a later emit with closed and lets another tab lead',
    async (dataDir) => {
      const locks = makeFakeLockManager();
      const open = origin(dataDir, locks);
      const broken = open(throwing);
      await waitFor(broken.has('error'));
      expect(broken.events.filter((event) => event.kind !== 'role')).toEqual([FAILED, CLOSED]);
      expect(console.error).toHaveBeenCalledWith(expect.any(String), expect.any(RangeError));

      broken.events.length = 0;
      broken.runtime.handleTabRequest(EMIT);
      expect(broken.events).toEqual([CLOSED]);

      await waitFor(() => false, 3);
      expect((await locks.query()).held).toEqual([]);
      const next = open(working);
      await waitFor(next.has('ready'));
      expect(next.events).toContainEqual({ isLeader: true, kind: 'role' });
      expect(next.events).toContainEqual(expect.objectContaining({ kind: 'ready' }));
      await next.runtime.dispose();
    }
  );

  it('without Web Locks does not go on as a follower', async () => {
    const broken = origin('memory://notes', undefined)(throwing);
    expect(broken.events).toEqual([FAILED]);
    broken.runtime.handleTabRequest(EMIT);
    expect(broken.events).toEqual([FAILED, CLOSED]);
  });

  it('names a mistake in the schema, as a boot that throws it does', async () => {
    const { events } = origin(
      'memory://notes',
      undefined
    )(() => {
      throw new ClientSchemaError('remove intents');
    });
    expect(events).toEqual([
      { context: { failure: 'client-schema' }, kind: 'error', message: 'remove intents' },
    ]);
  });

  it('once promoted fails the sync and the wipe it held, and passes the lead on', async () => {
    const open = origin('memory://notes', makeFakeLockManager());
    const first = open(() => ({
      dispose: async () => {},
      handle: async () => {}, // its boot never gets an answer, so what the others send waits
    }));
    await waitFor(first.has('role'));
    const second = open(throwing);
    const third = open(working);
    await waitFor(third.has('role'));
    second.runtime.handleTabRequest({
      changes: [],
      kind: 'sync',
      requestId: 'req-1',
      table: 'notes',
    });
    second.runtime.handleTabRequest({ kind: 'wipe', requestId: 'req-2' });

    await first.runtime.dispose();
    await waitFor(third.has('ready'));

    expect(second.events.map((event) => event.kind)).toEqual([
      'role',
      'error',
      'synced',
      'error',
      'closed',
    ]);
    expect(second.events[1]).toEqual(FAILED);
    // `closed` alone would say that the wipe was done.
    expect(second.events[3]).toMatchObject({ context: { failure: 'wipe' } });
    expect(third.events).toContainEqual({ isLeader: true, kind: 'role' });
    await third.runtime.dispose();
  });
});
