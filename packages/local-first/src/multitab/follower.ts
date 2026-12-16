// The follower relay: no engine. Forwards its tab's requests to the leader and pipes the leader's
// events (addressed to this client) back to the tab. Boot is answered synthetically once a leader
// exists. Active subscriptions are shadowed so they can be replayed to a promoted leader, and so are
// emits until the leader acks them; syncs still awaiting their ack are failed instead, since one may
// already be applied. Given a lock manager, it holds its liveness lock for its lifetime and names it
// in `hello` (the rule is in `protocol.ts`).
//
// Boot: the tab's `boot` is sent to each leader this follower sees, which answers it with `ready`
// or, when the tab's user is not the store's, the owner error; the tab's boot settles on the first
// answer. A refused tab stops (`onEnd`). So does every tab once a leader reports a wipe, after
// dropping what it held for replay: nothing of the wiped store is sent to a later leader. The one
// exception is a tab whose `takeOver` boot caused the wipe: it waits for the next leader.
import type { StoreEvent, StoreRequest } from '../protocol.js';
import { STORE_OWNER_FAILURE, WIPED_ERROR_EVENT } from '../store-owner.js';
import type { ChannelLike, ChannelMessage, LockManagerLike } from './protocol.js';

const LEADER_REPLACED = 'the store leader changed before this sync was acknowledged';

export interface FollowerDeps {
  channel: ChannelLike;
  clientId: string; // parse-once-exempt: transport id (uuid for cross-tab routing), not a domain entity
  emitToTab: (event: StoreEvent) => void;
  /** The lock this tab holds while alive, advertised to the leader in `hello`. */
  liveness?: { lockName: string; locks: LockManagerLike } | undefined;
  /** Called when this tab stops: the leader refused its user, or the store was wiped. */
  onEnd?: () => void;
}

export interface Follower {
  /** The requests that re-create this tab's subscriptions on a new leader: each `subscribe` as the
   *  tab sent it, then its latest `setWindow`. */
  activeSubscriptions(): StoreRequest[];
  dispose(): void;
  /**
   * Ack every forwarded sync the leader has not acked yet with an error: the leader they
   * went to is gone, so their acks never arrive. Called when this tab is promoted.
   */
  failInFlightSyncs(): void;
  handleTabRequest(req: StoreRequest): void;
  /** Whether this tab issued a boot (so a tab that promotes must drive a real boot into its core). */
  needsBoot(): boolean;
  onChannelMessage(msg: ChannelMessage): void;
  /** The `wipe` this tab sent that no leader has reported done: a tab that promotes runs it. */
  pendingWipe(): StoreRequest | undefined;
  /** Free this tab's liveness lock: it was promoted, so no leader probes it any more. */
  releaseLiveness(): void;
  replaySubscriptions(): void;
  /** The emits forwarded to a leader that has not acked them, in the order the tab sent
   *  them: a tab promoted to leader hands them to its own core. */
  unackedEmits(): StoreRequest[];
}

/** A shadowed subscription: the `subscribe` exactly as the tab sent it, and the latest
 *  `setWindow` for it, kept beside the params rather than written into them. */
export interface ShadowedSubscription {
  readonly subscribe: Extract<StoreRequest, { kind: 'subscribe' }>;
  readonly window?: Extract<StoreRequest, { kind: 'setWindow' }>;
}

// Pure replay-bookkeeping step, separate so it can be unit-tested without a channel or a
// leader-promotion sequence. `subscribe` and `unsubscribe` shadow-mirror themselves (a re-subscribe
// drops the earlier window); `setWindow` becomes the shadowed subscription's window (identity if no
// subscribe is shadowed for that id); every other kind is identity. Params are never rewritten: a
// projection's params may be an array or a primitive, or an object with its own `start`/`limit`,
// and the replay must hand the new leader exactly what the tab sent.
export function reduceShadow(
  shadow: ReadonlyMap<string, ShadowedSubscription>,
  req: StoreRequest
): ReadonlyMap<string, ShadowedSubscription> {
  if (req.kind === 'subscribe') {
    const next = new Map(shadow);
    next.set(req.subscriptionId, { subscribe: req });
    return next;
  }
  if (req.kind === 'unsubscribe') {
    if (!shadow.has(req.subscriptionId)) return shadow;
    const next = new Map(shadow);
    next.delete(req.subscriptionId);
    return next;
  }
  if (req.kind === 'setWindow') {
    const prev = shadow.get(req.subscriptionId);
    if (!prev) return shadow;
    const next = new Map(shadow);
    next.set(req.subscriptionId, { subscribe: prev.subscribe, window: req });
    return next;
  }
  return shadow;
}

export function createFollower(deps: FollowerDeps): Follower {
  const { clientId: ownId, channel, emitToTab } = deps;
  let shadow: ReadonlyMap<string, ShadowedSubscription> = new Map(); // localId to subscription
  // syncIds forwarded to the current leader and not yet acked. Not replayed on a leader change like
  // subscriptions: the old leader may have applied the batch before going away, and re-applying it
  // on the new one could overwrite newer rows with it. Failed instead, so the tab's applyChanges
  // rejects and its caller re-reads from its source.
  const inFlightSyncs = new Set<string>();
  // Emits forwarded to the leader and not yet acked (by intent id, in send order). Unlike a sync,
  // an emit is replayed to the next leader: one the replaced leader never handled would otherwise be
  // lost, and one it did handle is already in the next leader's log, whose `emit` ignores it.
  const unackedEmits = new Map<string, StoreRequest>();
  let leaderEpoch = -1;
  let boot: StoreRequest | undefined; // this tab's boot, sent again to every new leader
  let bootPending = false; // no leader has answered it yet
  let wipe: StoreRequest | undefined;

  const forward = (req: StoreRequest): void =>
    channel.postMessage({ type: 'req', clientId: ownId, req });
  const subscriptionRequests = (): StoreRequest[] =>
    [...shadow.values()].flatMap(({ subscribe, window }) =>
      window === undefined ? [subscribe] : [subscribe, window]
    );
  const replay = (): void => {
    for (const req of subscriptionRequests()) forward(req);
  };
  const failInFlightSyncs = (): void => {
    for (const syncId of inFlightSyncs)
      emitToTab({ kind: 'synced', syncId, error: LEADER_REPLACED });
    inFlightSyncs.clear();
  };

  // The liveness lock, set once granted. `hello` names it only then, so a leader never
  // probes a lock this tab does not hold yet; a release that lands first hands it straight back.
  let livenessLock: string | undefined;
  let livenessReleased = false;
  let freeLivenessLock = (): void => {};
  const releaseLiveness = (): void => {
    livenessReleased = true;
    livenessLock = undefined;
    freeLivenessLock();
  };
  const hello = (): void =>
    channel.postMessage(
      livenessLock === undefined
        ? { type: 'hello', clientId: ownId }
        : { type: 'hello', clientId: ownId, livenessLock }
    );

  if (deps.liveness) {
    const { lockName, locks } = deps.liveness;
    void locks.request(lockName, { mode: 'exclusive' }, () => {
      if (livenessReleased) return Promise.resolve();
      livenessLock = lockName;
      hello();
      const { promise, resolve } = Promise.withResolvers<void>();
      freeLivenessLock = resolve;
      return promise; // held for this tab's lifetime; the browser frees it if the tab dies
    });
  } else {
    hello();
  }

  return {
    handleTabRequest(req) {
      if (req.kind === 'boot') {
        boot = req;
        bootPending = true;
        if (leaderEpoch >= 0) forward(req);
        return;
      }
      if (req.kind === 'dispose') {
        channel.postMessage({ type: 'gone', clientId: ownId });
        releaseLiveness();
        emitToTab({ kind: 'closed' });
        return;
      }
      if (req.kind === 'setAuth') return; // the leader uses its own tab's auth
      if (req.kind === 'wipe') {
        // The tab is signing out: the subscriptions and emits it holds are not replayed to a next
        // leader, only the wipe is, until a leader reports it done.
        shadow = new Map();
        unackedEmits.clear();
        wipe = req;
        forward(req);
        return;
      }
      shadow = reduceShadow(shadow, req);
      if (req.kind === 'sync' && req.syncId !== undefined) inFlightSyncs.add(req.syncId);
      if (req.kind === 'emit') unackedEmits.set(req.spec.id, req);
      forward(req);
    },
    onChannelMessage(msg) {
      if (msg.type === 'leader-announce') {
        if (msg.epoch === leaderEpoch) return;
        const isPromotion = leaderEpoch >= 0;
        // A leader this tab has not said hello to since holding its lock (a promoted one, or the
        // first, which may have been elected after the hello went out) learns the lock now.
        if (livenessLock !== undefined) hello();
        leaderEpoch = msg.epoch;
        if (isPromotion) failInFlightSyncs();
        if (wipe) {
          forward(wipe);
          return;
        }
        // Every leader judges this tab's user before it serves the tab; the requests below queue
        // behind that boot.
        if (boot) forward(boot);
        if (isPromotion) {
          replay();
          for (const req of unackedEmits.values()) forward(req);
        }
      } else if (msg.type === 'wiped') {
        shadow = new Map();
        unackedEmits.clear();
        failInFlightSyncs();
        wipe = undefined;
        // A boot with `takeOver` had the leader wipe the store for this tab: the tab goes on
        // waiting, and the next leader, this tab or another, boots the emptied store for it.
        if (msg.clientId === ownId && bootPending) return;
        if (msg.clientId !== ownId) emitToTab(WIPED_ERROR_EVENT);
        deps.onEnd?.();
      } else if (msg.type === 'emitted' && msg.clientId === ownId) {
        unackedEmits.delete(msg.intentId);
      } else if (msg.type === 'event' && msg.clientId === ownId) {
        const { event } = msg;
        if (event.kind === 'synced') inFlightSyncs.delete(event.syncId);
        if (event.kind === 'ready') {
          // A later leader answers the boot again; the tab booted once.
          if (!bootPending) return;
          bootPending = false;
        } else if (event.kind === 'closed' && bootPending) {
          return; // the closing of the store a takeover boot had wiped: the tab has no store yet
        } else if (event.kind === 'error' && bootPending) {
          bootPending = false;
        }
        emitToTab(event);
        if (event.kind === 'error' && event.context?.['failure'] === STORE_OWNER_FAILURE) {
          deps.onEnd?.();
        }
      }
    },
    failInFlightSyncs,
    releaseLiveness,
    replaySubscriptions: replay,
    activeSubscriptions: subscriptionRequests,
    unackedEmits: () => [...unackedEmits.values()],
    needsBoot: () => boot !== undefined,
    pendingWipe: () => wipe,
    dispose() {
      channel.postMessage({ type: 'gone', clientId: ownId });
      releaseLiveness();
      emitToTab({ kind: 'closed' });
    },
  };
}
