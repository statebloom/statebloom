// Any script on the origin that knows the dataDir can post on the multi-tab channel. The runtime
// parses each message before its leader or follower sees it: one that does not match the protocol
// is dropped with a warning, the handler does not throw, and later valid messages still arrive.
import { asEntityId, asIntentId, asProjectId, asWorkspaceId } from '@statebloom/core';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { StoreEvent, StoreRequest } from '../protocol.js';
import { channelMessageSchema, type ChannelMessage, type LockManagerLike } from './protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import { createChannelBus, readyAtBoot, waitFor } from './testing.js';

let warn: MockInstance<typeof console.warn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
});

/** A lock manager that never grants: the runtime stays a follower. */
const neverGranted: LockManagerLike = {
  request: () => new Promise(() => {}),
  query: async () => ({ held: [] }),
};

describe('createMultiTabRuntime channel validation', () => {
  it('drops malformed messages before the leader routes them to its core', async () => {
    const handled: StoreRequest[] = [];
    const channel = createChannelBus().open();
    const boot: StoreRequest = {
      kind: 'boot',
      dataDir: 'memory://',
      userId: 'user-a',
      workspaceId: asWorkspaceId('22222222-2222-4222-8222-222222222222'),
    };
    createMultiTabRuntime({
      channel,
      clientId: 'tab-a',
      createCore: readyAtBoot(() => ({
        handle: async (req) => {
          handled.push(req);
        },
        dispose: async () => {},
      })),
      emitToTab: () => {},
    }).handleTabRequest(boot); // no lock manager: this tab leads at once
    channel.onmessage?.({ data: { clientId: 'tab-x', req: boot, type: 'req' } });

    const malformed: unknown[] = [
      'req',
      null,
      { clientId: 'tab-x', type: 'shutdown' },
      { req: { kind: 'inspect' }, type: 'req' },
      {
        clientId: 'tab-x',
        req: { kind: 'evict', reason: 'revoked', scope: { workspaceId: 42 } },
        type: 'req',
      },
    ];
    for (const data of malformed) channel.onmessage?.({ data });
    channel.onmessage?.({ data: { clientId: 'tab-x', req: { kind: 'flush' }, type: 'req' } });
    await waitFor(() => handled.length > 0);

    expect(handled).toEqual([{ kind: 'flush' }]);
    expect(warn).toHaveBeenCalledTimes(malformed.length);
  });

  it('drops malformed messages before the follower passes them to its tab', () => {
    const events: StoreEvent[] = [];
    const channel = createChannelBus().open();
    createMultiTabRuntime({
      channel,
      clientId: 'tab-b',
      createCore: () => ({ handle: async () => {}, dispose: async () => {} }),
      emitToTab: (e) => events.push(e),
      locks: neverGranted,
    });

    const malformed: unknown[] = [
      42,
      null,
      { clientId: 'tab-b', type: 'promote' },
      { event: { kind: 'synced', requestId: 'sync-1' }, type: 'event' },
      { clientId: 'tab-b', event: { kind: 'synced' }, type: 'event' },
      { clientId: 'tab-b', event: 'ready', type: 'event' },
      { epoch: '2', type: 'leader-announce' },
    ];
    for (const data of malformed) channel.onmessage?.({ data });
    channel.onmessage?.({
      data: { clientId: 'tab-b', event: { kind: 'synced', requestId: 'sync-1' }, type: 'event' },
    });

    expect(events).toEqual([
      { isLeader: false, kind: 'role' },
      { kind: 'synced', requestId: 'sync-1' },
    ]);
    expect(warn).toHaveBeenCalledTimes(malformed.length);
  });
});

// One valid request and event of every kind. Keyed by kind, so adding a kind to the protocol does
// not compile until it is listed here.
const REQUESTS = {
  boot: {
    dataDir: 'idb://notes',
    kind: 'boot',
    userId: 'u-1',
    workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
  },
  subscribe: { kind: 'subscribe', params: ['urgent'], projection: 'notes', subscriptionId: 's-1' },
  setWindow: { end: 50, kind: 'setWindow', start: 0, subscriptionId: 's-1' },
  unsubscribe: { kind: 'unsubscribe', subscriptionId: 's-1' },
  sync: {
    changes: [
      { op: 'upsert', row: { id: 'n-1' } },
      { key: { id: 'n-2' }, op: 'delete' },
    ],
    kind: 'sync',
    requestId: 'sync-1',
    table: 'notes',
    trace: 'tr/span',
  },
  evict: {
    kind: 'evict',
    reason: 'revoked',
    requestId: 'evict-1',
    scope: { workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b') },
  },
  'evict-project': {
    kind: 'evict-project',
    requestId: 'evict-2',
    scope: { projectId: asProjectId('0b7e2c4d-1a3f-4e5b-8c6d-9e0f1a2b3c4d') },
  },
  setAuth: {
    apiBaseUrl: 'https://api.example.test',
    kind: 'setAuth',
    token: null,
    userId: 'u-1',
    workspaceId: 'ws-1',
  },
  emit: {
    kind: 'emit',
    spec: {
      auditLabel: 'note.title.update',
      change: { title: 'renamed' },
      entityTable: 'notes',
      entityId: 'n-1',
      expectedRevision: 3,
      id: 'i-1',
      ts: 1,
    },
  },
  flush: { kind: 'flush' },
  resolveConflict: { intentId: 'i-1', kind: 'resolveConflict' },
  acknowledgeReject: { intentId: 'i-1', kind: 'acknowledgeReject' },
  retryUnanswered: { intentId: 'i-1', kind: 'retryUnanswered' },
  discardUnanswered: { intentId: 'i-1', kind: 'discardUnanswered' },
  subscribeSyncState: { kind: 'subscribeSyncState', subscriptionId: 's-2' },
  unsubscribeSyncState: { kind: 'unsubscribeSyncState', subscriptionId: 's-2' },
  inspect: { kind: 'inspect' },
  dispose: { kind: 'dispose' },
  wipe: { kind: 'wipe' },
  ping: { kind: 'ping' },
  confirmAccess: { at: 1_700_000_000_000, kind: 'confirmAccess', requestId: 'confirm-1' },
} satisfies { [K in StoreRequest['kind']]: Extract<StoreRequest, { kind: K }> };

const EVENTS = {
  ready: { kind: 'ready', timing: { phases: { open: 3 }, totalMs: 3 }, warm: true },
  delta: {
    delta: { rows: [{ id: 'n-1' }], start: 0, type: 'window' },
    kind: 'delta',
    subscriptionId: 's-1',
  },
  inspection: {
    kind: 'inspection',
    snapshot: { conflicts: [], intents: [], subscriptions: [], traces: [] },
  },
  syncState: {
    kind: 'syncState',
    state: {
      pending: 2,
      rejects: [
        {
          auditLabel: 'note.title.update',
          change: { title: 'renamed' },
          entityTable: 'notes',
          entityId: asEntityId('n-1'),
          intentId: asIntentId('i-1'),
          reason: 'unanswered',
        },
      ],
      retrying: [
        {
          attempt: 1,
          auditLabel: 'note.title.update',
          change: { title: 'again' },
          entityTable: 'notes',
          entityId: asEntityId('n-2'),
          intentId: asIntentId('i-2'),
        },
      ],
    },
    subscriptionId: 's-2',
  },
  error: { context: { op: 'evict' }, kind: 'error', message: 'failed' },
  closed: { kind: 'closed' },
  answered: { kind: 'answered', requestId: 'evict-1' },
  emitted: { intentId: 'i-1', kind: 'emitted' },
  role: { isLeader: true, kind: 'role' },
  access: { kind: 'access', locked: true, until: 1_700_000_000_000 },
  pong: { kind: 'pong' },
  synced: { error: 'gone', kind: 'synced', requestId: 'sync-1', trace: 'tr/span' },
} satisfies { [K in StoreEvent['kind']]: Extract<StoreEvent, { kind: K }> };

describe('channelMessageSchema', () => {
  const valid: ChannelMessage[] = [
    ...Object.values(REQUESTS).map((req): ChannelMessage => ({
      clientId: 'tab-b',
      req,
      type: 'req',
    })),
    ...Object.values(EVENTS).map((event): ChannelMessage => ({
      clientId: 'tab-b',
      event,
      type: 'event',
    })),
    { epoch: 1, type: 'leader-announce' },
    { clientId: 'tab-b', type: 'hello' },
    { clientId: 'tab-b', livenessLock: 'statebloom:idb://notes:client:tab-b', type: 'hello' },
    { clientId: 'tab-b', type: 'gone' },
    { clientId: 'tab-b', req: { kind: 'flush' }, reqId: 'req-1', to: 0.5, type: 'req' },
    { clientId: 'tab-b', intentId: 'i-1', type: 'emitted' },
    { clientId: 'tab-b', reqId: 'req-1', type: 'handled' },
    { clientId: 'tab-b', type: 'wiped' },
  ];

  it.each(valid.map((msg) => [msg.type, msg] as const))(
    'accepts a valid %s message whole',
    (_, msg) => {
      expect(channelMessageSchema.parse(msg)).toEqual(msg);
    }
  );
});
