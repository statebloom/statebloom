// How the leader routes by the request an event answers, and what it does with a request that names
// another user than the store's.
import { asWorkspaceId } from '@statebloom/core';
import { describe, expect, it } from 'vitest';
import type { StoreEvent, StoreRequest } from '../protocol.js';
import { createLeader } from './leader.js';
import type { ChannelMessage } from './protocol.js';
import { waitFor } from './testing.js';

const WS = asWorkspaceId('22222222-2222-4222-8222-222222222222');
const boot = (userId: string, requestId: string): StoreRequest => ({
  dataDir: 'memory://ws',
  kind: 'boot',
  requestId,
  userId,
  workspaceId: WS,
});

async function leaderWithFollower() {
  const own: StoreEvent[] = [];
  const posted: ChannelMessage[] = [];
  const handled: StoreRequest[] = [];
  let tell: (event: StoreEvent) => void = () => {};
  const leader = createLeader({
    channel: { close() {}, onmessage: null, postMessage: (msg) => posted.push(msg) },
    clientId: 'tab-a',
    createCore(emit) {
      tell = emit;
      return {
        dispose: async () => {},
        async handle(req) {
          handled.push(req);
          if (req.kind !== 'boot') return;
          const { requestId } = req;
          emit({
            kind: 'ready',
            timing: { phases: {}, totalMs: 1 },
            warm: false,
            ...(requestId === undefined ? {} : { requestId }),
          });
        },
      };
    },
    emitToTab: (event) => own.push(event),
    epoch: 1,
  });
  const ask = (req: StoreRequest) =>
    leader.onChannelMessage({ clientId: 'tab-b', req, type: 'req' });
  leader.handleTabRequest(boot('user-a', 'req-0'));
  ask(boot('user-a', 'req-7'));
  const told = () =>
    posted.flatMap((m) => (m.type === 'event' && m.clientId === 'tab-b' ? [m.event] : []));
  await waitFor(() => told().length === 1);
  return { ask, handled, leader, own, tell: (event: StoreEvent) => tell(event), told };
}

describe('the leader and the id of a request', () => {
  it('answers each boot under the id its own tab gave it', async () => {
    const { own, told } = await leaderWithFollower();
    expect(own).toMatchObject([{ kind: 'ready', requestId: 'req-0' }]);
    expect(told()).toMatchObject([{ kind: 'ready', requestId: 'req-7', warm: true }]);
  });

  it('routes an answer to the tab that asked, whichever request the core is on by then', async () => {
    const { ask, handled, leader, own, tell, told } = await leaderWithFollower();
    ask({ kind: 'flush', requestId: 'req-1' });
    ask({ kind: 'inspect', requestId: 'req-2' });
    leader.handleTabRequest({ kind: 'flush', requestId: 'req-1' });
    await waitFor(() => handled.length === 4);
    const [, inspectOfB, flushOfB, flushOfA] = handled; // reads go ahead of a flush
    own.length = 0;

    // This tab's flush is the last one the core was given.
    tell({ kind: 'answered', requestId: flushOfA?.requestId ?? '' });
    const snapshot = { conflicts: [], intents: [], subscriptions: [], traces: [] };
    tell({ kind: 'inspection', requestId: inspectOfB?.requestId ?? '', snapshot });
    tell({
      context: { failure: 'request', request: 'flush' },
      kind: 'error',
      message: 'failed',
      requestId: flushOfB?.requestId ?? '',
    });
    expect(own).toEqual([{ kind: 'answered', requestId: 'req-1' }]);
    expect(told().slice(1)).toMatchObject([
      { kind: 'inspection', requestId: 'req-2' },
      { kind: 'error', requestId: 'req-1' },
    ]);
    // Without an id, an event is of the tab whose request the core had last, as before ids.
    tell({ kind: 'inspection', snapshot });
    expect(own.at(-1)).toEqual({ kind: 'inspection', snapshot });
  });

  it('refuses a wipe that names another user, and goes on serving the store', async () => {
    const { ask, handled, leader, told } = await leaderWithFollower();
    ask({ kind: 'wipe', requestId: 'req-8', userId: 'user-b' });
    expect(told().at(-1)).toMatchObject({
      context: { failure: 'store-owner' },
      kind: 'error',
      requestId: 'req-8',
    });
    leader.handleTabRequest({ kind: 'flush' });
    await waitFor(() => handled.length === 2);
    expect(handled.map((req) => req.kind)).toEqual(['boot', 'flush']);
  });
});
