// The leader runtime: owns the single StoreCore and multiplexes it across every tab. Subscriptions
// (projection and sync-state ones) and request ids are namespaced by clientId so one core serves all
// tabs; an event routes by the subscription it is for, or else by the request it answers. Two requests
// can be in flight, so one that names neither may be of either: it goes to the client whose request
// started last. The main-thread client and the store core need no multi-tab awareness: subscriptionId
// and requestId are opaque strings to them.
//
// Client liveness: a tab that dies never posts `gone`. Every LIVENESS_PROBE_MS (30 s) while any
// client that advertised a liveness lock in its `hello` is attached, the leader runs `locks.query()`
// and drops each such client whose lock is no longer held: its subscriptions (projection and
// sync-state ones) are unsubscribed in the core and it leaves `clients`, so a later teardown `evict`
// is honoured. A dead client is therefore
// dropped at most 30 s (one probe, plus the query's own latency) after the browser frees its lock. A
// live tab, frozen or backgrounded included, keeps its lock and is never dropped however long it
// stays silent; a client that advertised no lock (an older build) is never probed. The rule and the
// lock are described in `protocol.ts`.
//
// One user and one workspace per store: the leader's own tab's `boot` names both, and the core refuses it
// when the store belongs to someone else (an `error` with `context.failure` `'store-owner'`) or holds
// another workspace of that user (`'store-workspace'`). A follower forwards its own `boot`, and the leader answers it once its own boot has gone through:
// `ready` when both match, the owner error when the users do not, whatever the workspace, and the
// workspace error when only the workspaces do not. The leader serves a tab only once
// it has accepted that boot. What the tab sent before the answer is kept, in order: it runs when the
// tab is accepted, even if the tab has closed meanwhile, and is dropped when the tab is refused. A
// refused tab leaves the client set and none of its requests reach the core. A follower always sends
// its boot first, so a request of a tab without one is dropped with a warning. A leader whose own
// boot is refused stops serving and closes its core. Then (`onEnd`) the election lock passes to the
// next tab, and the followers' boots are answered by that leader instead. A follower boot of another
// user with `takeOver` is answered with a wipe instead of a refusal: the leader wipes the store, every
// other tab closes, and the lock passes on, so the taking-over tab boots the emptied store when it leads.
// A tab of another workspace is refused with `takeOver` too: the store holds its own user's writes.
//
// A rejected request: the core's `handle` may reject. The leader hands every request to the core
// through its two lanes (`lanes.ts`), and a rejection never stops one: the tab that sent the request
// gets an `error` of fixed text naming the request's kind (`rejectionEvent`) or, for a boot that failed with one of this
// package's own boot errors, that error's `failure`; a sync with a `requestId` gets a failed
// ack, a follower's emit is not acknowledged as `emitted`, its revocation not as `handled`, so that it
// asks the next leader again, and the next request runs. A `dispose` always reaches the core, and so
// does a `wipe` the leader may run (below); a rejected `wipe` is followed by a `dispose`, so the engine
// is closed either way.
//
// A wipe runs only in a store that is known to be its user's: the core opened it for that user, or the
// registry names that user as its owner, which it does without the store being opened. A follower's
// waits until the leader has accepted the tab. The leader's own may be queued behind its boot, when a promoted tab held it: if
// the store turns out to be another user's or of another workspace, it is not run and the tab's `closed`
// answers it, since there is no store of its user and workspace here. If the leader's boot failed without telling whose store it is, and the
// registry does not say either, no wipe is run and the leader stops serving: its own wipe fails, and a
// follower holds its for the next leader. A store the core could not open is removed with its
// directory, without asking the core to delete anything first.
//
// `wipeUser` marks the stores of its user in the registry and then posts `wiping` (`marked-store.ts`).
// The leader reads the mark and runs a wipe that no tab asked for, so its own tab closes like the others.
// The mark says whose store it is, so nothing else is asked: not whether the core could open it, nor
// whether the leader's tab is that user's, which may be taking the store over just then. A leader that
// goes on to register its user finds the mark as well, since `write` does not take it back.
//
// A wipe also removes the data directory (`removeDataDir`), once the core has closed its engine and
// while this tab still holds the election lock, so no other tab can have opened the directory
// again. The core's `closed` is held back until then, and a removal that fails is reported as a
// failed wipe. Around both, the store's entry in the registry (`store-registry.ts`) is marked as
// `wiping` before anything is deleted and removed once nothing is left, so a boot finishes a wipe that
// was cut short. If the mark cannot be written, nothing is deleted. The leader then posts `wiped` and gives up the election lock only once every other tab
// has closed, which it sees by the tab's liveness lock coming free. A browser may grant a lock before
// it delivers a message posted earlier, so a tab can get the lock without having heard of the wipe: it
// finds that out from the registry (`runtime.ts`), which a store in memory does not have. It waits at
// most TABS_CLOSE_TIMEOUT_MS, for a tab that hangs.
//
// Which requests it takes: a request names the leader it was sent to, and one sent to an earlier
// leader is dropped, because its follower sends it again on this leader's announcement. A closing
// leader takes nothing more, so its core gets no request after `dispose`; the followers hold what
// it dropped for the next leader (`follower.ts` says which kinds). A tab that said `gone` is not
// attached again by a request that arrives late.
//
// A window request is latest-wins: a `setWindow` for a subscription whose previous `setWindow` is
// still queued and not started replaces that one, in its place in the queue, so a fast scroll does
// not leave a backlog of windowed queries nobody will see. Every other request keeps its place in its
// lane, in the order it arrived; a `subscribe` or `unsubscribe` of the subscription ends the
// replacement, so a window never moves across them. An `unsubscribe` that finds its `subscribe` still
// queued takes it out, with its window, and the core sees none of them.
import type { BootTiming } from '../boot.js';
import { removeDataDir } from '../data-dir.js';
import { answering, requestFailedEvent } from '../answer.js';
import type { StoreEvent, StoreRequest } from '../protocol.js';
import type { StoreCore } from '../protocol.js';
import { ClientSchemaError } from '../client-schema-error.js';
import { idKey } from '../id-key.js';
import { SCHEMA_DOWNGRADE_FAILURE, SchemaDowngradeError } from '../schema-downgrade.js';
import { registryErrorEvent, StoreRegistryError } from '../store-registry-error.js';
import { createLanes, laneOf, type Step } from './lanes.js';
import type { StoreEntry, StoreRegistry } from '../store-registry.js';
import {
  OWNER_ERROR_EVENT,
  STORE_OWNER_FAILURE,
  STORE_WORKSPACE_FAILURE,
  StoreOwnerError,
  StoreWorkspaceError,
  WIPE_FAILURE,
  WIPED_ERROR_EVENT,
  wipeFailedEvent,
  WORKSPACE_ERROR_EVENT,
} from '../store-owner.js';
import { WasmBlockedError, WasmDownloadError } from '../wasm-blocked.js';
import { clientLockName } from './names.js';
import type { ChannelLike, ChannelMessage, LockManagerLike } from './protocol.js';
import { isRevocation, prefixSub, splitSub } from './protocol.js';

/** How often the leader probes advertised client locks; also the drop bound for a dead tab. */
export const LIVENESS_PROBE_MS = 30_000;

/** How long a leader that wiped the store goes on holding the election lock for tabs still open. */
export const TABS_CLOSE_TIMEOUT_MS = 5000;

// A follower's boot is answered without booting anything: the leader's engine is already warm.
const FOLLOWER_TIMING: BootTiming = { phases: {}, totalMs: 0 };
const BOOT_THREW_EVENT: StoreEvent = {
  kind: 'error',
  message: '[store] the store core failed to boot',
};

// What a rejected boot is reported as: one of this package's own boot errors by its `failure`. Each
// is recognised by class, not by a `failure` property an application's error could carry too, and
// the event is built from a new instance, so nothing of `thrown` is sent. The exception is the
// message of a `ClientSchemaError`, which names tables of the application's schema and no user
// data.
export function bootRejectionEvent(thrown: unknown): StoreEvent {
  let own:
    | StoreOwnerError
    | StoreWorkspaceError
    | SchemaDowngradeError
    | WasmBlockedError
    | WasmDownloadError
    | ClientSchemaError;
  if (thrown instanceof StoreOwnerError) own = new StoreOwnerError();
  else if (thrown instanceof StoreWorkspaceError) own = new StoreWorkspaceError();
  else if (thrown instanceof SchemaDowngradeError) own = new SchemaDowngradeError();
  else if (thrown instanceof WasmBlockedError) own = new WasmBlockedError();
  else if (thrown instanceof WasmDownloadError) own = new WasmDownloadError();
  else if (thrown instanceof ClientSchemaError) own = thrown;
  else return BOOT_THREW_EVENT;
  return { kind: 'error', message: own.message, context: { failure: own.failure } };
}

// The `error` the tab that sent `req` receives when the core rejects it with `thrown`. A subscription
// is named by the tab's own id, not the one the leader prefixed, so the tab can settle the call that
// waits on it.
function rejectionEvent(req: StoreRequest, thrown: unknown): StoreEvent {
  if (req.kind === 'boot') return { ...bootRejectionEvent(thrown), ...answering(req) };
  if (req.kind === 'wipe') {
    return {
      ...wipeFailedEvent('[store] the store core failed to wipe the store'),
      ...answering(req),
    };
  }
  if (!('subscriptionId' in req)) return requestFailedEvent(req, thrown);
  const subscriptionId = splitSub(req.subscriptionId)?.localId ?? req.subscriptionId;
  return requestFailedEvent({ ...req, subscriptionId }, thrown);
}
/** The client a wipe that no tab asked for runs for. */
const NOBODY = '';
const SYNC_REJECTED = 'the store core failed to apply this batch';
const NOT_OPENED =
  '[store] the store was not wiped: it could not be opened, so it may belong to another user or workspace';

const NOT_MARKED =
  '[store] the store was not wiped: the registry of local stores could not be written';
const NOT_UNREGISTERED =
  '[store] the store was removed, but not its entry in the registry of local stores';

type BootRequest = Extract<StoreRequest, { kind: 'boot' }>;
type StoreError = Extract<StoreEvent, { kind: 'error' }>;
type AccessEvent = Extract<StoreEvent, { kind: 'access' }>;

/** A follower whose boot waits for the leader's own, with what it sent since. */
interface WaitingTab {
  readonly boot: BootRequest;
  /** It closed while waiting; what it handed over still runs if the store is its own. */
  gone: boolean;
  readonly kept: Extract<ChannelMessage, { type: 'req' }>[];
}

/** The registry's side of the store a leader serves. */
export interface RegisteredStore {
  /** The entry as it reads once the store is that of the leader's own tab, by user and workspace. */
  readonly entry: StoreEntry;
  /** Whether the registry already names both. */
  readonly isOwned: boolean;
  readonly registry: StoreRegistry;
}

export interface LeaderDeps {
  channel: ChannelLike | undefined;
  clientId: string; // parse-once-exempt: transport id (uuid for cross-tab routing), not a domain entity
  createCore: (emit: (event: StoreEvent) => void) => StoreCore;
  emitToTab: (event: StoreEvent) => void;
  epoch?: number;
  /** Probes followers' liveness locks; without it no client is ever probed. */
  locks?: LockManagerLike | undefined;
  /**
   * Called once the leader has stopped serving and its core has closed: its own boot was refused
   * because the store belongs to another user, holds another workspace or was written by a newer schema
   * version, or a `wipe`
   * was handled (whether the core handled or rejected it), with `wipeFailure` when it failed. The
   * runtime gives up the election lock.
   */
  onEnd?: (wipeFailure?: string) => void;
  /**
   * Called as soon as its own boot is refused, from when on every request is dropped. `afterEnd`
   * resolves after `onEnd`, which waits for the core to close.
   */
  onRefused?: (afterEnd: Promise<void>) => void;
  /** What the liveness locks of this store's tabs are named after. Default: the boot's `dataDir`. */
  scope?: string | undefined;
  /** Absent for a store without an entry in the registry. */
  store?: RegisteredStore | undefined;
}

export interface Leader {
  /** Take no further request, run the ones already taken, then dispose of the core. */
  dispose(): Promise<void>;
  handleTabRequest(req: StoreRequest): void;
  onChannelMessage(msg: ChannelMessage): void;
}

export function createLeader(deps: LeaderDeps): Leader {
  const { clientId: ownId, channel, emitToTab, createCore, locks, store } = deps;
  // Random, because two tabs can lead within one millisecond.
  const epoch = deps.epoch ?? Math.random();
  const clients = new Set<string>([ownId]);
  // clientId to its local subscription ids, each with the request kind that ends it
  const subsByClient = new Map<string, Map<string, 'unsubscribe' | 'unsubscribeSyncState'>>();
  const livenessLocks = new Map<string, string>(); // clientId to the lock its hello advertised
  let probeTimer: ReturnType<typeof setInterval> | undefined;

  // The user and the workspace of this tab's own boot, and how the core's boot for it went. Followers wait in
  // `waitingTabs`, by clientId, until it has gone through.
  let ownUser: string | undefined; // parse-once-exempt: the application's opaque user id
  let ownWorkspace: string | undefined; // its `idKey`
  let dataDir: string | undefined; // the directory the core opened for that boot
  let ownBoot: 'none' | 'pending' | 'ready' | 'failed' = 'none';
  let bootFailure: StoreError | undefined;
  // The core opened the store, or refused only its schema version, which it checks after the owner and
  // the workspace: the store is this tab's.
  let isOwnStore = false;
  let isRegistered = store?.isOwned ?? false; // the registry names this tab's user and workspace
  let isMarked = false; // the registry marks the store as `wiping`, and not for a wipe of this leader
  let registering: Promise<void> | undefined;
  const waitingTabs = new Map<string, WaitingTab>();
  // Followers whose boot named the store's user and workspace: only their requests are served.
  const accepted = new Set<string>();
  // Tabs that said `gone` or that were refused: nothing they send from then on is taken.
  const detached = new Set<string>();
  // `closing`: a wipe was routed, the own boot was refused or the leader is being disposed of, so
  // no later request is taken.
  // `wipeQueued`: `closing` because of a wipe, so nothing may be queued behind it.
  // `ended`: the store is closed, so a request still queued is not handed to the core.
  // `wiping`: a wipe is being handled; the core's `closed` waits for the data directory's removal.
  // `wiped`: handling a wipe closed the core, so it is not disposed of again.
  let closing = false;
  let wipeQueued = false;
  let ended = false;
  let wiping = false;
  let wiped = false;
  let wipeFailure: string | undefined;
  // This tab asked for a wipe while another tab's was running, whose outcome answers it.
  let ownWipeWaiting = false;
  let access: AccessEvent | undefined; // the last one, for a tab that is accepted later

  let activeClientId = ownId; // whose request the core was given last
  const sendToClient = (target: string, event: StoreEvent): void => {
    if (target === ownId) emitToTab(event);
    else channel?.postMessage({ type: 'event', clientId: target, event });
  };

  // By what the event names, not by who asked last: a `syncState` follows a coordinator change, and a
  // core may answer after a later request has started. An id without a prefix is this tab's own.
  // `asker` is for an event that names nothing.
  const route = (event: StoreEvent, asker: string): void => {
    let target = event.requestId === undefined ? asker : ownId;
    let local = event;
    const asked = event.requestId === undefined ? null : splitSub(event.requestId);
    if (asked) {
      target = asked.clientId;
      local = { ...event, requestId: asked.localId };
    }
    if ('subscriptionId' in local) {
      const subscribed = splitSub(local.subscriptionId);
      target = subscribed?.clientId ?? ownId;
      if (subscribed) local = { ...local, subscriptionId: subscribed.localId };
    }
    sendToClient(target, local);
  };

  const deliver = (event: StoreEvent, asker = activeClientId): void => {
    if (event.kind === 'access') {
      // It answers nobody: the store is locked, or not, for every tab.
      access = event;
      for (const id of clients) if (id === ownId || accepted.has(id)) sendToClient(id, event);
      return;
    }
    if (event.kind === 'ready' && ownBoot === 'pending' && store && !isRegistered) {
      // No tab uses the store before the registry says whose it is.
      registering = store.registry.write(store.entry).then(
        (isStored) => {
          isRegistered = isStored;
          if (isStored) deliver(event);
          else wipeMarked();
        },
        (error: unknown) => {
          console.error('[multitab] the store was not registered:', error);
          deliver(registryErrorEvent());
        }
      );
      return;
    }
    if (wiping) {
      if (event.kind === 'closed') return;
      if (event.kind === 'error' && event.context?.['failure'] === WIPE_FAILURE) {
        wipeFailure = event.message;
      }
    }
    route(event, asker);
    if (ownBoot === 'pending' && activeClientId === ownId) {
      if (event.kind === 'ready') settleOwnBoot('ready', undefined);
      else if (event.kind === 'error') settleOwnBoot('failed', event);
    }
  };
  const core = createCore((event) => deliver(event));

  const lanes = createLanes();
  // Hands `req` from tab `from` to the core and resolves whether the core handled it. A rejection
  // is reported to that tab, as an event the core could have emitted: so a rejected own boot
  // answers the waiting followers too, as a boot `error` does.
  const run = async (
    from: string,
    req: StoreRequest,
    betweenChunks?: () => Promise<void>
  ): Promise<boolean> => {
    activeClientId = from;
    try {
      await core.handle(req, betweenChunks);
      if (registering) await registering;
      return true;
    } catch (error) {
      // The thrown error stays in this worker's console; the tab gets fixed text.
      console.error('[multitab] the store core rejected a %s request:', req.kind, error);
      deliver(rejectionEvent(req, error), from);
      if (req.kind === 'sync' && req.requestId !== undefined) {
        deliver({ kind: 'synced', requestId: req.requestId, error: SYNC_REJECTED });
      }
      return false;
    }
  };
  /** A request in its lane, which a later one may still replace. */
  interface Queued extends Step {
    req: StoreRequest;
  }
  // Each subscription's queued `setWindow` that has not started, by prefixed subscription id. A
  // later `setWindow` for it overwrites `req` instead of queueing a step of its own.
  const queuedWindows = new Map<string, Queued>();
  /** Each `subscribe` that has not started, by prefixed subscription id. */
  const queuedSubscribes = new Map<string, Queued>();

  /** Takes a `subscribe` that has not started, and its window, out of the lane. */
  const dropSubscribe = (
    subscriptionId: string // parse-once-exempt: transport id
  ): boolean => {
    const subscribe = queuedSubscribes.get(subscriptionId);
    if (subscribe === undefined) return false;
    queuedSubscribes.delete(subscriptionId);
    lanes.drop(subscribe);
    const window = queuedWindows.get(subscriptionId);
    if (window !== undefined) lanes.drop(window);
    queuedWindows.delete(subscriptionId);
    return true;
  };

  const enqueue = (
    from: string,
    req: StoreRequest,
    reqId?: string // parse-once-exempt: worker-protocol request id, compared for equality only
  ): void => {
    if (req.kind === 'setWindow') {
      const waiting = queuedWindows.get(req.subscriptionId);
      if (waiting !== undefined) {
        waiting.req = req;
        return;
      }
    } else if (req.kind === 'unsubscribe' && dropSubscribe(req.subscriptionId)) {
      if (req.requestId !== undefined) {
        route({ kind: 'answered', requestId: req.requestId }, from);
      }
      return;
    } else if ('subscriptionId' in req) {
      queuedWindows.delete(req.subscriptionId);
    }
    const start = async (betweenChunks: () => Promise<void>): Promise<void> => {
      const { req: started } = queued;
      for (const waiting of [queuedSubscribes, queuedWindows]) {
        if ('subscriptionId' in started && waiting.get(started.subscriptionId) === queued) {
          waiting.delete(started.subscriptionId);
        }
      }
      if (ended) return;
      const handled = await run(from, started, betweenChunks);
      // A follower holds its emit until a core has handled it, to replay it to the next leader if
      // this one goes away first; this tells it to let go. An emit the core rejected is not acked:
      // the follower drops it on the rejection event instead.
      if (started.kind === 'emit') {
        if (handled && from !== ownId)
          channel?.postMessage({ type: 'emitted', clientId: from, intentId: started.spec.id });
      } else if (reqId !== undefined && (handled || !isRevocation(started))) {
        channel?.postMessage({ type: 'handled', clientId: from, reqId });
      }
    };
    const queued: Queued = {
      followsWrites: req.kind === 'flush',
      lane: laneOf(req.kind),
      req,
      run: start,
    };
    if (req.kind === 'setWindow') queuedWindows.set(req.subscriptionId, queued);
    else if (req.kind === 'subscribe') queuedSubscribes.set(req.subscriptionId, queued);
    lanes.add(queued);
  };
  // Disposes of the core, once, behind every request already taken. That includes what waiting tabs
  // sent, which joins the lanes while the leader's own boot runs.
  const drainAndDispose = async (): Promise<void> => {
    await lanes.idle();
    ended = true;
    if (!wiped) await run(ownId, { kind: 'dispose' });
  };
  let coreClosed: Promise<void> | undefined;
  const closeCore = (): Promise<void> => (coreClosed ??= drainAndDispose());

  const dropClient = (from: string): void => {
    clients.delete(from);
    const waitingTab = waitingTabs.get(from);
    if (waitingTab) waitingTab.gone = true;
    livenessLocks.delete(from);
    if (livenessLocks.size === 0 && probeTimer !== undefined) {
      clearInterval(probeTimer);
      probeTimer = undefined;
    }
    const subs = subsByClient.get(from);
    if (subs && !closing) {
      for (const [localId, kind] of subs)
        enqueue(from, { kind, subscriptionId: prefixSub(from, localId) });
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

  const stopServing = (): void => {
    closing = true;
    ended = true;
    clearInterval(probeTimer);
    probeTimer = undefined;
  };
  const end = (): void => {
    stopServing();
    deps.onEnd?.(wipeFailure);
  };

  const refuse = (from: string, answer: StoreEvent): void => {
    detached.add(from);
    dropClient(from);
    sendToClient(from, answer);
  };

  // Answer a follower's boot: `ready` when the store is its own, the owner error when its user is another
  // (or, for a takeover boot, a wipe of the store, after which the next leader boots it for that tab),
  // the workspace error when only its workspace is, the leader's own boot failure when that failed:
  // whose store it is stays unknown then, so only the tabs that ask for the leader's are served. Before the leader's own boot has gone through, the
  // follower waits. What an accepted tab sent meanwhile runs now.
  const judge = (from: string, tab: WaitingTab): void => {
    if (ownBoot === 'none' || ownBoot === 'pending') {
      waitingTabs.set(from, tab);
      return;
    }
    const { boot, gone, kept } = tab;
    const isSameUser = boot.userId === ownUser;
    if (isSameUser && idKey(boot.workspaceId) === ownWorkspace) {
      accepted.add(from);
      if (access !== undefined) sendToClient(from, access);
      const answer = bootFailure ?? { kind: 'ready', timing: FOLLOWER_TIMING, warm: true };
      sendToClient(from, { ...answer, ...answering(boot) });
      for (const { req, reqId } of kept) {
        if (wipeQueued) return;
        serve(from, req, reqId);
      }
      if (gone) dropClient(from); // ends the subscriptions among them
    } else if (gone) {
      return; // its takeover would delete the store for nobody
    } else if (!isSameUser && boot.takeOver && bootFailure === undefined) {
      if (!closing) wipe(from, { kind: 'wipe' }, true); // else the next leader runs it
    } else {
      // Another user is told of the owner alone, and nothing of the workspace.
      const refusal = isSameUser ? WORKSPACE_ERROR_EVENT : OWNER_ERROR_EVENT;
      refuse(from, { ...(bootFailure ?? refusal), ...answering(boot) });
    }
  };

  function settleOwnBoot(outcome: 'ready' | 'failed', failure: StoreError | undefined): void {
    const refusal = failure?.context?.['failure'];
    if (
      refusal === STORE_OWNER_FAILURE ||
      refusal === STORE_WORKSPACE_FAILURE ||
      refusal === SCHEMA_DOWNGRADE_FAILURE
    ) {
      // The store is not this tab's, or a newer bundle wrote it: stop serving, so a tab of its user and
      // workspace, or on that bundle, can lead it. The waiting followers send their boot again to
      // the next leader.
      ownBoot = 'failed';
      isOwnStore = refusal === SCHEMA_DOWNGRADE_FAILURE;
      if (isOwnStore && wipeQueued) return; // the wipe still runs, and then stops the leader
      stopServing();
      // Not before the core has closed: the next tab to lead opens the same directory.
      const afterEnd = closeCore().then(end);
      deps.onRefused?.(afterEnd);
      return;
    }
    ownBoot = outcome;
    isOwnStore = outcome === 'ready';
    if (failure !== undefined) {
      const { requestId: _own, ...told } = failure;
      bootFailure = told;
    }
    const answered = [...waitingTabs];
    waitingTabs.clear();
    for (const [id, tab] of answered) judge(id, tab);
  }

  /** Resolves once no tab but `staying` holds a liveness lock of this store, or after
   *  {@link TABS_CLOSE_TIMEOUT_MS}. */
  async function otherTabsClosed(staying: string | undefined): Promise<void> {
    const scope = deps.scope ?? dataDir;
    if (!locks || scope === undefined) return;
    const prefix = clientLockName(scope, '');
    const stayingLock = staying === undefined ? undefined : clientLockName(scope, staying);
    const { held = [] } = await locks.query();
    const freed = held.flatMap(({ name }) =>
      name?.startsWith(prefix) && name !== stayingLock
        ? [locks.request(name, { mode: 'exclusive' }, () => Promise.resolve())]
        : []
    );
    if (freed.length === 0) return;
    const { promise: gaveUp, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, TABS_CLOSE_TIMEOUT_MS);
    await Promise.race([Promise.all(freed), gaveUp]);
    clearTimeout(timer);
  }

  // A wipe is never skipped, whoever is attached: it runs after every request queued before it,
  // then the data directory and the registry's entry are removed, every other tab is told the store is
  // gone and the leader stops serving. A wipe the core rejected may have left the engine open, so the core then disposes
  // of it; the directory is removed all the same, since the tab asked for the data to go. A store
  // that may be another user's, or of another workspace, is closed and left as it is, for the next leader to judge.
  function wipe(from: string, req: StoreRequest, takeover = false): void {
    closing = true;
    wipeQueued = true;
    const start = async (): Promise<void> => {
      if (ended) return; // the store is not this tab's: the core's `closed` answers the tab
      wiping = true;
      let refusal = isOwnStore || isRegistered || isMarked ? undefined : NOT_OPENED;
      if (refusal === undefined && store && !isMarked) {
        try {
          await store.registry.write({ ...store.entry, state: 'wiping' });
        } catch (error) {
          console.error('[multitab] a wipe was not marked in the registry:', error);
          refusal = NOT_MARKED;
        }
      }
      if (refusal !== undefined) {
        wipeFailure = refusal;
        await run(ownId, { kind: 'dispose' });
        wiped = true;
        if (from === ownId || ownWipeWaiting) emitToTab(wipeFailedEvent(refusal));
        else if (refusal === NOT_MARKED) emitToTab(registryErrorEvent());
        emitToTab({ kind: 'closed' });
        end();
        return;
      }
      // Namespaced as in `serve`, so that a failure finds its way back to the tab that asked.
      const asked =
        req.requestId === undefined ? req : { ...req, requestId: prefixSub(from, req.requestId) };
      if (!isOwnStore || !(await run(from, asked))) await run(from, { kind: 'dispose' });
      if (dataDir !== undefined) {
        try {
          await removeDataDir(dataDir);
          await store?.registry.remove(dataDir);
        } catch (error) {
          console.error('[multitab] a wipe did not remove the whole store:', error);
          deliver(
            wipeFailedEvent(
              error instanceof StoreRegistryError ? NOT_UNREGISTERED : (error as Error).message
            )
          );
        }
      }
      wiped = true;
      if (from !== ownId) sendToClient(from, { kind: 'closed', ...answering(req) });
      channel?.postMessage({
        type: 'wiped',
        clientId: from,
        removesDataDir: true,
        ...(store === undefined ? {} : { storeId: store.entry.storeId }),
        ...(wipeFailure === undefined ? {} : { failure: wipeFailure }),
      });
      // The tab that took the store over stays open, to boot it next.
      await otherTabsClosed(takeover && wipeFailure === undefined ? from : undefined);
      if (from !== ownId) {
        if (ownWipeWaiting && wipeFailure !== undefined) emitToTab(wipeFailedEvent(wipeFailure));
        emitToTab(WIPED_ERROR_EVENT);
      }
      emitToTab({ kind: 'closed' });
      end();
    };
    lanes.add({ lane: 'both', run: start });
  }

  function wipeMarked(): void {
    isMarked = true;
    if (!closing) wipe(NOBODY, { kind: 'wipe' });
  }

  /** Answers a `wiping` for `storeId`, which anybody can post: the registry says whether it is true. */
  async function checkMark(
    storeId: string // parse-once-exempt: random token compared for equality only
  ): Promise<void> {
    if (store?.entry.storeId !== storeId) return;
    try {
      const found = await store.registry.read(store.entry.dataDir);
      if (found?.storeId === storeId && found.state === 'wiping') wipeMarked();
    } catch (error) {
      console.error('[multitab] a store to be wiped was not looked up:', error);
    }
  }

  /** Hands a request of this tab, or of a follower whose boot was accepted, to the core. */
  function serve(
    from: string,
    req: StoreRequest,
    reqId?: string // parse-once-exempt: worker-protocol request id, compared for equality only
  ): void {
    // The runtime answers its own tab's `dispose`, and a follower its own: one on the channel must
    // not close the core under the other tabs.
    if (req.kind === 'dispose') return;
    if (req.kind === 'setAuth') {
      if (from !== ownId) return; // followers' auth dropped
      // Credentials for another user than the store's never reach the core's submit port.
      if (req.userId !== ownUser) {
        emitToTab({ ...OWNER_ERROR_EVENT, ...answering(req) });
        return;
      }
    }
    if (req.kind === 'wipe') {
      if (req.userId !== undefined && req.userId !== ownUser) {
        // The user who signs out has no store here: another tab has given it to someone else.
        const answer = { ...OWNER_ERROR_EVENT, ...answering(req) };
        if (from === ownId) emitToTab(answer);
        else refuse(from, answer);
        return;
      }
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
      if (othersConnected) {
        if (req.requestId !== undefined) {
          sendToClient(from, { kind: 'answered', requestId: req.requestId });
        }
        return;
      }
    }
    if (req.kind === 'subscribe' || req.kind === 'subscribeSyncState') {
      let s = subsByClient.get(from);
      if (!s) subsByClient.set(from, (s = new Map()));
      s.set(req.subscriptionId, req.kind === 'subscribe' ? 'unsubscribe' : 'unsubscribeSyncState');
    } else if (req.kind === 'unsubscribe' || req.kind === 'unsubscribeSyncState') {
      subsByClient.get(from)?.delete(req.subscriptionId);
    }
    // Namespace the subscription id by client so two tabs' `sub-1`s never collide, and the request id
    // the same way so the answer finds its way back.
    let prefixed: StoreRequest = req;
    if ('subscriptionId' in prefixed) {
      prefixed = { ...prefixed, subscriptionId: prefixSub(from, prefixed.subscriptionId) };
    }
    if (prefixed.requestId !== undefined) {
      prefixed = { ...prefixed, requestId: prefixSub(from, prefixed.requestId) };
    }
    enqueue(from, prefixed, reqId);
  }

  announce();

  return {
    handleTabRequest(req) {
      if (req.kind === 'boot') {
        if (closing) return;
        ownUser = req.userId;
        ownWorkspace = idKey(req.workspaceId);
        dataDir = req.dataDir;
        ownBoot = 'pending';
        enqueue(ownId, req); // the leader's own tab boot drives the real engine boot, then `ready`
        announce();
        return;
      }
      if (!closing) serve(ownId, req);
      else if (req.kind === 'wipe') ownWipeWaiting = true;
    },
    onChannelMessage(msg) {
      if (closing || msg.type === 'leader-announce') return;
      if (msg.type === 'wiping') {
        void checkMark(msg.storeId);
        return;
      }
      if (detached.has(msg.clientId)) return;
      if (msg.type === 'hello') {
        clients.add(msg.clientId);
        watch(msg.clientId, msg.livenessLock);
        announce(); // let a late joiner send its boot
      } else if (msg.type === 'gone') {
        detached.add(msg.clientId);
        dropClient(msg.clientId);
      } else if (msg.type === 'req') {
        if (msg.to !== undefined && msg.to !== epoch) {
          announce(); // its follower sends it again, to this leader
          return;
        }
        const { clientId: from, req, reqId } = msg;
        const waitingTab = waitingTabs.get(from);
        if (req.kind === 'boot') {
          clients.add(from);
          judge(from, { boot: req, gone: false, kept: [] });
        } else if (waitingTab) {
          waitingTab.kept.push(msg);
        } else if (accepted.has(from)) {
          clients.add(from);
          serve(from, req, reqId);
        } else {
          console.warn('[multitab] dropped a request of a tab that sent no boot:', req.kind);
        }
      }
    },
    dispose() {
      closing = true;
      clearInterval(probeTimer);
      probeTimer = undefined;
      return closeCore();
    },
  };
}
