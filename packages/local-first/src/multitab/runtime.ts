// Orchestrates one tab's worker: runs leader election, acts as a follower while waiting, and
// promotes (leader/follower switch) when it acquires the lock. The cross-tab channel name needs the
// dataDir, which only arrives with `boot`; so when given an `openChannel` factory the runtime starts
// lazily on the first boot. Unit tests inject a ready `channel` + `dataDir` (eager path).
//
// A tab closes on its own `dispose` request (`StoreHandle.destroy()`) or on `dispose()`, which do
// the same: a leader takes no further request, runs the ones it took and disposes of its core, whose
// `closed` reaches the tab; a follower tells the leader it is gone and answers `closed` itself. The
// election lock is then released, so a waiting tab leads. A request made after that is answered as
// in an ended tab, but not before the core has closed: the tab terminates the worker on `closed`.
//
// A tab ends when its user is refused (as a follower, or as a leader whose own boot the core
// refused) or when the store is wiped: it gives up the election lock, so it never leads this
// dataDir again, closes its channel, and from then on answers only what a handle waits on: `ping`
// with `pong`, `dispose`, `wipe`, `inspect`, `subscribe`, `subscribeSyncState` and `emit` with
// `closed` (the store is gone for this tab), and a `sync` with a failed ack. A `wipe` gets the
// failure of the wipe that ended the tab first, if it failed: the data may still be there.
import type { StoreEvent, StoreRequest } from '../protocol.js';
import type { StoreCore } from '../protocol.js';
import type { ChannelLike, LockManagerLike } from './protocol.js';
import { channelMessageSchema, channelName, clientLockName } from './protocol.js';
import { electLeader, type Election } from './election.js';
import { createLeader, type Leader } from './leader.js';
import { createFollower, type Follower } from './follower.js';
import { wipeFailedEvent } from '../store-owner.js';

const STORE_CLOSED = 'the local store is closed in this tab';

/** What {@link createMultiTabRuntime} needs from the worker it runs in. */
export interface MultiTabRuntimeOptions {
  /** For tests: a channel that is already open, used at once instead of `openChannel` at the boot. */
  channel?: ChannelLike;
  /** For tests: this tab's id on the channel. Default: a random UUID. */
  clientId?: string;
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
   * Called once, at the first `boot`. Without it a tab that does not lead waits, unanswered, until
   * it does.
   */
  openChannel?: (name: string) => ChannelLike;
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
  handleTabRequest(req: StoreRequest): void;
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
  const { emitToTab, createCore } = deps;

  let leader: Leader | null = null;
  let follower: Follower | null = null;
  let election: Election | null = null;
  let activeChannel: ChannelLike | undefined;
  const buffer: StoreRequest[] = [];
  let started = false;
  let disposing: Promise<void> | undefined;
  let ended = false;
  let wipeFailure: string | undefined;

  const end = (failure?: string): void => {
    ended = true;
    wipeFailure = failure;
    const prior = follower;
    leader = null;
    follower = null;
    prior?.dispose();
    election?.release();
    activeChannel?.close();
  };

  const becomeLeader = (): void => {
    if (disposing) return; // the lock can be granted to a tab that already tore down; ignore it
    const prior = follower;
    follower = null;
    const { locks } = deps;
    leader = createLeader({
      clientId,
      channel: activeChannel,
      emitToTab,
      createCore,
      locks,
      onEnd: end,
    });
    emitToTab({ kind: 'role', isLeader: true });
    for (const req of buffer.splice(0)) leader.handleTabRequest(req);
    if (prior) {
      // This tab acted as a follower first (its boot was captured, not forwarded). Syncs it
      // forwarded to the old leader and has not seen acked never will be: fail them. Then drive a
      // real (warm) boot into the fresh core, re-issue our own active subscriptions, and hand it the
      // requests no leader handled, so a save made during the handoff is not lost. A wipe no
      // leader reported done runs last, if the boot finds the store to be this tab's user's; the
      // follower held nothing else for replay once it was sent.
      prior.releaseLiveness(); // a leader is never probed: it holds the election lock instead
      prior.failInFlightSyncs();
      const boot = prior.bootRequest();
      if (boot) leader.handleTabRequest(boot);
      for (const req of prior.activeSubscriptions()) leader.handleTabRequest(req);
      for (const req of prior.heldRequests()) leader.handleTabRequest(req);
      const wipe = prior.pendingWipe();
      if (wipe) leader.handleTabRequest(wipe);
    }
  };

  const start = (dataDir: string, channel: ChannelLike | undefined): void => {
    if (started) return;
    started = true;
    activeChannel = channel;
    election = electLeader(dataDir, deps.locks, becomeLeader);
    if (!leader && channel) {
      // Election did not resolve synchronously: relay as a follower until we (maybe) acquire it.
      const liveness = deps.locks && {
        lockName: clientLockName(dataDir, clientId),
        locks: deps.locks,
      };
      follower = createFollower({ clientId, channel, emitToTab, liveness, onEnd: end });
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
        else follower?.onChannelMessage(parsed.data);
      };
    }
  };

  // Every request a handle awaits is answered: `closed` settles a dispose or wipe and rejects the
  // reads (`inspect`, a `query`'s subscribe, a `syncState()`'s subscribe) and the emits still
  // waiting; a sync gets a failed ack.
  const answerClosed = (req: StoreRequest): void => {
    if (req.kind === 'wipe' && wipeFailure !== undefined) emitToTab(wipeFailedEvent(wipeFailure));
    if (
      req.kind === 'dispose' ||
      req.kind === 'wipe' ||
      req.kind === 'inspect' ||
      req.kind === 'subscribe' ||
      req.kind === 'subscribeSyncState' ||
      req.kind === 'emit'
    ) {
      emitToTab({ kind: 'closed' });
    } else if (req.kind === 'sync' && req.syncId !== undefined) {
      emitToTab({ kind: 'synced', syncId: req.syncId, error: STORE_CLOSED });
    }
  };

  const shutDown = async (): Promise<void> => {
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

  // Eager path: a channel is injected up front (unit tests). Otherwise we start lazily on the first
  // `boot`, because the lock + channel names need the dataDir, which only arrives with that request.
  if (deps.channel) start(deps.dataDir ?? 'memory://', deps.channel);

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
      if (req.kind === 'dispose') {
        void dispose();
        return;
      }
      if (req.kind === 'boot' && !started) {
        start(req.dataDir, deps.openChannel?.(channelName(req.dataDir)));
      }
      if (leader) leader.handleTabRequest(req);
      else if (follower) follower.handleTabRequest(req);
      else buffer.push(req); // pre-decision (no channel, lock still pending)
    },
    dispose,
  };
}
