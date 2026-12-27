// Eviction routing in the leader. A teardown evict is skipped while another tab is attached (a
// closing tab must not wipe a live tab's rows); a revoked evict is always forwarded (access was
// withdrawn, so no sibling tab may keep the data readable). An absent `reason` means teardown.
import { describe, expect, it } from 'vitest';
import { asWorkspaceId } from '@statebloom/core';
import type { StoreCore, StoreEvent, StoreRequest } from '../protocol.js';
import { createLeader } from './leader.js';
import { waitFor } from './testing.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');

function leaderWithSecondTab() {
  const events: StoreEvent[] = [];
  const handled: StoreRequest[] = [];
  const createCore = (): StoreCore => ({
    handle: async (req) => {
      handled.push(req);
    },
    dispose: async () => {},
  });
  const leader = createLeader({
    channel: { close() {}, onmessage: null, postMessage: () => {} },
    clientId: 'tab-a',
    createCore,
    emitToTab: (event) => events.push(event),
    epoch: 1,
  });
  leader.onChannelMessage({ type: 'hello', clientId: 'tab-b' });
  return { events, handled, leader };
}

describe('createLeader eviction routing', () => {
  it('forwards a revoked evict to the core even with a second tab attached', async () => {
    const { handled, leader } = leaderWithSecondTab();
    leader.handleTabRequest({ kind: 'evict', reason: 'revoked', scope: { workspaceId: WS } });
    await waitFor(() => handled.length === 1);
    expect(handled).toEqual([{ kind: 'evict', reason: 'revoked', scope: { workspaceId: WS } }]);
  });

  it.each([
    ['an explicit teardown', { reason: 'teardown' as const }],
    ['an absent reason', {}],
  ])('skips %s evict while a second tab is attached', async (_name, reason) => {
    const { handled, leader } = leaderWithSecondTab();
    leader.handleTabRequest({ kind: 'evict', ...reason, scope: { workspaceId: WS } });
    // A later request proves the queue drained without the evict reaching the core.
    leader.handleTabRequest({ kind: 'evict', reason: 'revoked', scope: { workspaceId: WS } });
    await waitFor(() => handled.length === 1);
    expect(handled.map((r) => (r.kind === 'evict' ? r.reason : r.kind))).toEqual(['revoked']);
  });

  it('answers a teardown it skips', () => {
    const { events, handled, leader } = leaderWithSecondTab();
    leader.handleTabRequest({ kind: 'evict', requestId: 'evict-1', scope: { workspaceId: WS } });
    expect(events).toEqual([{ kind: 'answered', requestId: 'evict-1' }]);
    expect(handled).toEqual([]);
  });

  it('forwards a teardown evict when no other tab is attached', async () => {
    const handled: StoreRequest[] = [];
    const leader = createLeader({
      channel: undefined,
      clientId: 'tab-a',
      createCore: () => ({
        handle: async (req) => {
          handled.push(req);
        },
        dispose: async () => {},
      }),
      emitToTab: () => {},
      epoch: 1,
    });
    leader.handleTabRequest({ kind: 'evict', reason: 'teardown', scope: { workspaceId: WS } });
    await waitFor(() => handled.length === 1);
    expect(handled[0]).toMatchObject({ kind: 'evict', reason: 'teardown' });
  });
});
