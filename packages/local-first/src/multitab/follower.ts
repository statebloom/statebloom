// The follower relay: no engine. Forwards its tab's requests to the leader and pipes the leader's
// events (addressed to this client) back to the tab. Boot is answered synthetically once a leader
// exists. Given a lock manager, it holds its liveness lock for its lifetime and names it in `hello`
// (the rule is in `protocol.ts`).
//
// Across a leader change, by request kind:
//   - `subscribe`, its latest `setWindow` and `subscribeSyncState` are shadowed while active and
//     sent to each new leader, which answers them from its own store core.
//   - `emit`, a `'revoked'` `evict`, `evict-project`, `flush`, `resolveConflict`,
//     `acknowledgeReject`, `retryUnanswered`, `discardUnanswered`, `confirmAccess` and `inspect` are held until a
//     leader's core has handled them, and sent to each new leader until then, in the order the tab
//     made them. Handling one twice has the effect of handling it once. An unanswered write is known
//     to the old leader's memory only, so a `retryUnanswered` or `discardUnanswered` that arrives
//     after the change finds nothing: the new leader sends the write again.
//   - a revocation (a `'revoked'` `evict`, or an `evict-project`) that a leader's core rejected stays
//     held too, for the next leader, until the tab asks for the same one again: the tab was told that
//     it failed, and the data must go all the same.
//   - `wipe` is held the same way, and replaces everything else that is held but the boot, which goes
//     first: the store may be another user's by then.
//   - a `sync` not acked yet is failed, since the old leader may already have applied it.
//   - a teardown `evict` is answered here and not sent: the leader skips it while another tab is
//     attached, and its own tab always is.
//   - `setAuth` is never forwarded: the leader uses its own tab's. The last one for the store's user
//     and workspace is kept here, in memory, for the core this tab runs once it leads. It is on no channel and in no
//     storage.
// Every request names the leader it is sent to, so another leader drops it and none runs twice
// (`protocol.ts`). Nothing is sent before the first leader is known.
//
// An emit the leader's core rejected is dropped from what is held for replay, and its rejection
// event goes on to the tab: as in a single tab, where the coordinator rolls back an emit whose
// persistence failed, that write was not accepted. Replaying it to a next leader would apply a
// write the tab was told failed, or fail again on every leader. The tab learns which write it was
// from the event's `context.intentId`, and emitting it again is the application's choice.
//
// Boot: the tab's `boot` is sent to each leader this follower sees, which answers it with `ready`
// or, when the tab's user or workspace is not the store's, the error for that; the tab's boot settles on the first
// answer. It carries `takeOver` only until that answer: the choice was made for the store as it was
// then, not for one that a later leader serves to someone else. A refused tab stops (`onEnd`), which
// also answers a `wipe` it holds: there is no store of its user and workspace here. So does every tab once a leader reports a
// wipe, after dropping what it held for replay: nothing of the wiped store is sent to a later leader.
// The one exception is a tab whose `takeOver` boot caused the wipe: it waits for the next leader.
import type { StoreEvent, StoreRequest } from '../protocol.js';
import { REQUEST_FAILURE } from '../request-failure.js';
import { STORE_LOCKED_FAILURE } from '../store-locked.js';
import {
  refusalOf,
  STORE_OWNER_FAILURE,
  STORE_WORKSPACE_FAILURE,
  WIPED_ERROR_EVENT,
  wipeFailedEvent,
} from '../store-owner.js';
import { answering } from '../answer.js';
import {
  isRevocation,
  type ChannelLike,
  type ChannelMessage,
  type LockManagerLike,
} from './protocol.js';

const LEADER_REPLACED = 'the store leader changed before this sync was acknowledged';

const NOT_REMOVED =
  '[store] the data directory was not removed: a tab on an older version of the application led the store';

export interface FollowerDeps {
  channel: ChannelLike;
  clientId: string; // parse-once-exempt: transport id (uuid for cross-tab routing), not a domain entity
  emitToTab: (event: StoreEvent) => void;
  /** The lock this tab holds while alive, advertised to the leader in `hello`. */
  liveness?: { lockName: string; locks: LockManagerLike } | undefined;
  /**
   * Called when this tab stops: the leader refused its user or workspace, or the store was wiped, with
   * `wipeFailure` when that wipe failed.
   */
  onEnd?: (wipeFailure?: string) => void;
  /** The id in the registry of the store this tab booted; absent for a store without an entry. */
  storeId?: string | undefined; // parse-once-exempt: random token compared for equality only
}

export interface Follower {
  /** The requests that re-create this tab's subscriptions on a new leader: each `subscribe` as the
   *  tab sent it, then its latest `setWindow`, then each `subscribeSyncState`. */
  activeSubscriptions(): StoreRequest[];
  /** The boot a new leader judges this tab by, if the tab sent one: a tab that promotes drives it
   *  into its own core. */
  bootRequest(): Extract<StoreRequest, { kind: 'boot' }> | undefined;
  /** The last credentials this tab's page gave, for the core of a tab that promotes. */
  credentials(): StoreRequest | undefined;
  dispose(): void;
  /**
   * Ack every forwarded sync the leader has not acked yet with an error: the leader they
   * went to is gone, so their acks never arrive. Called when this tab is promoted.
   */
  failInFlightSyncs(): void;
  handleTabRequest(req: StoreRequest): void;
  /** The requests no leader is known to have handled, in the order the tab made them: a tab
   *  promoted to leader hands them to its own core. */
  heldRequests(): StoreRequest[];
  onChannelMessage(msg: ChannelMessage): void;
  /** The `wipe` this tab sent that no leader has reported done: a tab that promotes runs it. */
  pendingWipe(): StoreRequest | undefined;
  /** Free this tab's liveness lock: it was promoted, so no leader probes it any more. */
  releaseLiveness(): void;
  replaySubscriptions(): void;
}

/** Whether `req` is held for a next leader until a leader's core has handled it. */
function isHeld(req: StoreRequest): boolean {
  if (isRevocation(req)) return true;
  switch (req.kind) {
    case 'acknowledgeReject':
    case 'confirmAccess':
    case 'discardUnanswered':
    case 'emit':
    case 'flush':
    case 'inspect':
    case 'resolveConflict':
    case 'retryUnanswered':
      return true;
    default:
      return false;
  }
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
  // The tab's open sync-state subscriptions, by localId: a new leader answers each with its state.
  const syncStateShadow = new Map<string, StoreRequest>();
  // The request ids of the syncs forwarded to the current leader and not yet acked. Not replayed on a leader change like
  // subscriptions: the old leader may have applied the batch before going away, and re-applying it
  // on the new one could overwrite newer rows with it. Failed instead, so the tab's applyChanges
  // rejects and its caller re-reads from its source.
  const inFlightSyncs = new Set<string>();
  // The held requests no leader has acked, in send order. An emit is keyed by `emitKey` of its
  // intent id (an `emitted` releases it), any other by the `reqId` it is sent with (a `handled`
  // does). An intent id is the application's and may be any string, so the prefixes keep the two
  // apart. An emit the replaced leader did handle is already in the next leader's log, whose `emit`
  // ignores it.
  const held = new Map<string, StoreRequest>();
  const emitKey = (intentId: string): string => `emit:${intentId}`; // parse-once-exempt: wire id
  // A revocation a leader has reported failed is held under what it revokes, so asking again takes its
  // place rather than adding one more for the next leader.
  const failedKey = ({ kind, scope }: Extract<StoreRequest, { scope: unknown }>): string =>
    `failed:${kind}:${JSON.stringify(scope)}`;
  let nextReqId = 0;
  let leaderEpoch: number | undefined; // the leader requests are sent to; none is known at first
  let boot: Extract<StoreRequest, { kind: 'boot' }> | undefined; // sent again to every new leader
  let bootPending = false; // no leader has answered it yet
  let wipe: StoreRequest | undefined;
  let credentials: StoreRequest | undefined;
  const bootAnswered = (): void => {
    bootPending = false;
    if (boot?.takeOver) {
      const { takeOver: _used, ...again } = boot;
      boot = again;
    }
  };

  const forward = (
    req: StoreRequest,
    reqId?: string // parse-once-exempt: worker-protocol request id, compared for equality only
  ): void => {
    if (leaderEpoch === undefined) return;
    channel.postMessage({
      type: 'req',
      clientId: ownId,
      req,
      to: leaderEpoch,
      ...(reqId === undefined ? {} : { reqId }),
    });
  };
  const subscriptionRequests = (): StoreRequest[] => [
    ...[...shadow.values()].flatMap(({ subscribe, window }) =>
      window === undefined ? [subscribe] : [subscribe, window]
    ),
    ...syncStateShadow.values(),
  ];
  const replay = (): void => {
    for (const req of subscriptionRequests()) forward(req);
  };
  const failInFlightSyncs = (): void => {
    for (const requestId of inFlightSyncs)
      emitToTab({ kind: 'synced', requestId, error: LEADER_REPLACED });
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
        forward(req);
        return;
      }
      if (req.kind === 'setAuth') {
        const refusal = boot && refusalOf(req, boot);
        if (refusal !== undefined) {
          emitToTab({ ...refusal, ...answering(req) }); // as a leader refuses it
          return;
        }
        const { requestId: _answered, ...kept } = req;
        credentials = kept;
      }
      // The leader uses its own tab's auth, and skips a teardown.
      if (req.kind === 'setAuth' || (req.kind === 'evict' && req.reason !== 'revoked')) {
        if (req.requestId !== undefined) {
          emitToTab({ kind: 'answered', requestId: req.requestId });
        }
        return;
      }
      if (req.kind === 'wipe') {
        // The tab is signing out: the subscriptions and requests it holds are not replayed to a
        // next leader, only the wipe is, until a leader reports it done.
        shadow = new Map();
        syncStateShadow.clear();
        held.clear();
        credentials = undefined;
        wipe = req;
        forward(req);
        return;
      }
      shadow = reduceShadow(shadow, req);
      if (req.kind === 'subscribeSyncState') syncStateShadow.set(req.subscriptionId, req);
      else if (req.kind === 'unsubscribeSyncState') syncStateShadow.delete(req.subscriptionId);
      if (req.kind === 'sync' && req.requestId !== undefined) inFlightSyncs.add(req.requestId);
      if (isHeld(req)) {
        if (isRevocation(req)) held.delete(failedKey(req));
        const key = req.kind === 'emit' ? emitKey(req.spec.id) : `req-${nextReqId++}`;
        held.set(key, req);
        forward(req, key);
      } else {
        forward(req);
      }
    },
    onChannelMessage(msg) {
      if (msg.type === 'leader-announce') {
        if (msg.epoch === leaderEpoch) return;
        // A leader this tab has not said hello to since holding its lock (a promoted one, or the
        // first, which may have been elected after the hello went out) learns the lock now.
        if (livenessLock !== undefined) hello();
        leaderEpoch = msg.epoch;
        failInFlightSyncs();
        // Every leader judges this tab's user before it serves the tab; the requests below wait
        // for that answer.
        if (boot) forward(boot);
        if (wipe) {
          forward(wipe);
          return;
        }
        replay();
        for (const [key, req] of held) forward(req, key);
      } else if (msg.type === 'wiped') {
        if (msg.storeId !== undefined && msg.storeId !== deps.storeId) return; // an earlier store
        shadow = new Map();
        syncStateShadow.clear();
        held.clear();
        failInFlightSyncs();
        const asked = wipe !== undefined;
        wipe = undefined;
        // A boot with `takeOver` had the leader wipe the store for this tab: the tab goes on
        // waiting, and the next leader, this tab or another, boots the emptied store for it.
        if (msg.clientId === ownId && bootPending) return;
        const failure = msg.failure ?? (msg.removesDataDir ? undefined : NOT_REMOVED);
        if (msg.clientId !== ownId) {
          // Two tabs asked for a wipe: the leader ran the other's, and its failure is this one's.
          if (asked && failure !== undefined) emitToTab(wipeFailedEvent(failure));
          emitToTab(WIPED_ERROR_EVENT);
        } else if (!msg.removesDataDir) {
          // A leader that removes the directory sends this tab its own failure.
          emitToTab(wipeFailedEvent(NOT_REMOVED));
        }
        deps.onEnd?.(failure);
      } else if (msg.type === 'emitted' && msg.clientId === ownId) {
        held.delete(emitKey(msg.intentId));
      } else if (msg.type === 'handled' && msg.clientId === ownId) {
        held.delete(msg.reqId);
      } else if (msg.type === 'event' && msg.clientId === ownId) {
        const { event } = msg;
        if (event.kind === 'synced') inFlightSyncs.delete(event.requestId);
        const failure = event.kind === 'error' ? event.context?.['failure'] : undefined;
        if (
          event.kind === 'error' &&
          event.context !== undefined &&
          (failure === REQUEST_FAILURE || failure === STORE_LOCKED_FAILURE)
        ) {
          const { requestId } = event;
          const { intentId, request } = event.context;
          if (request === 'emit' && typeof intentId === 'string') held.delete(emitKey(intentId));
          for (const [key, req] of requestId === undefined ? [] : held) {
            if (!isRevocation(req) || req.requestId !== requestId) continue;
            held.delete(key);
            held.set(failedKey(req), req);
            break;
          }
        }
        if (event.kind === 'ready') {
          // A later leader answers the boot again; the tab booted once.
          if (!bootPending) return;
          bootAnswered();
        } else if (event.kind === 'closed' && bootPending) {
          return; // the closing of the store a takeover boot had wiped: the tab has no store yet
        } else if (event.kind === 'error' && bootPending) {
          bootAnswered();
        }
        // `wiped` says how a wipe went and closes this tab; `closed` alone would confirm it first.
        if (event.kind === 'closed' && wipe !== undefined) return;
        emitToTab(event);
        if (failure === STORE_OWNER_FAILURE || failure === STORE_WORKSPACE_FAILURE) deps.onEnd?.();
      }
    },
    failInFlightSyncs,
    releaseLiveness,
    replaySubscriptions: replay,
    activeSubscriptions: subscriptionRequests,
    bootRequest: () => boot,
    credentials: () => credentials,
    heldRequests: () => [...held.values()],
    pendingWipe: () => wipe,
    dispose() {
      channel.postMessage({ type: 'gone', clientId: ownId });
      releaseLiveness();
      emitToTab({ kind: 'closed' });
    },
  };
}
