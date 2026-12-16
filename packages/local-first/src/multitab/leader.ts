// The leader runtime: owns the single StoreCore and multiplexes it across every tab. Subscriptions
// and sync acks are namespaced by clientId so one core serves all tabs; deltas and `synced` acks
// route by that prefix, other events to the client whose request is in flight. The main-thread
// client and createStoreCore need no multi-tab awareness: subscriptionId and syncId are opaque
// strings to them.
//
// Client liveness: a tab that dies never posts `gone`. Every LIVENESS_PROBE_MS (30 s) while any
// client that advertised a liveness lock in its `hello` is attached, the leader runs `locks.query()`
// and drops each such client whose lock is no longer held: its subscriptions are unsubscribed in the
// core and it leaves `clients`, so a later teardown `evict` is honoured. A dead client is therefore
// dropped at most 30 s (one probe, plus the query's own latency) after the browser frees its lock. A
// live tab, frozen or backgrounded included, keeps its lock and is never dropped however long it
// stays silent; a client that advertised no lock (an older build) is never probed. The rule and the
// lock are described in `protocol.ts`.
//
// One user per store: the leader's own tab's `boot` names the store's user, and the core refuses it
// (an `error` with `context.failure` `'store-owner'`) when the store belongs to someone else. A
// follower forwards its own `boot`, and the leader answers it once its own boot has gone through:
// `ready` when the users match, the owner error when they do not. A refused tab leaves the client
// set and none of its later requests reach the core. A leader whose own boot is refused stops
// serving (`onEnd`), so the election lock passes to the next tab and the followers' boots are
// answered by that leader instead. A follower boot of another user with `takeOver` is answered with
// a wipe instead of a refusal: the leader wipes the store, every other tab closes, and the lock
// passes on, so the taking-over tab boots the emptied store when it leads.
import type { BootTiming } from '../boot.js';
import type { StoreEvent, StoreRequest } from '../protocol.js';
import type { StoreCore } from '../protocol.js';
import { OWNER_ERROR_EVENT, STORE_OWNER_FAILURE, WIPED_ERROR_EVENT } from '../store-owner.js';
import type { ChannelLike, ChannelMessage, LockManagerLike } from './protocol.js';
import { prefixSub, splitSub } from './protocol.js';

/** How often the leader probes advertised client locks; also the drop bound for a dead tab. */
export const LIVENESS_PROBE_MS = 30_000;

// A follower's boot is answered without booting anything: the leader's engine is already warm.
const FOLLOWER_TIMING: BootTiming = { phases: {}, totalMs: 0 };
const BOOT_THREW_EVENT: StoreEvent = {
  kind: 'error',
  message: '[store] the store core failed to boot',
};

type BootRequest = Extract<StoreRequest, { kind: 'boot' }>;

export interface LeaderDeps {
  channel: ChannelLike | undefined;
  clientId: string; // parse-once-exempt: transport id (uuid for cross-tab routing), not a domain entity
  createCore: (emit: (event: StoreEvent) => void) => StoreCore;
  emitToTab: (event: StoreEvent) => void;
  epoch?: number;
  /** Probes followers' liveness locks; without it no client is ever probed. */
  locks?: LockManagerLike | undefined;
  /**
   * Called once the leader has stopped serving: its own boot was refused because the store belongs
   * to another user, or a `wipe` was handled. Every request after that is dropped; the runtime
   * gives up the election lock.
   */
  onEnd?: () => void;
}

export interface Leader {
  dispose(): Promise<void>;
  handleTabRequest(req: StoreRequest): void;
  onChannelMessage(msg: ChannelMessage): void;
}

export function createLeader(deps: LeaderDeps): Leader {
  const { clientId: ownId, channel, emitToTab, createCore, locks } = deps;
  const epoch = deps.epoch ?? Date.now();
  const clients = new Set<string>([ownId]);
  const subsByClient = new Map<string, Set<string>>(); // clientId to set of local subscriptionIds
  const livenessLocks = new Map<string, string>(); // clientId to the lock its hello advertised
  let probeTimer: ReturnType<typeof setInterval> | undefined;

  // The user of this tab's own boot, and how the core's boot for it went. Followers' boots wait in
  // `waitingBoots` (clientId to boot) until it has gone through.
  let ownUser: string | undefined; // parse-once-exempt: the application's opaque user id
  let ownBoot: 'none' | 'pending' | 'ready' | 'failed' = 'none';
  let bootFailure: StoreEvent | undefined;
  const waitingBoots = new Map<string, BootRequest>();
  const refused = new Set<string>(); // tabs whose user is not the store's
  // `closing`: a wipe was routed or the own boot was refused, so no later request is routed.
  // `ended`: the store is closed, so a request still queued is not handed to the core.
  let closing = false;
  let ended = false;

  let activeClientId = ownId;
  const sendToClient = (target: string, event: StoreEvent): void => {
    if (target === ownId) emitToTab(event);
    else channel?.postMessage({ type: 'event', clientId: target, event });
  };

  const core = createCore((event) => {
    if (event.kind === 'delta') {
      const split = splitSub(event.subscriptionId);
      if (split) sendToClient(split.clientId, { ...event, subscriptionId: split.localId });
      else sendToClient(ownId, event);
    } else if (event.kind === 'synced') {
      // By the id, not by the in-flight client: a core may ack after a later request has started.
      const split = splitSub(event.syncId);
      if (split) sendToClient(split.clientId, { ...event, syncId: split.localId });
      else sendToClient(ownId, event);
    } else {
      sendToClient(activeClientId, event); // ready / error / inspection / closed / role
    }
    if (ownBoot === 'pending' && activeClientId === ownId) {
      if (event.kind === 'ready') settleOwnBoot('ready', undefined);
      else if (event.kind === 'error') settleOwnBoot('failed', event);
    }
  });

  let q: Promise<void> = Promise.resolve();
  const enqueue = (from: string, req: StoreRequest): void => {
    q = q.then(async () => {
      if (ended) return;
      activeClientId = from;
      try {
        await core.handle(req);
      } catch (error) {
        // A core that throws on boot instead of reporting an `error` would leave this tab and every
        // waiting follower without an answer to their boot. The queue still stops as before.
        if (req.kind === 'boot' && ownBoot === 'pending') {
          emitToTab(BOOT_THREW_EVENT);
          settleOwnBoot('failed', BOOT_THREW_EVENT);
        }
        throw error;
      }
      // A follower holds its emit until a core has handled it, to replay it to the next leader if
      // this one goes away first; this tells it to let go.
      if (req.kind === 'emit' && from !== ownId) {
        channel?.postMessage({ type: 'emitted', clientId: from, intentId: req.spec.id });
      }
    });
  };

  const dropClient = (from: string): void => {
    clients.delete(from);
    waitingBoots.delete(from);
    livenessLocks.delete(from);
    if (livenessLocks.size === 0 && probeTimer !== undefined) {
      clearInterval(probeTimer);
      probeTimer = undefined;
    }
    const subs = subsByClient.get(from);
    if (subs) {
      for (const localId of subs)
        enqueue(from, { kind: 'unsubscribe', subscriptionId: prefixSub(from, localId) });
      subsByClient.delete(from);
    }
  };

  // Drop every probed client whose lock the browser has freed. The candidates are fixed
  // before the query and each is re-checked after it, so a client that re-advertised meanwhile is
  // judged on the next probe rather than this one.
  const probe = async (lockManager: LockManagerLike): Promise<void> => {
    const probed = [...livenessLocks];
    const { held = [] } = await lockManager.query();
    const live = new Set(held.map((lock) => lock.name));
    for (const [id, name] of probed) {
      if (!live.has(name) && livenessLocks.get(id) === name) dropClient(id);
    }
  };

  const watch = (id: string, livenessLock: string | undefined): void => {
    if (!locks || livenessLock === undefined || id === ownId) return;
    livenessLocks.set(id, livenessLock);
    probeTimer ??= setInterval(() => void probe(locks), LIVENESS_PROBE_MS);
  };

  const announce = (): void => channel?.postMessage({ type: 'leader-announce', epoch });

  const end = (): void => {
    closing = true;
    ended = true;
    clearInterval(probeTimer);
    probeTimer = undefined;
    deps.onEnd?.();
  };

  const refuse = (from: string): void => {
    refused.add(from);
    dropClient(from);
    sendToClient(from, OWNER_ERROR_EVENT);
  };

  // Answer a follower's boot: `ready` when its user is the store's, the owner error when not (or,
  // for a takeover boot, a wipe of the store, after which the next leader boots it for that tab),
  // the leader's own boot failure when that failed. Before the leader's own boot has gone through,
  // the follower waits.
  const judge = (from: string, boot: BootRequest): void => {
    if (ownBoot === 'ready') {
      if (boot.userId === ownUser)
        sendToClient(from, { kind: 'ready', timing: FOLLOWER_TIMING, warm: true });
      else if (boot.takeOver) wipe(from, { kind: 'wipe' });
      else refuse(from);
    } else if (bootFailure !== undefined) {
      sendToClient(from, bootFailure);
    } else {
      waitingBoots.set(from, boot);
    }
  };

  function settleOwnBoot(outcome: 'ready' | 'failed', failure: StoreEvent | undefined): void {
    if (failure?.kind === 'error' && failure.context?.['failure'] === STORE_OWNER_FAILURE) {
      // The store belongs to another user: stop serving, so a tab of that user can lead it. The
      // waiting followers send their boot again to the next leader.
      ownBoot = 'failed';
      end();
      q = q.then(() => {
        activeClientId = ownId;
        return core.handle({ kind: 'dispose' });
      });
      return;
    }
    ownBoot = outcome;
    bootFailure = failure;
    const waiting = [...waitingBoots];
    waitingBoots.clear();
    for (const [id, boot] of waiting) judge(id, boot);
  }

  // A wipe is never skipped, whoever is attached: it runs after every request queued before it,
  // then every other tab is told the store is gone and the leader stops serving.
  function wipe(from: string, req: StoreRequest): void {
    closing = true;
    q = q.then(async () => {
      activeClientId = from;
      try {
        await core.handle(req);
      } finally {
        channel?.postMessage({ type: 'wiped', clientId: from });
        if (from !== ownId) {
          emitToTab(WIPED_ERROR_EVENT);
          emitToTab({ kind: 'closed' });
        }
        end();
      }
    });
  }

  function route(from: string, req: StoreRequest): void {
    if (closing) return;
    if (req.kind === 'boot') {
      judge(from, req); // only a follower's boot is routed; the leader's own is enqueued
      return;
    }
    if (req.kind === 'dispose') return; // leader owns engine lifecycle
    if (req.kind === 'setAuth') {
      if (from !== ownId) return; // followers' auth dropped
      // Credentials for another user than the store's never reach the core's submit port.
      if (req.userId !== ownUser) {
        emitToTab(OWNER_ERROR_EVENT);
        return;
      }
    }
    if (req.kind === 'wipe') {
      wipe(from, req);
      return;
    }
    // A `revoked` eviction is honoured unconditionally: access has been withdrawn, so the data must
    // not stay readable from a sibling tab that is still attached. Any other eviction is a teardown
    // (an absent `reason` means `teardown`), and is honoured only when no other tab still needs the
    // workspace data; otherwise it is skipped, because a closing follower must not wipe a live tab's
    // rows. The caller keeps its subscriptions either way; a tab actually leaving cleans up via
    // `client-gone`, not evict.
    if (req.kind === 'evict' && req.reason !== 'revoked') {
      const othersConnected = [...clients].some((c) => c !== from);
      if (othersConnected) return;
    }
    if (req.kind === 'subscribe') {
      let s = subsByClient.get(from);
      if (!s) subsByClient.set(from, (s = new Set()));
      s.add(req.subscriptionId);
    } else if (req.kind === 'unsubscribe') {
      subsByClient.get(from)?.delete(req.subscriptionId);
    }
    // Namespace the subscription id by client so two tabs' `sub-1`s never collide, and a sync's
    // `syncId` the same way so its ack finds its way back. The cast avoids the excess-property
    // check on the spread (only sub-bearing members reach that branch).
    let prefixed: StoreRequest = req;
    if ('subscriptionId' in req) {
      prefixed = { ...req, subscriptionId: prefixSub(from, req.subscriptionId) } as StoreRequest;
    } else if (req.kind === 'sync' && req.syncId !== undefined) {
      prefixed = { ...req, syncId: prefixSub(from, req.syncId) };
    }
    enqueue(from, prefixed);
  }

  announce();

  return {
    handleTabRequest(req) {
      if (req.kind === 'boot') {
        if (closing) return;
        ownUser = req.userId;
        ownBoot = 'pending';
        enqueue(ownId, req); // the leader's own tab boot drives the real engine boot, then `ready`
        announce();
        return;
      }
      route(ownId, req);
    },
    onChannelMessage(msg) {
      // A refused tab is not attached: its hello and requests are ignored.
      if (msg.type === 'hello' && !refused.has(msg.clientId)) {
        clients.add(msg.clientId);
        watch(msg.clientId, msg.livenessLock);
        announce(); // let a late joiner send its boot
      } else if (msg.type === 'gone') {
        dropClient(msg.clientId);
      } else if (msg.type === 'req' && !refused.has(msg.clientId)) {
        clients.add(msg.clientId);
        route(msg.clientId, msg.req);
      }
    },
    async dispose() {
      clearInterval(probeTimer);
      probeTimer = undefined;
      await q;
      activeClientId = ownId;
      await core.handle({ kind: 'dispose' });
    },
  };
}
