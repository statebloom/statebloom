// Main-thread store handle over the worker. Consumers see only the boundary types; PGlite/SQL never
// appear here. One worker boots once; `source<Params, Row>(name)` mints a typed ProjectionSource per
// concept, and the handle is itself a SyncSink for ingress. Deltas are coalesced to one flush per
// frame per subscription (backpressure), without losing one: see `enqueue`. Each flush is one call
// to a `subscribeFrames` subscriber, so a binding that coalesces per frame itself
// (`bindProjection`) applies it in that frame rather than waiting for the next.
import type { ProjectId, WorkspaceId } from '@statebloom/core';
import type {
  ProjectionDelta,
  RowPatch,
  ProjectionResult,
  ProjectionSource,
  Unsubscribe,
} from '@statebloom/boundaries';
import type { InspectionSnapshot } from './inspect.js';
import type { SyncState } from './intent/coordinator.js';
import type { SyncSink } from './sync/sync-source.js';
import type {
  EvictReason,
  MessageHandler,
  StoreEvent,
  StoreRequest,
  TabBootRequest,
  TabRequest,
  TraceCarrier,
  WireNewIntent,
} from './protocol.js';
import { REQUEST_FAILURE } from './request-failure.js';
import {
  createTraceBuffer,
  traced,
  type TraceBuffer,
  type TraceContext,
} from '@statebloom/observe';
import {
  recordBootPhases,
  spanClock,
  spanOptions,
  spanSync,
  traceField,
  traceParent,
  type TraceSettings,
} from './trace.js';
import type { BootTiming } from './boot.js';
import { CLIENT_SCHEMA_FAILURE, ClientSchemaError } from './client-schema-error.js';
import { removeDataDir } from './data-dir.js';
import { STORE_REGISTRY_FAILURE, StoreRegistryError } from './store-registry-error.js';
import { SCHEMA_DOWNGRADE_FAILURE, SchemaDowngradeError } from './schema-downgrade.js';
import { STORE_OWNER_FAILURE, StoreOwnerError, WIPE_FAILURE } from './store-owner.js';
import { WASM_BLOCKED_FAILURE, WasmBlockedError } from './wasm-blocked.js';

/** The part of a dedicated `Worker` the store handle uses; `new Worker(url)` is one. */
export interface WorkerLike {
  onmessage: MessageHandler<StoreEvent> | null;
  postMessage(message: TabRequest): void;
  terminate(): void;
}

/** What is known of a write whose {@link WritePath.emit} rejected; see {@link EmitError}. */
export type EmitFailure = 'closed' | 'not-stored' | 'unresponsive';

const EMIT_FAILURE_MESSAGES: Record<EmitFailure, string> = {
  closed: '[store] the store closed before the write was confirmed',
  'not-stored': '[store] the write was not stored',
  unresponsive: '[store] the worker stopped answering before the write was confirmed',
};

/**
 * The rejection of {@link WritePath.emit}, with fixed text. `failure` says what is known of the
 * write:
 * - `'not-stored'`: the store core did not store it (a persistence failure), or the write could not
 *   be posted to the worker at all, when `cause` is what `postMessage` threw (a `DataCloneError` for
 *   a change that holds a function, say): it is not in the intent log and is never sent, and
 *   emitting it again is the application's choice.
 * - `'closed'`: the store closed before the core confirmed it (`destroy`, `wipe`, another tab's
 *   wipe, a refused user).
 * - `'unresponsive'`: the worker stopped answering (the liveness watchdog fired). The write may
 *   still be stored and sent; emitting it again with the same `intentId` cannot store it twice.
 */
export class EmitError extends Error {
  readonly failure: EmitFailure;
  readonly intentId: string; // parse-once-exempt: postMessage wire boundary

  constructor(
    intentId: string, // parse-once-exempt: postMessage wire boundary
    failure: EmitFailure,
    options?: ErrorOptions
  ) {
    super(EMIT_FAILURE_MESSAGES[failure], options);
    this.name = 'EmitError';
    this.failure = failure;
    this.intentId = intentId;
  }
}

/** Why {@link StoreAdmin.evict} or {@link StoreAdmin.evictProject} rejected; see {@link EvictError}. */
export type EvictFailure = 'closed' | 'erase-unsupported' | 'not-deleted';

const EVICT_FAILURE_MESSAGES: Record<EvictFailure, string> = {
  closed: '[store] the store closed before the eviction was confirmed',
  'erase-unsupported': '[store] only a revoked workspace can be erased',
  'not-deleted': '[store] the eviction failed: the data may still be stored',
};

/**
 * The rejection of {@link StoreAdmin.evict} and {@link StoreAdmin.evictProject}, with fixed text.
 * `failure` says what is known:
 * - `'not-deleted'`: the store core could not do it. The next boot finishes a revocation whose record
 *   it had stored; ask again to have it done now.
 * - `'closed'`: the store closed before the core confirmed it. Ask again after the next boot.
 * - `'erase-unsupported'`: `erase` for a project or a `'teardown'`. Nothing was asked of the core.
 */
export class EvictError extends Error {
  readonly failure: EvictFailure;

  constructor(failure: EvictFailure) {
    super(EVICT_FAILURE_MESSAGES[failure]);
    this.name = 'EvictError';
    this.failure = failure;
  }
}

export interface EvictOptions {
  /**
   * Remove the data directory once the workspace is revoked, so that no deleted row stays readable in
   * its files. It ends the store as {@link StoreAdmin.wipe} does, in every tab. For a revoked workspace
   * only: the directory of a project holds the unsent writes of the others too.
   */
  erase?: boolean;
}

/**
 * Liveness-watchdog tuning. The main thread posts a `ping` every `intervalMs`; a worker
 * whose message loop is still turning answers `pong`. `missThreshold` consecutive unanswered pings
 * fire the `onWatchdogMiss` listeners. Requiring *consecutive* misses (not a single one) makes the
 * detector resistant to ordinary scheduling jitter: one late or dropped pong under load never trips
 * it, only a sustained silence (a hung or killed worker) does. All fields are injectable so
 * the detector is unit-testable without real timers.
 */
export interface WatchdogOptions {
  /** ms between liveness pings. Default {@link WATCHDOG_INTERVAL_MS}. */
  intervalMs?: number;
  /** Consecutive unanswered pings before `onWatchdogMiss` fires. Default {@link WATCHDOG_MISS_THRESHOLD}. */
  missThreshold?: number;
  /** Injectable periodic timer (tests). Invokes `tick` every `intervalMs`; returns a stop fn.
   *  Defaults to a `setInterval`-based (self-unref'd) timer. */
  startTimer?: (tick: () => void, intervalMs: number) => () => void;
}

/**
 * Main-thread tracing. Each boundary the handle crosses (boot, intent emit, sync send and ack, store
 * query, projection frame, and the other requests it posts) opens a span through `traced()`, and the
 * span's context rides on the request as its `trace` field, so the worker's spans for it join the same
 * trace. Spans land in `buffer` (a fresh one by default), which `inspect()` merges into the
 * snapshot's `traces`. With the option absent, or `enabled: false`, nothing is traced and each call
 * site costs one null check; with `enabled` omitted, the dev/production gate of `traced()` applies.
 */
export interface StoreTraceOptions extends Omit<TraceSettings, 'sink'> {
  buffer?: TraceBuffer;
}

export interface StoreOptions {
  /**
   * How long the boot may wait for the worker's `ready` before `createStore` rejects, in ms.
   * Default 60 000. It also bounds a follower tab waiting for a leader that never answers its boot.
   */
  bootTimeoutMs?: number;
  /**
   * The data directory the worker's store core opens. Leave it out for a store that survives a
   * reload: the library then names one, an `idb://` directory with a random name, which the next boot
   * of the same `userId` and `workspaceId` opens again. That needs a worker that uses
   * `createMultiTabRuntime`; with any other, `openEngine` rejects a boot without a `dataDir`. Pass
   * `memory://` for a store that keeps nothing, or a directory of your own for a special case, such
   * as another backend. Do not put a user id in it: it names a database, a lock and a channel that
   * all script on the origin can list. The boot rejects with {@link StoreRegistryError} when the
   * browser refuses the registry that a directory in browser storage is listed in.
   *
   * Several tabs may open one `dataDir` only when their workers share one store core through `createMultiTabRuntime`
   * (`@statebloom/local-first/internal`): one tab leads and runs the core, and the others follow it.
   * What this package says of leader, follower and other tabs is about stores wired that way.
   */
  dataDir?: string;
  /**
   * Frame scheduler for delivering a subscription's deltas and for posting a source's latest
   * `setWindow`; default `requestAnimationFrame`, or a microtask where it does not exist (a worker,
   * Node). A one-shot `query()` does not wait for it. Injectable for tests.
   */
  schedule?: (flush: () => void) => void;
  /**
   * Take over a store that belongs to another user, deleting that user's data, unsent writes
   * included, before booting it for `userId`. Pass it only as the application's explicit choice
   * after a boot rejected with {@link StoreOwnerError}, with a new worker (the refused one serves
   * nothing more). With other tabs on the `dataDir`, those of the previous user receive an
   * `onWorkerError` with `context.failure` `'store-wiped'` and their stores close, as for
   * {@link StoreAdmin.wipe}. A store of `userId`, or one without an owner, boots as without it.
   * A takeover that cannot account for every table in the store rejects with
   * {@link StoreOwnerError} as well and deletes nothing: open another `dataDir` instead.
   */
  takeOver?: true;
  /** Trace the boundaries this handle crosses; see {@link StoreTraceOptions}. Omit to trace nothing. */
  trace?: StoreTraceOptions;
  /**
   * The signed-in user the store belongs to. The first boot of a `dataDir` stamps it; a boot by
   * another user rejects with {@link StoreOwnerError} before any of the stored writes is loaded or
   * sent, and deletes nothing. With several tabs on one `dataDir`, a tab whose user is not the
   * store's is refused the same way. Call {@link StoreAdmin.wipe} on sign-out so the next user
   * starts from an empty store.
   */
  userId: string; // parse-once-exempt: the application's opaque user id, compared for equality only
  /** Liveness-watchdog tuning; omit for the defaults. */
  watchdog?: WatchdogOptions;
  worker: WorkerLike;
  /**
   * The single workspace this store serves. Boot one store per workspace and user (a `dataDir`
   * holds one user's copy of one workspace) and tear it down when the active workspace changes; it identifies the store and cannot filter it. Passed straight to the
   * worker's `boot`.
   */
  workspaceId: WorkspaceId;
}

// The store handle is split into role interfaces (interface segregation) so a consumer depends only
// on the surface it actually uses: a read-only virtualized grid takes a `ProjectionReader`, not the
// full read+write+admin+dev handle, and a read-path fake stubs `source` alone. `StoreHandle`
// composes all four roles (plus `SyncSink`) for consumers that need the whole surface.

/** Read role: mint a typed projection source per concept. The narrowest read-path surface. */
export interface ProjectionReader {
  source<Params, Row>(name: string): ProjectionSource<Params, Row>;
}

/**
 * Write role: drive the worker-hosted coordinator's optimistic write path. `Table` is the tables
 * `emit` takes; without it, none.
 */
export interface WritePath<Table extends string = never> {
  /** Durably acknowledge a surfaced plain reject once its notice has shown. */
  acknowledgeReject(intentId: string): void; // parse-once-exempt: postMessage wire boundary
  /**
   * The user's choice to drop a write surfaced as unanswered: the worker's coordinator removes it
   * and reverts its overlay (`WritePathCoordinator.discardUnanswered`). With several tabs, only the
   * leader that listed the write knows it as unanswered: when the leader changes first, the next one
   * sends the write again, and lists it again if it keeps failing.
   */
  discardUnanswered(intentId: string): void; // parse-once-exempt: postMessage wire boundary
  /**
   * Command to intent: enqueue an optimistic write through the worker-hosted coordinator. Resolves
   * once the store core has stored the write (the coordinator's `emit` resolved), so it survives a
   * reload; rejects with {@link EmitError} when it was not stored, or when the store closed or the
   * worker stopped answering first. With several tabs, a write held by this tab while the leader
   * changes is sent to the next leader, and the promise waits for that leader's answer.
   *
   * `spec.entityTable` is the table of the entity's row, one of the schema's `entities`. Any other
   * is refused before anything is stored, as `'not-stored'`.
   */
  emit(spec: WireNewIntent<Table>): Promise<void>;
  /**
   * Ask the worker's coordinator to submit every queued intent to the application's server. It
   * does not wait for `setAuth`: the core's submit port decides what a submit without credentials
   * does, and one that throws leaves the intent queued for the next flush. It returns nothing: the
   * outcome is per write ({@link subscribeSyncState} delivers the rejects and retried writes, and
   * the core's `onSubmitError` gets each submit's error), and a flush the store core could not run
   * is reported through {@link StoreAdmin.onWorkerError} with `context.request` `'flush'`. With
   * several tabs, a flush made while the leader changes runs on the next leader.
   */
  flush(): void;
  /** Clear a surfaced conflict by its intent id once the user has decided. */
  resolveConflict(intentId: string): void; // parse-once-exempt: postMessage wire boundary
  /**
   * The user's choice to send a write surfaced as unanswered again
   * (`WritePathCoordinator.retryUnanswered`); the next {@link flush} sends it.
   */
  retryUnanswered(intentId: string): void; // parse-once-exempt: postMessage wire boundary
  /**
   * Where the writes stand, as the store core's coordinator reports it (`syncState`): the number
   * not confirmed yet, the writes that did not go through (`listRejects`) and the ones being
   * retried (`listRetrying`). `listener` receives the current state once the store core answers,
   * then the new state after each change; a listener added while another is subscribed receives
   * the latest state at once. With several tabs, a follower's state comes from the leader, and a
   * new leader sends its own. Delivery stops when the returned function is called, and when the
   * store closes (`destroy`, `wipe`, another tab's wipe). `V` is the coordinator's row type; it is
   * not checked.
   */
  subscribeSyncState<V = unknown>(listener: (state: SyncState<V>) => void): Unsubscribe;
  /**
   * The current {@link subscribeSyncState} state, read once, after the requests posted before it.
   * Rejects when the store closes first, or when the store core could not answer.
   */
  syncState<V = unknown>(): Promise<SyncState<V>>;
}

/** Admin/lifecycle role: worker teardown, eviction, leadership/liveness seams, and auth. */
export interface StoreAdmin {
  /**
   * Close the store and terminate its worker, once the worker confirms that the engine is closed or
   * after 8 s without an answer. The data stays for the next boot. With several tabs, closing the
   * leader's store passes the lead to a waiting tab, and closing a follower's leaves the others as
   * they are.
   */
  destroy(): Promise<void>;
  /**
   * Leave a workspace. `reason` defaults to `'teardown'`: the store stops serving the workspace and
   * keeps its intent log, unsent writes included, for its next boot; whether its synced tables are
   * deleted is the store core's choice, and the multi-tab leader skips it while another tab is
   * attached. Pass `'revoked'` only for a confirmed access withdrawal: it deletes the workspace's
   * intents, unsent writes included, and its synced rows, and overrides that skip, so a mistaken
   * `'revoked'` deletes data other live tabs are using. Sign-out is {@link wipe}.
   *
   * A `'revoked'` resolves once nothing of the workspace is left in storage, and rejects with
   * {@link EvictError} when that failed or the store closed first. A revocation under way is recorded
   * in the store: when it fails or the worker dies, the next boot finishes it before it reads or sends
   * anything. One made in a follower tab is held until a leader has done it, across changes of the
   * leader, also after its promise has rejected. A `'teardown'` resolves once the leader has run or
   * skipped it, records nothing and keeps the unsent writes.
   *
   * With {@link EvictOptions.erase} it then removes the data directory, as {@link wipe} does, and
   * rejects as `wipe` does when that fails: the workspace is revoked by then. The store is closed
   * either way; destroy the handle and boot a new one.
   */
  evict(workspaceId: WorkspaceId, reason?: EvictReason, options?: EvictOptions): Promise<void>;
  /**
   * Drop one project's local data, its rows and the intents for its entities (the project itself
   * included) with their unsent writes, leaving the rest of the workspace intact. Always honoured
   * across every tab regardless of who else has the workspace open (see `EvictReason`'s doc comment
   * for why a workspace `teardown` needs that skip and a project revocation does not): a project id
   * disappearing from the caller's own project snapshot is only ever a confirmed access change, never
   * a "this tab is closing" signal. Stop the project's sync feed first.
   *
   * It resolves and rejects as a `'revoked'` {@link evict} does, and is recorded and held like one.
   * {@link EvictOptions.erase} is not offered: the promise rejects with `'erase-unsupported'` and
   * nothing is deleted. To erase the bytes too, flush, {@link wipe} and sync again.
   */
  evictProject(projectId: ProjectId, options?: EvictOptions): Promise<void>;
  /**
   * Leadership signal for multi-tab: true on the leader tab, false on followers. The
   * listener is invoked immediately with the current role and again on every transition. Used to
   * leader-gate sync ingress + write-path auth. Only a worker that uses `createMultiTabRuntime`
   * (`@statebloom/local-first/internal`) reports a role: with any other worker the listener gets
   * `false` once and is not called again, so do not gate on it there.
   */
  onRole(listener: (isLeader: boolean) => void): Unsubscribe;
  /**
   * Liveness signal: fires when the worker misses `missThreshold` consecutive `pong`s, i.e. a hung
   * or crashed worker. Generic (no telemetry/beacon vocabulary): the consuming app decides what a
   * miss means (for example, report a telemetry beacon and show a toast), as {@link onRole}
   * exposes leadership without knowing what the app does with it.
   */
  onWatchdogMiss(listener: () => void): Unsubscribe;
  /**
   * Post-boot worker-error signal: fires for every `{ kind: 'error' }` the worker emits, with its
   * message. Boot-time errors also reject the boot promise; post-boot errors reach an
   * already-settled promise (a no-op `reject`), so this seam is how a consumer observes them.
   * Generic like {@link onRole}: the app decides the reaction.
   *
   * `context` is the emitting handler's optional self-attribution (e.g. `{ failure: 'eviction',
   * workspaceId }`), so a consumer can tell a security-relevant failure from ordinary worker noise
   * without parsing the message string. Absent for handlers that do not attribute themselves; a
   * one-parameter listener stays valid.
   */
  onWorkerError(
    listener: (message: string, context?: Record<string, unknown>) => void
  ): Unsubscribe;
  /**
   * Supply/refresh the credentials the worker's submit port uses to reach the application's
   * server. `userId` must be the user the store was booted for ({@link StoreOptions.userId}).
   * With `createMultiTabRuntime`, the leader does not pass a `setAuth` for another user to the
   * core: it is reported through {@link onWorkerError} with `context.failure` `'store-owner'`, and
   * the core keeps the credentials it had; a follower tab's `setAuth` is not forwarded at all, so
   * every tab's writes are sent with the leader tab's credentials. A worker that hands requests
   * straight to its core has no such check: the core must compare `userId` with its boot's and
   * report a {@link StoreOwnerError} itself.
   */
  setAuth(auth: {
    apiBaseUrl: string;
    token: string | null;
    userId: string; // parse-once-exempt: postMessage wire boundary
    workspaceId: string; // parse-once-exempt: postMessage wire boundary
  }): void;
  /**
   * Sign-out: delete this store's data (its tables, its intents, unsent writes included, and its
   * owner stamp), close it as {@link destroy} does, then remove the `dataDir` from browser storage
   * (`removeDataDir`), so no deleted row stays readable in its files. The next boot of the
   * `dataDir`, by any user, starts empty. It is never skipped for another attached tab: every other
   * tab on the `dataDir` receives an `onWorkerError` with `context.failure` `'store-wiped'` and its
   * store closes; such a handle should be destroyed. Rejects when the worker reports the deletion
   * failed or does not confirm it in time, and when the `dataDir` could not be removed, for example
   * because something else still has it open; the worker is terminated either way. After a rejection
   * the data may still be there. The next boot of the store finishes the removal before it opens
   * anything, and rejects if it cannot; for a `dataDir` you named, `removeDataDir` tries again too.
   */
  wipe(): Promise<void>;
}

/** Dev/diagnostics role: the redacted inspection snapshot and the trace settings. */
export interface StoreDiagnostics {
  /** Dev-only: pull a redacted inspection snapshot from the worker. */
  inspect(): Promise<InspectionSnapshot>;
  /**
   * The settings this handle's spans use (the `trace` option's buffer as the sink), so code beside
   * the store, such as a sync adapter, records into the same buffer. Present only while the store
   * traces (see {@link StoreTraceOptions}).
   */
  readonly trace?: TraceSettings;
}

/**
 * The store handle: a SyncSink (ingress) that also mints typed projection sources. Composed from the
 * four role interfaces above so consumers can depend on the narrowest one. `Table` is the tables
 * `emit` takes.
 */
export interface StoreHandle<Table extends string = never>
  extends ProjectionReader, StoreAdmin, StoreDiagnostics, SyncSink, WritePath<Table> {}

// Per-subscription coalescing channel: the deltas since the last flush, delivered in order once per
// scheduled frame, as one batch.
interface Channel {
  /** Clock reading when the first delta of the pending frame arrived; set only while tracing. */
  enqueuedAt: number | undefined;
  /** The pending patch `enqueue` is folding into: its own mutable change list, plus the
   *  index of each position's change in it. Null unless the last pending delta is such a patch. */
  fold: { changes: Array<RowPatch<unknown>>; index: Map<number, number> } | null;
  /** Deliver each delta as it arrives: a one-shot read, which a hidden tab's missing frames must not
   *  hold up. */
  readonly immediate: boolean;
  /** Receives each flush's deltas in one call; `subscribe` unrolls them per delta. */
  onFrame: (deltas: ReadonlyArray<ProjectionDelta<unknown>>) => void;
  /** Context of the worker span that produced the latest traced delta of the pending frame. */
  parent: TraceContext | undefined;
  pending: Array<ProjectionDelta<unknown>>;
  scheduled: boolean;
}

// Upper bound on waiting for the worker's `closed` ack during teardown before terminating anyway
//. A `dispose` request is queued FIFO behind whatever request is already in flight, and a
// large workspace's reprojection pass (triggered by a prior evict/sync/emit/flush) can run
// long; terminating before the worker runs `engine.close()` leaks its PGlite engine handle. The
// consumer's worker is expected to stop an in-flight reprojection pass as soon as a `dispose` is
// requested, so that the ack arrives almost immediately regardless of pass size.
// The deadline is generous so a slow-but-genuine ack (a single slow query the bail cannot
// interrupt, or a slow `engine.close()`) is still waited for.
const DESTROY_ACK_TIMEOUT_MS = 8000;
// A wipe also deletes the store, then waits up to 5 s for its directory (`removeDataDir`) and up to
// 5 s for the other tabs to close (`multitab/leader.ts`) before `closed`. Terminating a leader's
// worker earlier would leave the other tabs untold.
const WIPE_ACK_TIMEOUT_MS = 30_000;

// Default upper bound on waiting for `ready`. Far above any plausible boot time, so it trips only
// on a worker or a leader tab that will not answer.
const BOOT_TIMEOUT_MS = 60_000;

// Liveness watchdog defaults. A 5s ping cadence with a 3-consecutive-miss threshold reports
// a genuine hang in ~15-20s, while any single dropped or late pong under load is absorbed (the
// counter resets on the next pong), which keeps false positives out.
const WATCHDOG_INTERVAL_MS = 5000;
const WATCHDOG_MISS_THRESHOLD = 3;

// Default periodic timer for the watchdog: a `setInterval` that self-unrefs where supported (Node)
// so a forgotten watchdog can never keep a process alive; in the browser `unref` is absent and the
// optional-chain no-ops. Injectable via `WatchdogOptions.startTimer` for deterministic tests.
function defaultStartTimer(tick: () => void, intervalMs: number): () => void {
  const id = setInterval(tick, intervalMs);
  (id as unknown as { unref?: () => void }).unref?.();
  return () => clearInterval(id);
}

// The spans' settings and the buffer they land in, or null when tracing is off (no option, or
// `enabled: false`).
function traceSetup(
  trace: StoreTraceOptions | undefined
): { buffer: TraceBuffer; settings: TraceSettings } | null {
  if (trace === undefined || trace.enabled === false) return null;
  const { buffer = createTraceBuffer(), ...rest } = trace;
  return { buffer, settings: { ...rest, sink: buffer.sink } };
}

/**
 * Boot the store behind `options.worker` and return its handle. `Table` is the names in the
 * `entities` of the schema the worker boots with, which the page takes as a type only:
 * `createStore<keyof typeof schema.entities>(…)`. Without it `emit` accepts no table.
 */
export function createStore<Table extends string = never>(
  options: StoreOptions
): Promise<StoreHandle<Table>> {
  const { worker } = options;
  const schedule =
    options.schedule ??
    (typeof requestAnimationFrame === 'function'
      ? (flush: () => void) => requestAnimationFrame(flush)
      : (flush: () => void) => queueMicrotask(flush));
  const channels = new Map<string, Channel>();
  const setup = traceSetup(options.trace);
  const tracing: TraceSettings | null = setup?.settings ?? null;
  // FIFO resolver queue for `inspect()`: the worker processes requests in order, so
  // `inspection` responses arrive in the same order the inspect requests were posted.
  const inspectResolvers: Array<{
    reject: (error: Error) => void;
    resolve: (snapshot: InspectionSnapshot) => void;
  }> = [];
  // One-shot `query()` reads still waiting for their first reset, by subscription id: rejected on
  // teardown, or when the core rejects their subscribe.
  const pendingQueries = new Map<string, (error: Error) => void>();
  // `subscribeSyncState` listeners. They share one worker subscription, `syncStateSubId`, open while
  // any of them is subscribed; `latestSyncState` is the last state it delivered.
  const syncStateListeners = new Set<(state: SyncState<unknown>) => void>();
  let syncStateSubId: string | null = null; // parse-once-exempt: worker-protocol sub id
  let latestSyncState: SyncState<unknown> | undefined;
  // One-shot `syncState()` reads still waiting for their first state, by subscription id: rejected
  // on teardown, or when the core rejects their subscribe.
  const pendingSyncStateReads = new Map<
    string,
    { reject: (error: Error) => void; resolve: (state: SyncState<unknown>) => void }
  >();
  // `emit()` calls waiting for the core's answer, by intent id: `emitted` resolves one, the
  // `'request'` error naming it rejects it, and `closed`, teardown or a watchdog miss reject all.
  const pendingEmits = new Map<
    string,
    { promise: Promise<void>; reject: (error: Error) => void; resolve: () => void }
  >();
  // `evict()` and `evictProject()` calls waiting for the core's answer, by request id: `answered`
  // resolves one, the `'request'` error naming it rejects it, and `closed` or teardown rejects all. A
  // hung worker leaves them waiting, as it does the syncs: the request is still queued.
  const pendingEvictions = new Map<
    string,
    { reject: (error: Error) => void; resolve: () => void }
  >();
  // `applyChanges` waiters by syncId. Each settles on the worker's `synced` ack for its
  // batch, so a resolved applyChanges means "applied", which is what readiness built on it claims.
  // Keyed by id, not FIFO: the ack is routed back by id (the multi-tab leader namespaces it). None
  // is left hanging: a failed apply acks with an `error`; a `closed` engine or `destroy()` rejects
  // whatever still waits; a multi-tab follower fails its in-flight syncs when their leader is
  // replaced. A plain `error` event rejects nothing, since a failed sync is reported on its own ack
  // and no other failure drops a queued sync. A hung worker (watchdog miss) leaves them waiting: the
  // batch is still queued and is applied if the worker recovers.
  const pendingSyncs = new Map<string, { reject: (error: Error) => void; resolve: () => void }>();
  // Set when `destroy()` starts: the worker is terminated next, so a later batch is refused rather
  // than posted where no ack can come from.
  let destroyed = false;
  // Leadership listeners for multi-tab: the worker emits `role` when it becomes leader or
  // follower (and on promotion). Held outside makeHandle so the latest role survives the boot.
  const roleListeners = new Set<(isLeader: boolean) => void>();
  let isLeader = false;
  // Whether the worker runs `createMultiTabRuntime`: no other worker reports a role.
  let multiTab = false;
  let nextId = 0;

  // Liveness watchdog. Generic app-agnostic seams: `onWatchdogMiss`/`onWorkerError` listeners; the
  // app wires them to its own reaction.
  const watchdogMissListeners = new Set<() => void>();
  const workerErrorListeners = new Set<
    (message: string, context?: Record<string, unknown>) => void
  >();
  const watchdogIntervalMs = options.watchdog?.intervalMs ?? WATCHDOG_INTERVAL_MS;
  const watchdogMissThreshold = options.watchdog?.missThreshold ?? WATCHDOG_MISS_THRESHOLD;
  const startWatchdogTimer = options.watchdog?.startTimer ?? defaultStartTimer;
  let stopWatchdogTimer: (() => void) | null = null;
  let awaitingPong = false;
  let consecutiveMisses = 0;

  function watchdogTick(): void {
    if (awaitingPong) {
      // The ping from the previous tick was never ponged: count it, and only report once the
      // silence is sustained (missThreshold consecutive misses), never on a single late pong.
      consecutiveMisses += 1;
      if (consecutiveMisses >= watchdogMissThreshold) {
        consecutiveMisses = 0; // re-arm so a still-hung worker re-reports rather than latching once
        rejectPendingEmits('unresponsive');
        for (const fn of watchdogMissListeners) {
          try {
            fn();
          } catch {
            // A listener throwing must not wedge the watchdog loop.
          }
        }
      }
    }
    awaitingPong = true;
    try {
      worker.postMessage({ kind: 'ping' });
    } catch {
      // A dead/terminated worker may throw on postMessage; that counts as a miss on the next tick.
    }
  }

  function startWatchdog(): void {
    if (stopWatchdogTimer) return;
    awaitingPong = false;
    consecutiveMisses = 0;
    stopWatchdogTimer = startWatchdogTimer(watchdogTick, watchdogIntervalMs);
  }

  function stopWatchdog(): void {
    stopWatchdogTimer?.();
    stopWatchdogTimer = null;
    awaitingPong = false;
    consecutiveMisses = 0;
  }

  /** Post a request, as a span of `boundary` whose context the worker's spans join. */
  function send(boundary: string, req: StoreRequest): void {
    if (tracing === null) worker.postMessage(req);
    else
      spanSync(tracing, boundary, req.kind, {}, (ctx) =>
        worker.postMessage({ ...req, ...traceField(ctx) })
      );
  }

  /** Handle a worker reply, as a span that is a child of the worker span it names (none: untraced). */
  function reply(event: StoreEvent, boundary: string, op: string, handle: () => void): void {
    const parent = tracing === null ? undefined : traceParent(event);
    if (tracing === null || parent === undefined) handle();
    else spanSync(tracing, boundary, op, {}, handle, { parent });
  }

  function withClientTraces(snapshot: InspectionSnapshot): InspectionSnapshot {
    const own = setup?.buffer.all();
    if (own === undefined || own.length === 0) return snapshot;
    return { ...snapshot, traces: [...snapshot.traces, ...own].sort((a, b) => a.t - b.t) };
  }

  function flush(id: string): void {
    const channel = channels.get(id);
    if (!channel) return;
    channel.scheduled = false;
    const deltas = channel.pending;
    channel.pending = [];
    channel.fold = null;
    const { enqueuedAt, parent } = channel;
    channel.enqueuedAt = undefined;
    channel.parent = undefined;
    if (deltas.length === 0) return;
    if (tracing === null) channel.onFrame(deltas);
    else {
      // The frame's span covers the subscriber applying it; its queue time is the wait for the frame.
      spanSync(
        tracing,
        'projection',
        'frame',
        { deltas: deltas.length },
        () => channel.onFrame(deltas),
        {
          enqueuedAt,
          parent,
        }
      );
    }
  }

  function enqueue(
    id: string,
    delta: ProjectionDelta<unknown>,
    parent: TraceContext | undefined
  ): void {
    const channel = channels.get(id);
    if (!channel) return;
    // Coalesce without losing state. A reset carries the whole window, so it supersedes everything
    // pending. Any other delta is relative to the window before it, so it queues behind what is
    // pending: a patch that replaced a pending reset would be applied to a window the subscriber never
    // received (a cold boot's reset-then-patch in one frame would leave holes in the rows).
    // Consecutive patches fold into one with the latest row per position (and the latest count), so
    // the backlog is bounded by the window, not by the number of deltas received while no frame ran:
    // a hidden tab does not run `requestAnimationFrame` but keeps receiving sync deltas.
    const last = channel.pending.at(-1);
    if (delta.type === 'reset') {
      channel.pending = [delta];
      channel.fold = null;
    } else if (delta.type === 'patch' && last?.type === 'patch') {
      let fold = channel.fold;
      if (fold === null) {
        // First merge into this patch: take a private copy of its changes (the original belongs to the
        // worker message) and index them.
        const changes = [...last.changes];
        fold = { changes, index: new Map() };
        changes.forEach((change, i) => fold!.index.set(change.pos, i));
        channel.fold = fold;
      }
      for (const change of delta.changes) {
        const at = fold.index.get(change.pos);
        if (at === undefined) {
          fold.index.set(change.pos, fold.changes.length);
          fold.changes.push(change);
        } else {
          fold.changes[at] = change;
        }
      }
      channel.pending[channel.pending.length - 1] = {
        type: 'patch',
        changes: fold.changes,
        count: delta.count,
      };
    } else {
      channel.pending.push(delta);
      channel.fold = null;
    }
    if (parent !== undefined) channel.parent = parent;
    if (!channel.scheduled) {
      channel.scheduled = true;
      if (tracing !== null) channel.enqueuedAt = spanClock(tracing);
      if (channel.immediate) flush(id);
      else schedule(() => flush(id));
    }
  }

  function settleSync(ackKey: string, error: string | undefined): void {
    const waiter = pendingSyncs.get(ackKey);
    if (!waiter) return; // already rejected by teardown
    pendingSyncs.delete(ackKey);
    if (error === undefined) waiter.resolve();
    else waiter.reject(new Error(error));
  }

  /** Reject every read still waiting on the worker, so an awaiting caller is not left hanging. */
  function rejectPendingReads(reason: string): void {
    const error = new Error(reason);
    for (const rejectQuery of pendingQueries.values()) rejectQuery(error);
    pendingQueries.clear();
    for (const waiter of inspectResolvers.splice(0)) waiter.reject(error);
    for (const read of pendingSyncStateReads.values()) read.reject(error);
    pendingSyncStateReads.clear();
  }

  // A `syncState` event: the answer to a one-shot read, which then unsubscribes, or a state for the
  // listeners. One for a subscription this handle has closed is dropped.
  function deliverSyncState(
    subscriptionId: string, // parse-once-exempt: worker-protocol sub id
    state: SyncState<unknown>
  ): void {
    const read = pendingSyncStateReads.get(subscriptionId);
    if (read !== undefined) {
      pendingSyncStateReads.delete(subscriptionId);
      worker.postMessage({ kind: 'unsubscribeSyncState', subscriptionId });
      read.resolve(state);
    } else if (subscriptionId === syncStateSubId) {
      latestSyncState = state;
      // oxlint-disable-next-line unicorn/no-useless-spread -- snapshot: a listener may (un)subscribe mid-delivery
      for (const listener of [...syncStateListeners]) listener(state);
    }
  }

  // The store closed: no state will be delivered, and there is no subscription left to end.
  function stopSyncState(): void {
    syncStateListeners.clear();
    syncStateSubId = null;
    latestSyncState = undefined;
  }

  function settleEmit(
    intentId: string, // parse-once-exempt: postMessage wire boundary
    failure: EmitFailure | undefined
  ): void {
    const waiter = pendingEmits.get(intentId);
    if (!waiter) return;
    pendingEmits.delete(intentId);
    if (failure === undefined) waiter.resolve();
    else waiter.reject(new EmitError(intentId, failure));
  }

  function rejectPendingEmits(failure: EmitFailure): void {
    for (const intentId of pendingEmits.keys()) settleEmit(intentId, failure);
  }

  function requestEviction(
    req: Extract<StoreRequest, { kind: 'evict' | 'evict-project' }>
  ): Promise<void> {
    if (destroyed) return Promise.reject(new EvictError('closed'));
    const requestId = `evict-${nextId++}`;
    const { promise, reject, resolve } = Promise.withResolvers<void>();
    pendingEvictions.set(requestId, { reject, resolve });
    try {
      send('store', { ...req, requestId });
    } catch (error) {
      pendingEvictions.delete(requestId); // it never reached the worker, so no answer will come
      throw error;
    }
    return promise;
  }

  function settleEviction(
    requestId: string, // parse-once-exempt: worker-protocol request id
    failure: EvictFailure | undefined
  ): void {
    const waiter = pendingEvictions.get(requestId);
    if (!waiter) return;
    pendingEvictions.delete(requestId);
    if (failure === undefined) waiter.resolve();
    else waiter.reject(new EvictError(failure));
  }

  function rejectPendingEvictions(): void {
    for (const requestId of pendingEvictions.keys()) settleEviction(requestId, 'closed');
  }

  // A request the store core rejected (`REQUEST_FAILURE`): settle the call that waits on it. An
  // emit by its intent id, an eviction by its request id, a `query()` by its subscription id, and an
  // `inspect()` as the oldest one waiting, since the worker answers requests in order.
  function settleRejectedRequest(context: Record<string, unknown>): void {
    const { intentId, request, requestId, subscriptionId } = context;
    if (typeof requestId === 'string') settleEviction(requestId, 'not-deleted');
    else if (request === 'emit' && typeof intentId === 'string') settleEmit(intentId, 'not-stored');
    else if (request === 'inspect') {
      inspectResolvers.shift()?.reject(new Error('[store] the store core failed to inspect'));
    } else if (request === 'subscribe' && typeof subscriptionId === 'string') {
      const rejectQuery = pendingQueries.get(subscriptionId);
      if (rejectQuery === undefined) return;
      pendingQueries.delete(subscriptionId);
      channels.delete(subscriptionId);
      worker.postMessage({ kind: 'unsubscribe', subscriptionId });
      rejectQuery(new Error('[store] the store core failed to answer the read'));
    } else if (request === 'subscribeSyncState' && typeof subscriptionId === 'string') {
      const read = pendingSyncStateReads.get(subscriptionId);
      if (read === undefined) return;
      pendingSyncStateReads.delete(subscriptionId);
      worker.postMessage({ kind: 'unsubscribeSyncState', subscriptionId });
      read.reject(new Error('[store] the store core failed to answer the read'));
    }
  }

  function rejectPendingSyncs(reason: string): void {
    for (const waiter of pendingSyncs.values()) waiter.reject(new Error(reason));
    pendingSyncs.clear();
  }

  // With tracing on, the boot span runs from the post to `ready`, and the worker's boot phases
  // (`ready.timing`, from `createBootTimer`) become its children.
  const booted = tracing === null ? null : Promise.withResolvers<BootTiming>();

  return new Promise<StoreHandle<Table>>((resolve, reject) => {
    let bootTimedOut = false;
    const bootTimer = setTimeout(() => {
      bootTimedOut = true;
      const error = new Error('[store] the worker did not report ready in time');
      booted?.reject(error);
      reject(error);
    }, options.bootTimeoutMs ?? BOOT_TIMEOUT_MS);
    (bootTimer as unknown as { unref?: () => void }).unref?.();
    worker.onmessage = (e) => {
      const event = e.data;
      if (event.kind === 'ready') {
        clearTimeout(bootTimer);
        if (bootTimedOut) return; // the caller was told the boot failed
        booted?.resolve(event.timing);
        startWatchdog();
        resolve(makeHandle());
      } else if (event.kind === 'pong') {
        // Liveness ack: the worker's message loop is alive, so reset the miss counter.
        awaitingPong = false;
        consecutiveMisses = 0;
      } else if (event.kind === 'delta') {
        enqueue(
          event.subscriptionId,
          event.delta,
          tracing === null ? undefined : traceParent(event)
        );
      } else if (event.kind === 'inspection') {
        inspectResolvers.shift()?.resolve(event.snapshot);
      } else if (event.kind === 'syncState') {
        deliverSyncState(event.subscriptionId, event.state);
      } else if (event.kind === 'synced') {
        reply(event, 'sync', 'ack', () => settleSync(event.syncId, event.error));
      } else if (event.kind === 'emitted') {
        settleEmit(event.intentId, undefined);
      } else if (event.kind === 'answered') {
        settleEviction(event.requestId, undefined);
      } else if (event.kind === 'closed') {
        // The engine closed without this handle asking (`destroy()` installs its own listener):
        // nothing still queued will be applied.
        rejectPendingSyncs('[store] the worker closed before the batch was applied');
        rejectPendingReads('[store] the worker closed before the read was answered');
        rejectPendingEmits('closed');
        rejectPendingEvictions();
        stopSyncState();
      } else if (event.kind === 'role') {
        multiTab = true;
        isLeader = event.isLeader;
        for (const fn of roleListeners) fn(event.isLeader);
      } else if (event.kind === 'error') {
        // Boot-time errors reject the pending boot promise. Post-boot errors reach an already-settled
        // promise, where `reject` is a no-op, so they are logged to keep worker-side failures (such
        // as a sync-apply failure that leaves the store empty) visible. Subscription-level routing
        // stays out of the read seam.
        console.error('[store] worker error:', event.message);
        if (event.context?.['failure'] === REQUEST_FAILURE) settleRejectedRequest(event.context);
        // Also fan the message out to the generic worker-error listeners: for a post-boot error
        // this listener seam is the only way a consumer observes it.
        for (const fn of workerErrorListeners) {
          try {
            fn(event.message, event.context);
          } catch {
            // Isolate a throwing listener from the others and from the reject below.
          }
        }
        clearTimeout(bootTimer);
        const failure = event.context?.['failure'];
        let error: Error;
        if (failure === STORE_OWNER_FAILURE) error = new StoreOwnerError();
        else if (failure === SCHEMA_DOWNGRADE_FAILURE) error = new SchemaDowngradeError();
        else if (failure === WASM_BLOCKED_FAILURE) error = new WasmBlockedError();
        else if (failure === CLIENT_SCHEMA_FAILURE) error = new ClientSchemaError(event.message);
        else if (failure === STORE_REGISTRY_FAILURE) error = new StoreRegistryError();
        else error = new Error(event.message);
        booted?.reject(error);
        reject(error);
      }
    };
    const bootRequest: TabBootRequest = {
      kind: 'boot',
      ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
      userId: options.userId,
      workspaceId: options.workspaceId,
      ...(options.takeOver === undefined ? {} : { takeOver: options.takeOver }),
    };
    if (tracing === null || booted === null) {
      worker.postMessage(bootRequest);
    } else {
      traced(
        'boot',
        'store',
        {},
        tracing.sink,
        async (ctx) => {
          worker.postMessage({ ...bootRequest, ...traceField(ctx) });
          await recordBootPhases(tracing, await booted.promise, ctx);
        },
        spanOptions(tracing)
      ).catch(reject);
    }
  });

  function makeHandle(): StoreHandle<Table> {
    return {
      ...(tracing === null ? {} : { trace: tracing }),
      source<Params, Row>(name: string): ProjectionSource<Params, Row> {
        let activeSubId: string | null = null; // parse-once-exempt: worker-protocol sub id, re-branded in worker
        // The window `setWindow` asked for since the last frame, posted once at the next frame: a
        // scroll asks for a window per row boundary, and only the latest one is worth a query.
        let requestedWindow: Extract<StoreRequest, { kind: 'setWindow' }> | null = null;
        const postWindow = (): void => {
          const requested = requestedWindow;
          requestedWindow = null;
          // Dropped when its subscription closed or another live one replaced it meanwhile.
          if (requested === null || destroyed || requested.subscriptionId !== activeSubId) return;
          worker.postMessage(requested);
        };
        // Opens worker subscription `id` without touching `activeSubId`, so a one-shot `query()`
        // never takes the live subscription's `setWindow` slot.
        const open = (
          id: string,
          params: Params,
          onFrame: (deltas: ReadonlyArray<ProjectionDelta<Row>>) => void,
          // Set for a one-shot read: the context its subscribe carries.
          carrier?: TraceCarrier
        ): Unsubscribe => {
          channels.set(id, {
            // Type-erased seam: the consumer's typed callback is stored as the unknown-row form.
            onFrame: onFrame as (deltas: ReadonlyArray<ProjectionDelta<unknown>>) => void,
            pending: [],
            scheduled: false,
            fold: null,
            immediate: carrier !== undefined,
            enqueuedAt: undefined,
            parent: undefined,
          });
          const post = (trace: TraceCarrier): void =>
            worker.postMessage({
              kind: 'subscribe',
              subscriptionId: id,
              projection: name,
              params,
              ...trace,
            });
          try {
            if (carrier !== undefined || tracing === null) post(carrier ?? {});
            else spanSync(tracing, 'store', 'subscribe', {}, (ctx) => post(traceField(ctx)));
          } catch (error) {
            channels.delete(id); // it never reached the worker, so no delta will come
            throw error;
          }
          return () => {
            channels.delete(id);
            worker.postMessage({ kind: 'unsubscribe', subscriptionId: id });
          };
        };
        const live = (
          params: Params,
          onFrame: (deltas: ReadonlyArray<ProjectionDelta<Row>>) => void
        ): Unsubscribe => {
          const id = `sub-${nextId++}`;
          const off = open(id, params, onFrame);
          activeSubId = id;
          return () => {
            if (activeSubId === id) activeSubId = null;
            off();
          };
        };
        return {
          async query(params: Params): Promise<ProjectionResult<Row>> {
            // One-shot read: subscribe, capture the first reset, unsubscribe.
            if (destroyed) throw new Error('[store] query called after destroy');
            const read = (carrier: TraceCarrier): Promise<ProjectionResult<Row>> =>
              new Promise((res, rej) => {
                // Registered before the subscribe is posted, so a worker that answers it with
                // `closed` straight away still rejects this read.
                const id = `sub-${nextId++}`;
                pendingQueries.set(id, rej);
                try {
                  open(
                    id,
                    params,
                    (deltas) => {
                      const reset = deltas.find((delta) => delta.type === 'reset');
                      if (reset === undefined) return;
                      pendingQueries.delete(id);
                      // Closed by id: a worker may answer inside the post, before `open` returns.
                      channels.delete(id);
                      worker.postMessage({ kind: 'unsubscribe', subscriptionId: id });
                      res(reset.result);
                    },
                    carrier
                  );
                } catch (error) {
                  pendingQueries.delete(id);
                  throw error; // rejects this read
                }
              });
            if (tracing === null) return read({});
            return traced('store', 'query', {}, tracing.sink, (ctx) => read(traceField(ctx)), {
              ...spanOptions<ProjectionResult<Row>>(tracing),
              count: (result) => result.count,
            });
          },
          subscribe(params, onChange): Unsubscribe {
            return live(params, (deltas) => {
              for (const delta of deltas) onChange(delta);
            });
          },
          subscribeFrames: live,
          setWindow(start, end) {
            if (!activeSubId) return;
            const scheduled = requestedWindow !== null;
            requestedWindow = { kind: 'setWindow', subscriptionId: activeSubId, start, end };
            if (!scheduled) schedule(postWindow);
          },
        };
      },
      async applyChanges(table, changes) {
        if (destroyed) throw new Error('[store] applyChanges called after destroy');
        const syncId = `sync-${nextId++}`;
        const { promise, reject, resolve } = Promise.withResolvers<void>();
        pendingSyncs.set(syncId, { reject, resolve });
        const post = (carrier: TraceCarrier): void => {
          try {
            worker.postMessage({ kind: 'sync', syncId, table, changes, ...carrier });
          } catch (error) {
            pendingSyncs.delete(syncId); // it never reached the worker, so no ack will come
            throw error;
          }
        };
        if (tracing === null) {
          post({});
          return promise;
        }
        // The span runs from the post to the ack.
        return traced(
          'sync',
          'send',
          { changes: changes.length },
          tracing.sink,
          (ctx) => {
            post(traceField(ctx));
            return promise;
          },
          spanOptions(tracing)
        );
      },
      emit(spec) {
        if (destroyed) return Promise.reject(new EmitError(spec.id, 'closed'));
        // The same intent again while its first emit waits: the coordinator ignores a known id, so
        // both calls settle on the one answer.
        const waiting = pendingEmits.get(spec.id);
        if (waiting) return waiting.promise;
        const { promise, reject, resolve } = Promise.withResolvers<void>();
        pendingEmits.set(spec.id, { promise, reject, resolve });
        try {
          send('intent', { kind: 'emit', spec });
        } catch (error) {
          // It never reached the worker, so no answer will come, and the next emit of the id must be
          // posted rather than joined to this one.
          pendingEmits.delete(spec.id);
          reject(new EmitError(spec.id, 'not-stored', { cause: error }));
        }
        return promise;
      },
      flush() {
        send('store', { kind: 'flush' });
      },
      inspect() {
        if (destroyed) return Promise.reject(new Error('[store] inspect called after destroy'));
        return new Promise<InspectionSnapshot>((res, rej) => {
          const waiter = {
            resolve: (snapshot: InspectionSnapshot) => res(withClientTraces(snapshot)),
            reject: rej,
          };
          inspectResolvers.push(waiter);
          try {
            worker.postMessage({ kind: 'inspect' });
          } catch (error) {
            // Left in the queue, it would take the snapshot meant for the next call.
            const at = inspectResolvers.indexOf(waiter);
            if (at >= 0) inspectResolvers.splice(at, 1);
            throw error; // rejects this call
          }
        });
      },
      onRole(listener) {
        roleListeners.add(listener);
        listener(isLeader); // deliver the current role immediately (late subscribers learn it)
        return () => roleListeners.delete(listener);
      },
      onWatchdogMiss(listener) {
        watchdogMissListeners.add(listener);
        return () => watchdogMissListeners.delete(listener);
      },
      onWorkerError(listener) {
        workerErrorListeners.add(listener);
        return () => workerErrorListeners.delete(listener);
      },
      resolveConflict(intentId) {
        send('store', { kind: 'resolveConflict', intentId });
      },
      acknowledgeReject(intentId) {
        send('store', { kind: 'acknowledgeReject', intentId });
      },
      retryUnanswered(intentId) {
        send('store', { kind: 'retryUnanswered', intentId });
      },
      discardUnanswered(intentId) {
        send('store', { kind: 'discardUnanswered', intentId });
      },
      subscribeSyncState<V>(listener: (state: SyncState<V>) => void): Unsubscribe {
        if (destroyed) return () => {};
        // Type-erased seam, as for a source's rows: the state crosses the worker boundary untyped.
        const untyped = listener as (state: SyncState<unknown>) => void;
        syncStateListeners.add(untyped);
        if (syncStateSubId === null) {
          syncStateSubId = `sub-${nextId++}`;
          try {
            send('store', { kind: 'subscribeSyncState', subscriptionId: syncStateSubId });
          } catch (error) {
            // It never reached the worker: the next listener must post a subscription of its own.
            stopSyncState();
            throw error;
          }
        } else if (latestSyncState !== undefined) {
          untyped(latestSyncState);
        }
        return () => {
          if (!syncStateListeners.delete(untyped) || syncStateListeners.size > 0) return;
          if (syncStateSubId === null) return;
          worker.postMessage({ kind: 'unsubscribeSyncState', subscriptionId: syncStateSubId });
          syncStateSubId = null;
          latestSyncState = undefined;
        };
      },
      syncState<V>(): Promise<SyncState<V>> {
        if (destroyed) return Promise.reject(new Error('[store] syncState called after destroy'));
        const { promise, reject, resolve } = Promise.withResolvers<SyncState<V>>();
        const subscriptionId = `sub-${nextId++}`;
        pendingSyncStateReads.set(subscriptionId, {
          reject,
          resolve: (state) => resolve(state as SyncState<V>),
        });
        try {
          send('store', { kind: 'subscribeSyncState', subscriptionId });
        } catch (error) {
          pendingSyncStateReads.delete(subscriptionId);
          reject(error);
        }
        return promise;
      },
      setAuth(auth) {
        send('store', { kind: 'setAuth', ...auth });
      },
      async evict(workspaceId, reason = 'teardown', options) {
        if (options?.erase && reason !== 'revoked') throw new EvictError('erase-unsupported');
        // Always stamped, never omitted: the leader's check reads `reason !== 'revoked'`, so an
        // explicit `'teardown'` and an absent field are equivalent, but sending it makes the
        // request self-describing in a devtools message log and in the multi-tab channel.
        await requestEviction({ kind: 'evict', reason, scope: { workspaceId } });
        if (options?.erase) await wipe();
      },
      async evictProject(projectId, options) {
        if (options?.erase) throw new EvictError('erase-unsupported');
        await requestEviction({ kind: 'evict-project', scope: { projectId } });
      },
      async destroy() {
        await shutDown({ kind: 'dispose' });
      },
      wipe,
    };
  }

  async function wipe(): Promise<void> {
    const { closed, failure } = await shutDown({ kind: 'wipe' });
    // The multi-tab leader removed the directory before `closed`, while it held the election
    // lock. Doing it here as well could remove the store a new tab has booted since.
    if (closed && !multiTab && options.dataDir !== undefined) {
      await removeDataDir(options.dataDir);
    }
    if (failure !== undefined) throw new Error(failure);
    if (!closed) throw new Error('[store] the worker did not confirm the wipe');
  }

  /**
   * Post `req` (a `dispose` or a `wipe`), wait for the worker's `closed` ack, then terminate the
   * worker. Reports whether the ack came and the message of a failed wipe.
   */
  async function shutDown(
    req: StoreRequest
  ): Promise<{ closed: boolean; failure: string | undefined }> {
    destroyed = true;
    // Stop pinging before `worker.onmessage` is repurposed for the handshake below: no more pongs
    // will be read, so the watchdog must not keep counting them as misses.
    stopWatchdog();
    channels.clear();
    stopSyncState();
    // `channels` is gone, so no pending read can be answered now.
    rejectPendingReads('[store] destroyed before the read was answered');
    // Graceful teardown: ask the worker to close its PGlite engine and wait for the `closed` ack
    // before terminating. A bare `terminate()` kills the worker before it can release resources,
    // potentially breaking the next boot. A timeout falls back to terminate so this never hangs on
    // a wedged worker.
    let failure: string | undefined;
    const { promise: acked, resolve } = Promise.withResolvers<boolean>();
    const timer = setTimeout(
      () => resolve(false),
      req.kind === 'wipe' ? WIPE_ACK_TIMEOUT_MS : DESTROY_ACK_TIMEOUT_MS
    );
    worker.onmessage = (e) => {
      const event = e.data;
      // A sync, an emit or an eviction queued ahead of the request is still handled, and answered,
      // before `closed`.
      if (event.kind === 'synced') settleSync(event.syncId, event.error);
      else if (event.kind === 'emitted') settleEmit(event.intentId, undefined);
      else if (event.kind === 'answered') settleEviction(event.requestId, undefined);
      else if (event.kind === 'error' && event.context?.['failure'] === WIPE_FAILURE) {
        failure = event.message;
      } else if (event.kind === 'error' && event.context?.['failure'] === REQUEST_FAILURE) {
        settleRejectedRequest(event.context);
      } else if (event.kind === 'closed') resolve(true);
    };
    worker.postMessage(req);
    const closed = await acked;
    clearTimeout(timer);
    // A batch or a write not answered by now never will be: the worker is terminated next.
    rejectPendingSyncs('[store] destroyed before the batch was applied');
    rejectPendingEmits('closed');
    rejectPendingEvictions();
    worker.terminate();
    return { closed, failure };
  }
}
