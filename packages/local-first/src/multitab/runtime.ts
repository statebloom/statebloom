// Orchestrates one tab's worker: runs leader election, acts as a follower while waiting, and
// promotes (leader/follower switch) when it acquires the lock. The cross-tab channel name needs the
// dataDir, which `boot` or the registry gives; so when given an `openChannel` factory the runtime starts
// lazily on the first boot. Unit tests inject a ready `channel` + `dataDir` (eager path).
//
// The registry (`store-registry.ts`) gives a store in browser storage a random id, and its directory a
// name when the boot request has none. A tab reads the entry when it is asked to boot, and again when
// it gets the election lock, before it creates a core: a missing entry or another id means that the
// store was wiped while this tab was not looking. It then ends as if it had heard of the wipe, and
// opens nothing. A tab whose `takeOver` boot is still unanswered goes on with a new entry, since its
// user chose to replace whatever is there. An entry marked `wiping` belongs to a wipe that is running
// or was cut short: a boot has it finished (`marked-store.ts`) before it asks for a store of its own,
// and a tab that finds the mark once it has the lock finishes it too. When the registry cannot
// be read or written, the tab opens nothing and reports a `StoreRegistryError`: without it, the tab
// cannot tell whether its store was wiped.
//
// A tab closes on its own `dispose` request (`StoreHandle.destroy()`) or on `dispose()`, which do
// the same: a leader takes no further request, runs the ones it took and disposes of its core, whose
// `closed` reaches the tab; a follower tells the leader it is gone and answers `closed` itself. The
// election lock is then released, so a waiting tab leads. A request made after that is answered as
// in an ended tab, but not before the core has closed: the tab terminates the worker on `closed`.
//
// A tab ends when its user or workspace is refused (as a follower, or as a leader whose own boot the core
// refused, once that core has closed), when `createCore` throws or when the store is wiped: it gives
// up the election lock, so it never leads this dataDir again, closes its channel, and from then on
// answers only what a handle waits on: `ping` with `pong`, `dispose`, `wipe`, `inspect`, `subscribe`,
// `subscribeSyncState`, `emit`, `evict`, `evict-project` and `confirmAccess` with `closed` (the store is gone for this tab), and a `sync` with a failed ack. A
// `wipe` gets the failure of the wipe that ended the tab first, if it failed: the data may still be
// there.
import { isBrowserStorage } from '../data-dir.js';
import { idKey } from '../id-key.js';
import type {
  StoreCore,
  StoreEvent,
  StoreRequest,
  TabBootRequest,
  TabRequest,
} from '../protocol.js';
import { registryErrorEvent, StoreRegistryError } from '../store-registry-error.js';
import { storeRegistry, type StoreEntry, type StoreRegistry } from '../store-registry.js';
import { claimMarkedStore, removeMarkedStore } from './marked-store.js';
import { channelName, clientLockName, lockScope } from './names.js';
import type { ChannelLike, ChannelMessage, LockManagerLike } from './protocol.js';
import { channelMessageSchema } from './protocol.js';
import { electLeader, type Election } from './election.js';
import { bootRejectionEvent, createLeader, type Leader, type RegisteredStore } from './leader.js';
import { createFollower, type Follower } from './follower.js';
import { WIPED_ERROR_EVENT, wipeFailedEvent } from '../store-owner.js';

type StoreBoot = Extract<StoreRequest, { kind: 'boot' }>;

/** The registry's entry of the store a tab booted, and the `ownerKey` of that tab's user. */
interface BootedStore {
  readonly entry: StoreEntry;
  readonly ownerKey: string;
}

const STORE_CLOSED = 'the local store is closed in this tab';
const NO_CORE = '[store] the store was not wiped: its store core could not be created';

/** What {@link createMultiTabRuntime} needs from the worker it runs in. */
export interface MultiTabRuntimeOptions {
  /** For tests: a channel that is already open, used at once instead of `openChannel` at the boot. */
  channel?: ChannelLike;
  /** For tests: this tab's id on the channel. Default: a random UUID. */
  clientId?: string; // parse-once-exempt: transport id (uuid for cross-tab routing), not a domain entity
  /**
   * Creates the application's store core, which posts its events through `emit`. Called when this
   * tab becomes the leader, and not at all in a tab that never leads.
   */
  createCore: (emit: (event: StoreEvent) => void) => StoreCore;
  /** For tests, with `channel`: the data directory. Otherwise it comes from the `boot` request. */
  dataDir?: string;
  /** Posts an event to this worker's tab: `(event) => self.postMessage(event)`. */
  emitToTab: (event: StoreEvent) => void;
  /**
   * `navigator.locks`: elects one leader per `dataDir`, and tells the leader when another tab died.
   * Without it every tab leads its own store core, so omit it only where a single tab can open the
   * `dataDir`.
   */
  locks?: LockManagerLike;
  /**
   * Opens the channel the tabs of one `dataDir` talk over: `(name) => new BroadcastChannel(name)`.
   * Called once, for the first `boot`, when the `dataDir` is known. Without it a tab that does not
   * lead waits, unanswered, until it does.
   */
  openChannel?: (name: string) => ChannelLike;
  /** For tests: the registry of stores. Default: an IndexedDB database of the origin. */
  registry?: StoreRegistry;
}

/** One tab's side of a store that several tabs share; see {@link createMultiTabRuntime}. */
export interface MultiTabRuntime {
  /**
   * Close this tab's side, as the `dispose` request of `StoreHandle.destroy()` does: a leader closes
   * its store core and a waiting tab then leads. Resolves once that is done; a second call returns
   * the same promise. A worker that passes every request to `handleTabRequest` need not call it.
   */
  dispose(): Promise<void>;
  /** Handle one request the tab posted. Pass it every message the worker receives, in order. */
  handleTabRequest(req: TabRequest): void;
}

/**
 * Lets the tabs that open one `dataDir` share one store core. Each tab's store worker creates a
 * runtime and passes it every request; the tab that holds the Web Lock for the `dataDir` leads and
 * runs the core `createCore` returns, and the others relay their requests to it. When the leader
 * closes or dies, a waiting tab leads, boots a core of its own and takes over the subscriptions and
 * the requests no leader had handled. The tab learns its role through `StoreHandle.onRole`.
 */
export function createMultiTabRuntime(deps: MultiTabRuntimeOptions): MultiTabRuntime {
  const clientId = deps.clientId ?? crypto.randomUUID();
  const { emitToTab, createCore, registry = storeRegistry } = deps;

  let leader: Leader | null = null;
  let follower: Follower | null = null;
  let election: Election | null = null;
  let activeChannel: ChannelLike | undefined;
  const buffer: StoreRequest[] = [];
  let started = false;
  let disposing: Promise<void> | undefined;
  let ended = false;
  // Set while a leader whose own boot was refused closes its core; resolves once this tab has ended.
  let ending: Promise<void> | undefined;
  let wipeFailure: string | undefined;
  let dataDir = deps.dataDir ?? 'memory://';
  let scope = dataDir; // what the locks and the channel are named after
  let bootRequest: StoreBoot | undefined;
  let store: BootedStore | undefined; // none for a store without an entry, such as one in memory
  // Set while the tab holds the election lock and looks its store up again.
  let checking: Promise<void> | undefined;
  // A `wiping` that arrived meanwhile: the look at the registry may have been just before the mark.
  let toldWhileChecking: ChannelMessage | undefined;

  const end = (failure?: string): void => {
    ended = true;
    wipeFailure = failure;
    const prior = follower;
    leader = null;
    follower = null;
    prior?.dispose();
    election?.release();
    activeChannel?.close();
    for (const req of buffer.splice(0)) answerClosed(req);
  };

  /** End because the store cannot be opened: `error` is the registry's or a removal's. */
  const fail = (error: Error): void => {
    if (disposing) return;
    console.error('[multitab] the store was not opened:', error);
    if (error instanceof StoreRegistryError) {
      if (follower?.pendingWipe()) emitToTab(wipeFailedEvent(error.message));
      emitToTab(registryErrorEvent());
    } else emitToTab(wipeFailedEvent(error.message));
    end(error.message);
  };

  /** End because the store was wiped, as a follower does on the leader's message. */
  const endWiped = (failure?: string): void => {
    if (follower) {
      const outcome = failure === undefined ? {} : { failure };
      follower.onChannelMessage({ type: 'wiped', clientId: '', removesDataDir: true, ...outcome });
      return;
    }
    emitToTab(WIPED_ERROR_EVENT);
    end(failure);
  };

  /** The entry of the store `boot` asks for, once no wipe of that store is left to finish. */
  const openEntry = async (boot: TabBootRequest): Promise<BootedStore> => {
    const { locks, openChannel } = deps;
    for (;;) {
      const opened = await registry.open(boot);
      if (opened.entry.state === 'open') return opened;
      await claimMarkedStore(opened.entry, { locks, openChannel, registry }).finish();
    }
  };

  const registered = ({ entry, ownerKey }: BootedStore): RegisteredStore => {
    const workspaceId = bootRequest?.workspaceId ?? entry.workspaceId;
    return {
      entry: { ...entry, ownerKey, workspaceId },
      isOwned: entry.ownerKey === ownerKey && idKey(entry.workspaceId) === idKey(workspaceId),
      registry,
    };
  };

  const becomeLeader = (): void => {
    if (disposing) return; // the lock can be granted to a tab that already tore down; ignore it
    const prior = follower;
    const { locks } = deps;
    try {
      leader = createLeader({
        clientId,
        channel: activeChannel,
        emitToTab,
        createCore,
        locks,
        onEnd: end,
        onRefused: (afterEnd) => {
          ending = afterEnd;
        },
        scope,
        store: store && registered(store),
      });
    } catch (error) {
      // `createCore` threw. The page hears of it as of a boot that throws, and another tab may lead.
      console.error('[multitab] the store core was not created:', error);
      emitToTab(bootRejectionEvent(error));
      prior?.failInFlightSyncs();
      if (prior?.pendingWipe()) emitToTab(wipeFailedEvent(NO_CORE));
      end(NO_CORE); // which closes `prior`, still the follower
      return;
    }
    follower = null;
    emitToTab({ kind: 'role', isLeader: true });
    for (const req of buffer.splice(0)) leader.handleTabRequest(req);
    if (prior) {
      // This tab acted as a follower first (its boot was captured, not forwarded). Syncs it
      // forwarded to the old leader and has not seen acked never will be: fail them. Then drive a
      // real (warm) boot into the fresh core, give it the credentials of our own page, re-issue our
      // own active subscriptions, and hand it the requests no leader handled, so a save made during
      // the handoff is not lost. With credentials it then sends what waits: the core's boot had none,
      // and the page does not know that writes were left to it. A wipe no
      // leader reported done runs last, if the boot finds the store to be this tab's user's; the
      // follower held nothing else for replay once it was sent.
      prior.releaseLiveness(); // a leader is never probed: it holds the election lock instead
      prior.failInFlightSyncs();
      const boot = prior.bootRequest();
      if (boot) leader.handleTabRequest(boot);
      const credentials = prior.credentials();
      if (credentials) leader.handleTabRequest(credentials);
      for (const req of prior.activeSubscriptions()) leader.handleTabRequest(req);
      for (const req of prior.heldRequests()) leader.handleTabRequest(req);
      if (credentials) leader.handleTabRequest({ kind: 'flush' });
      const wipe = prior.pendingWipe();
      if (wipe) leader.handleTabRequest(wipe);
    }
  };

  const takesOver = (): boolean => (follower?.bootRequest() ?? bootRequest)?.takeOver === true;

  /** Whether the store this tab booted is still there, or a takeover may replace it. */
  const confirmStore = async (booted: BootedStore): Promise<boolean> => {
    const found = await registry.read(booted.entry.dataDir);
    if (found?.state === 'wiping') await removeMarkedStore(found, registry);
    else if (found?.storeId === booted.entry.storeId) {
      store = { ...booted, entry: found };
      return true;
    }
    if (bootRequest === undefined || !takesOver()) return false;
    store = await registry.open(bootRequest);
    return true;
  };

  // The lock is held from here on, also while the registry is read.
  const elected = (): void => {
    if (store === undefined) {
      becomeLeader();
      return;
    }
    checking = confirmStore(store)
      .then(
        (isThere) => {
          if (disposing) return;
          if (!isThere) {
            endWiped();
            return;
          }
          becomeLeader();
          if (toldWhileChecking) leader?.onChannelMessage(toldWhileChecking);
        },
        (error: Error) => {
          if (disposing) return;
          if (error instanceof StoreRegistryError || takesOver()) fail(error);
          else endWiped(error.message);
        }
      )
      .finally(() => {
        checking = undefined;
      });
  };

  const start = (channel: ChannelLike | undefined): void => {
    started = true;
    activeChannel = channel;
    election = electLeader(scope, deps.locks, elected);
    if (ended) return; // elected at once, without Web Locks, and no core could be created
    if (!leader && channel) {
      // Election did not resolve synchronously: relay as a follower until we (maybe) acquire it.
      const liveness = deps.locks && {
        lockName: clientLockName(scope, clientId),
        locks: deps.locks,
      };
      follower = createFollower({
        clientId,
        channel,
        emitToTab,
        liveness,
        onEnd: end,
        storeId: store?.entry.storeId,
      });
      emitToTab({ kind: 'role', isLeader: false });
      for (const req of buffer.splice(0)) follower.handleTabRequest(req);
    }
    if (channel) {
      channel.onmessage = (e) => {
        // Any script on the origin that knows the channel name can post here, so a message is
        // parsed before the leader or follower sees it, and one that does not match is dropped.
        const parsed = channelMessageSchema.safeParse(e.data);
        if (!parsed.success) {
          console.warn('[multitab] dropped a malformed channel message:', parsed.error);
          return;
        }
        if (leader) leader.onChannelMessage(parsed.data);
        // With the lock held no other leader is left to hear from: the registry says the rest.
        else if (!checking) follower?.onChannelMessage(parsed.data);
        else if (parsed.data.type === 'wiping') toldWhileChecking = parsed.data;
      };
    }
  };

  // Every request a handle awaits is answered: `closed` settles a dispose or wipe and rejects the
  // reads (`inspect`, a `query`'s subscribe, a `syncState()`'s subscribe), the emits and the evictions
  // still waiting; a sync gets a failed ack.
  const answerClosed = (req: TabRequest): void => {
    if (req.kind === 'wipe' && wipeFailure !== undefined) emitToTab(wipeFailedEvent(wipeFailure));
    if (
      req.kind === 'dispose' ||
      req.kind === 'wipe' ||
      req.kind === 'inspect' ||
      req.kind === 'subscribe' ||
      req.kind === 'subscribeSyncState' ||
      req.kind === 'emit' ||
      req.kind === 'evict' ||
      req.kind === 'evict-project' ||
      req.kind === 'confirmAccess'
    ) {
      emitToTab({ kind: 'closed' });
    } else if (req.kind === 'sync' && req.requestId !== undefined) {
      emitToTab({ kind: 'synced', requestId: req.requestId, error: STORE_CLOSED });
    }
  };

  const shutDown = async (): Promise<void> => {
    // The next tab must not get the lock while this one may still be removing the directory.
    if (checking) await checking;
    if (leader) await leader.dispose();
    else if (follower) follower.dispose();
    else if (!ended) emitToTab({ kind: 'closed' }); // no boot yet, or still waiting for the lock
    election?.release(); // free the lock so a waiting follower promotes
    activeChannel?.close();
  };
  const dispose = (): Promise<void> => {
    if (disposing) return disposing;
    // Set before `shutDown` runs: a `closed` it emits can call back into this runtime.
    const { promise, resolve } = Promise.withResolvers<void>();
    disposing = promise;
    resolve(shutDown());
    return promise;
  };

  // The first `boot` names the store. What arrives while its entry is read waits behind it.
  const open = (req: TabBootRequest): void => {
    started = true;
    const position = buffer.length;
    const begin = (): void => {
      if (disposing) return;
      bootRequest = { ...req, dataDir };
      buffer.splice(position, 0, bootRequest);
      scope = lockScope(dataDir, req.workspaceId);
      start(deps.openChannel?.(channelName(scope)));
    };
    if (req.dataDir !== undefined && !isBrowserStorage(req.dataDir)) {
      dataDir = req.dataDir;
      begin();
      return;
    }
    openEntry(req).then((opened) => {
      store = opened;
      dataDir = req.dataDir ?? opened.entry.dataDir;
      begin();
    }, fail);
  };

  // Eager path: a channel is injected up front (unit tests), without a registry entry. Otherwise we
  // start lazily on the first `boot`, because the lock + channel names need the dataDir.
  if (deps.channel) start(deps.channel);

  return {
    handleTabRequest(req) {
      // Liveness probe: answer at the very top of the message loop, before
      // election/leader/follower routing and independent of boot state. A pong here shows only that
      // this worker's event loop is still turning, which is the signal the main-thread watchdog
      // needs to tell a hung or crashed worker apart from a merely busy one. Purely local: never
      // crosses `activeChannel`.
      if (req.kind === 'ping') {
        emitToTab({ kind: 'pong' });
        return;
      }
      if (disposing) {
        // Reported at once: the core's own `closed` must not read as a wipe that was done.
        if (req.kind === 'wipe') {
          emitToTab(wipeFailedEvent('[store] the store closed before it could be wiped'));
        }
        void disposing.then(() => answerClosed(req));
        return;
      }
      if (ended) {
        answerClosed(req);
        return;
      }
      if (ending) {
        void ending.then(() => answerClosed(req));
        return;
      }
      if (req.kind === 'dispose') {
        void dispose();
        return;
      }
      if (req.kind === 'boot' && !started) {
        open(req);
        return;
      }
      const routed: StoreRequest =
        req.kind === 'boot' ? { ...req, dataDir: req.dataDir ?? dataDir } : req;
      if (leader) leader.handleTabRequest(routed);
      else if (follower) follower.handleTabRequest(routed);
      else buffer.push(routed); // pre-decision: no channel, lock or registry entry still pending
    },
    dispose,
  };
}
