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
  MessageHandler,
  StoreEvent,
  StoreRequest,
  TraceCarrier,
  WireNewIntent,
} from './protocol.js';
import { REQUEST_FAILURE } from './request-failure.js';
import { traced, type TraceContext } from '@statebloom/observe';
import {
  recordBootPhases,
  spanClock,
  spanOptions,
  spanSync,
  traceField,
  traceParent,
  traceSetup,
  type StoreTraceOptions,
  type TraceOptions,
} from './trace.js';
import type { BootTiming } from './boot.js';
import { ClientSchemaError } from './client-schema-error.js';
import { tell } from './listeners.js';
import { checkCount, checkTimer } from './number-checks.js';
import { isPlainObject } from './plain-object.js';
import { createUnloadGuard } from './unload-guard.js';
import { WasmBlockedError, WasmDownloadError } from './wasm-blocked.js';

/** The part of a dedicated `Worker` the store handle uses; `new Worker(url)` is one. */
export interface WorkerLike {
  /**
   * What the browser calls when the worker's script fails to load or throws. `createSyncedStore` sets it until
   * the store is ready, and clears it then.
   */
  // From a method signature, as `MessageHandler` is, so that a platform `Worker` is assignable.
  onerror?: { handle(event: unknown): void }['handle'] | null;
  onmessage: MessageHandler<StoreEvent> | null;
  postMessage(message: StoreRequest): void;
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
 *   be posted to the worker at all, when `cause` says why (the `DataCloneError` of `postMessage` for
 *   a change that holds a function, or a `TypeError` for one that holds a class instance, which would
 *   arrive as a plain object): it is not in the intent log and is never sent, and
 *   emitting it again is the application's choice.
 * - `'closed'`: the store closed before the core confirmed it (`dispose`).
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

/** Why {@link StoreAdmin.revokeWorkspace} or {@link StoreAdmin.revokeProject} rejected; see {@link RevokeError}. */
export type RevokeFailure = 'closed' | 'not-deleted';

const REVOKE_FAILURE_MESSAGES: Record<RevokeFailure, string> = {
  closed: '[store] the store closed before the revocation was confirmed',
  'not-deleted': '[store] the revocation failed: the data is still in the store',
};

/**
 * The rejection of {@link StoreAdmin.revokeWorkspace} and {@link StoreAdmin.revokeProject}, with fixed text.
 * `failure` says what is known:
 * - `'not-deleted'`: the store core could not do it, and the data is still in the store. Ask again, or
 *   close the store with {@link StoreAdmin.dispose}, which ends all of it.
 * - `'closed'`: the store closed before the core confirmed it. Its data is gone with it.
 */
export class RevokeError extends Error {
  readonly failure: RevokeFailure;

  constructor(failure: RevokeFailure) {
    super(REVOKE_FAILURE_MESSAGES[failure]);
    this.name = 'RevokeError';
    this.failure = failure;
  }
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
  /**
   * ms between liveness pings, above 0 and at most 2^31 - 1, the longest a timer can wait. Default
   * {@link WATCHDOG_INTERVAL_MS}.
   */
  intervalMs?: number;
  /**
   * Consecutive unanswered pings before `onWatchdogMiss` fires: a whole number from 1, or `Infinity` to
   * never fire it. Default {@link WATCHDOG_MISS_THRESHOLD}.
   */
  missThreshold?: number;
  /** Injectable periodic timer (tests). Invokes `tick` every `intervalMs`; returns a stop fn.
   *  Defaults to a `setInterval`-based (self-unref'd) timer. */
  startTimer?: (tick: () => void, intervalMs: number) => () => void;
}

export interface StoreOptions {
  /**
   * How long the boot may wait for the worker's `ready` before `createSyncedStore` rejects, in ms:
   * above 0 and at most 2^31 - 1, the longest a timer can wait. Default 60 000.
   */
  bootTimeoutMs?: number;
  /**
   * Frame scheduler for delivering a subscription's deltas and for posting a source's latest
   * `setWindow`; default `requestAnimationFrame`, or a microtask where it does not exist (a worker,
   * Node). A one-shot `query()` does not wait for it. Injectable for tests.
   */
  schedule?: (flush: () => void) => void;
  /** Trace the boundaries this handle crosses; see {@link StoreTraceOptions}. Omit to trace nothing. */
  trace?: StoreTraceOptions;
  /**
   * The signed-in user the store belongs to. A {@link StoreAdmin.setAuth} for another user is refused.
   * Call {@link StoreAdmin.dispose} on sign-out: it closes the store, and nothing of it is left.
   */
  userId: string; // parse-once-exempt: the application's opaque user id, compared for equality only
  /**
   * Have the browser ask the user before the tab closes, reloads or leaves the page while a write of
   * this store has no answer from the server: unsent writes end with the page. Default `true`. The
   * browser shows its own text, only once the user has interacted with the page, and mobile browsers often close a page without asking.
   */
  warnBeforeUnload?: boolean;
  /** Liveness-watchdog tuning; omit for the defaults. */
  watchdog?: WatchdogOptions;
  /**
   * The worker that runs the store. The handle owns it: {@link StoreAdmin.dispose} terminates it, and so
   * does a boot that rejects. Pass a new one to boot again.
   */
  worker: WorkerLike;
  /**
   * The single workspace this store serves. Boot one store per workspace and user and tear it down when
   * the active workspace changes; it identifies the store and cannot filter it.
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
  /** Acknowledge a surfaced plain reject once its notice has shown. */
  acknowledgeReject(intentId: string): void; // parse-once-exempt: postMessage wire boundary
  /** Clear a surfaced conflict by its intent id once the user has decided. */
  clearConflict(intentId: string): void; // parse-once-exempt: postMessage wire boundary
  /**
   * The user's choice to drop a write surfaced as unanswered: the worker's coordinator removes it
   * and reverts its overlay (`WritePathCoordinator.discardUnanswered`).
   */
  discardUnanswered(intentId: string): void; // parse-once-exempt: postMessage wire boundary
  /**
   * Command to intent: enqueue an optimistic write through the worker-hosted coordinator. Resolves
   * once the store core has stored the write (the coordinator's `emit` resolved); rejects with
   * {@link EmitError} when it was not stored, or when the store closed or the worker stopped answering
   * first. A stored write is kept through a disconnect, and lost with the page.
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
   * is reported through {@link StoreAdmin.onWorkerError} with `context.request` `'flush'`.
   */
  flush(): void;
  /**
   * The user's choice to send a write surfaced as unanswered again
   * (`WritePathCoordinator.retryUnanswered`); the next {@link flush} sends it.
   */
  retryUnanswered(intentId: string): void; // parse-once-exempt: postMessage wire boundary
  /**
   * Where the writes stand, as the store core's coordinator reports it (`syncState`): the number
   * not confirmed yet, the writes that lost against a newer row (`listConflicts`), the ones that did not
   * go through (`listRejects`) and the ones being retried (`listRetrying`). `listener` receives the current state once the store core answers,
   * then the new state after each change; a listener added while another is subscribed receives
   * the latest state at once. Delivery stops when the returned function is called, and when the
   * store closes (`dispose`). `V` is the coordinator's row type; it is
   * not checked.
   */
  subscribeSyncState<V = unknown>(listener: (state: SyncState<V>) => void): Unsubscribe;
  /**
   * The current {@link subscribeSyncState} state, read once, after the writes posted before it.
   * Rejects when the store closes first, or when the store core could not answer.
   */
  syncState<V = unknown>(): Promise<SyncState<V>>;
}

/** Admin/lifecycle role: worker teardown, revocation, the liveness seam, and auth. */
export interface StoreAdmin {
  /**
   * Close the store and terminate its worker, once the worker confirms that the engine is closed or
   * after 8 s without an answer. The store's data is in the worker's memory and ends with it, unsent
   * writes included, so this is also how a user signs out. Called again, it resolves once the first call
   * has closed the store.
   */
  dispose(): Promise<void>;
  /**
   * Liveness signal: fires when the worker misses `missThreshold` consecutive `pong`s, i.e. a hung
   * or crashed worker. Generic (no telemetry/beacon vocabulary): the consuming app decides what a
   * miss means (for example, report a telemetry beacon and show a toast).
   */
  onWatchdogMiss(listener: () => void): Unsubscribe;
  /**
   * Post-boot worker-error signal: fires for every `{ kind: 'error' }` the worker emits, with its
   * message. Boot-time errors also reject the boot promise; post-boot errors reach an
   * already-settled promise (a no-op `reject`), so this seam is how a consumer observes them.
   * Generic like {@link onWatchdogMiss}: the app decides the reaction.
   *
   * `context` is the emitting handler's optional self-attribution (e.g. `{ failure: 'request',
   * request: 'revokeWorkspace' }`), so a consumer can tell a security-relevant failure from ordinary worker noise
   * without parsing the message string. Absent for handlers that do not attribute themselves; a
   * one-parameter listener stays valid.
   */
  onWorkerError(
    listener: (message: string, context?: Record<string, unknown>) => void
  ): Unsubscribe;
  /**
   * Remove one project the user lost access to: its rows and the writes for its entities (the project
   * itself included), unsent ones and conflicts included, leaving the rest of the workspace intact. The store
   * core does it with `revokeProject`. Stop
   * the project's sync feed first. It resolves and rejects as {@link revokeWorkspace} does.
   *
   * What depends on a row the store does not have, such as a comment whose task has not arrived, may be
   * the project's and goes too, with the writes to it. Start the feed again afterwards, from a snapshot, for
   * the rows of other projects among them. `applyChanges` rejects changes to their table until a `reset`.
   */
  revokeProject(projectId: ProjectId): Promise<void>;
  /**
   * Remove a workspace the user lost access to from the open store: its synced rows, its writes, unsent
   * ones included, and its conflicts. The store core does it with `revokeWorkspace`. Call it for a confirmed
   * withdrawal of access alone; to leave a workspace, {@link dispose} the store. Stop the sync feed first:
   * a batch applied afterwards writes its rows again.
   *
   * It resolves once nothing of the workspace is left in the store, which stays open, and the open
   * subscriptions have been read again. It rejects with
   * {@link RevokeError} when that failed or the store closed first.
   */
  revokeWorkspace(workspaceId: WorkspaceId): Promise<void>;
  /**
   * Supply/refresh the credentials the worker's submit port uses to reach the application's
   * server. `userId` and `workspaceId` must be those the store was booted for
   * ({@link StoreOptions.userId}); a UUID may be spelled in another way. A `setAuth` for another user or
   * workspace is refused: it is reported through {@link onWorkerError} with `context.failure`
   * `'store-owner'` or, when only the workspace differs, `'store-workspace'`, and the core keeps the
   * credentials it had. For another user, {@link dispose} the store and boot a new one.
   */
  setAuth(auth: {
    apiBaseUrl: string;
    token: string | null;
    userId: string; // parse-once-exempt: postMessage wire boundary
    workspaceId: string; // parse-once-exempt: postMessage wire boundary
  }): void;
}

/** Dev/diagnostics role: the redacted inspection snapshot and the trace settings. */
export interface StoreDiagnostics {
  /** Dev-only: pull a redacted inspection snapshot from the worker. */
  inspect(): Promise<InspectionSnapshot>;
  /**
   * The settings this handle's spans use (the `trace` option's buffer as the sink), so code beside
   * the store, such as a sync adapter, records into the same buffer. Absent when the store records
   * nothing, as with `trace: {}` in production (see {@link StoreTraceOptions}).
   */
  readonly trace?: TraceOptions;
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

// Upper bound on waiting for the worker's `closed` ack before terminating it anyway. A `dispose` runs
// behind the requests made before it, so a write or a batch under way is still stored and answered. The
// deadline is generous, so a slow but genuine ack is still waited for.
const DESTROY_ACK_TIMEOUT_MS = 8000;

// Default upper bound on waiting for `ready`. Far above any plausible boot time, so it trips only
// on a worker that will not answer.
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

/**
 * Throws for an object in `value` that is neither plain nor an array. The browser's copy makes a plain object of
 * a class instance, and the store core, which refuses one, could not tell any more.
 */
function checkPlain(value: unknown, seen: Set<object> = new Set()): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  seen.add(value);
  if (!Array.isArray(value) && !isPlainObject(value)) {
    throw new TypeError('[store] a change holds an object that is not a plain one');
  }
  for (const item of Object.values(value)) checkPlain(item, seen);
}

/** The default of {@link StoreOptions.schedule}. */
export function nextFrame(flush: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush);
  else queueMicrotask(flush);
}

/**
 * Boot the store behind `options.worker` and return its handle. `Table` is the names in the
 * `entities` of the schema the worker boots with, which the page takes as a type only:
 * `createSyncedStore<keyof typeof schema.entities>(…)`. Without it `emit` accepts no table.
 *
 * Rejects with a `RangeError` for a number in `options` that it cannot use.
 */
export function createSyncedStore<Table extends string = never>(
  options: StoreOptions
): Promise<StoreHandle<Table>> {
  const { bootTimeoutMs = BOOT_TIMEOUT_MS, worker } = options;
  const {
    intervalMs = WATCHDOG_INTERVAL_MS,
    missThreshold = WATCHDOG_MISS_THRESHOLD,
    startTimer = defaultStartTimer,
  } = options.watchdog ?? {};
  try {
    checkTimer('bootTimeoutMs', bootTimeoutMs);
    checkTimer('watchdog.intervalMs', intervalMs);
    checkCount('watchdog.missThreshold', missThreshold, 1);
  } catch (error) {
    worker.terminate(); // as every boot that rejects does
    return Promise.reject(error as RangeError);
  }
  const schedule = options.schedule ?? nextFrame;
  const channels = new Map<string, Channel>();
  const setup = traceSetup(options.trace);
  const tracing: TraceOptions | null = setup?.settings ?? null;
  // `inspect()` calls waiting for the core's answer, by request id, oldest first.
  const pendingInspections = new Map<
    string,
    { reject: (error: Error) => void; resolve: (snapshot: InspectionSnapshot) => void }
  >();
  // One-shot `query()` reads still waiting for their first reset, by subscription id: rejected on
  // teardown, or when the core rejects their subscribe.
  const pendingQueries = new Map<string, (error: Error) => void>();
  // `subscribeSyncState` listeners. They share one worker subscription, `syncStateSubId`, open while
  // any of them is subscribed; `latestSyncState` is the last state it delivered.
  const syncStateListeners = new Set<(state: SyncState<unknown>) => void>();
  let syncStateSubId: string | null = null; // parse-once-exempt: worker-protocol sub id
  let latestSyncState: SyncState<unknown> | undefined;
  const warnsBeforeUnload =
    typeof addEventListener === 'function' && options.warnBeforeUnload !== false;
  const guardUnload = createUnloadGuard();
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
  // The writes the worker has not told the outcome of, for the unload guard, each with the id of the last
  // request that was posted: a watchdog miss ends the wait of an `emit()`, and the write is still in the
  // worker's queue.
  const unheard = new Map<string, string>();
  // `revokeWorkspace()` and `revokeProject()` calls waiting for the core's answer, by request
  // id: `answered` resolves one, the `'request'` error naming it rejects it, and `closed` or teardown
  // rejects all. A hung worker leaves them waiting, as it does the syncs: the request is still queued.
  const pendingAnswers = new Map<
    string,
    { reject: (failure: RevokeFailure) => void; resolve: () => void }
  >();
  // `applyChanges` waiters by request id. Each settles on the worker's `synced` ack for its
  // batch, so a resolved applyChanges means "applied", which is what readiness built on it claims.
  // None is left hanging: a failed apply acks with an `error`; a `closed` engine or `dispose()` rejects
  // whatever still waits. A plain `error` event rejects nothing, since a failed sync is reported on its own ack
  // and no other failure drops a queued sync. A hung worker (watchdog miss) leaves them waiting: the
  // batch is still queued and is applied if the worker recovers.
  const pendingSyncs = new Map<string, { reject: (error: Error) => void; resolve: () => void }>();
  // Set when `dispose()` starts: the worker is terminated next, so a later batch is refused rather
  // than posted where no ack can come from.
  let destroyed = false;
  let closing: Promise<void> | undefined;
  let nextId = 0;
  const newRequestId = (): string => `req-${nextId++}`;

  /** Post a request with an id, which its answer names. */
  function post(req: StoreRequest): void {
    worker.postMessage({ requestId: newRequestId(), ...req });
  }

  // Liveness watchdog. Generic app-agnostic seams: `onWatchdogMiss`/`onWorkerError` listeners; the
  // app wires them to its own reaction.
  const watchdogMissListeners = new Set<() => void>();
  const workerErrorListeners = new Set<
    (message: string, context?: Record<string, unknown>) => void
  >();
  let stopWatchdogTimer: (() => void) | null = null;
  let awaitingPong = false;
  let consecutiveMisses = 0;

  function watchdogTick(): void {
    if (awaitingPong) {
      // The ping from the previous tick was never ponged: count it, and only report once the
      // silence is sustained (missThreshold consecutive misses), never on a single late pong.
      consecutiveMisses += 1;
      if (consecutiveMisses >= missThreshold) {
        consecutiveMisses = 0; // re-arm so a still-hung worker re-reports rather than latching once
        rejectPendingEmits('unresponsive');
        tell(watchdogMissListeners);
      }
    }
    awaitingPong = true;
    try {
      worker.postMessage({ kind: 'ping' });
    } catch {
      // A dead/terminated worker may throw on postMessage; that counts as a miss on the next tick.
    }
  }

  /** Post a request, as a span of `boundary` whose context the worker's spans join. */
  function send(boundary: string, req: StoreRequest): void {
    if (tracing === null) post(req);
    else spanSync(tracing, boundary, req.kind, {}, (ctx) => post({ ...req, ...traceField(ctx) }));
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
    if (delta.kind === 'reset') {
      channel.pending = [delta];
      channel.fold = null;
    } else if (delta.kind === 'patch' && last?.kind === 'patch') {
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
        kind: 'patch',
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
  function rejectPendingReads(error: Error): void {
    for (const rejectQuery of pendingQueries.values()) rejectQuery(error);
    pendingQueries.clear();
    for (const waiter of pendingInspections.values()) waiter.reject(error);
    pendingInspections.clear();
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
      post({ kind: 'unsubscribeSyncState', subscriptionId });
      // It can arrive before the one for the shared subscription, and whoever reads nothing pending
      // may leave the page at once.
      if (syncStateSubId !== null) {
        latestSyncState = state;
        updateUnloadGuard();
      }
      read.resolve(state);
    } else if (subscriptionId === syncStateSubId) {
      latestSyncState = state;
      updateUnloadGuard(); // first, since a listener may leave the page once nothing is pending
      tell(syncStateListeners, state);
    }
  }

  /** Keeps the sync state subscribed for the unload guard, which `deliverSyncState` updates by itself. */
  const followForGuard = (): void => {};

  /** The browser asks before the page unloads while the worker or the server has yet to answer a write. */
  function updateUnloadGuard(): void {
    if (!warnsBeforeUnload) return;
    const unanswered = unheard.size + (latestSyncState?.pending ?? 0);
    guardUnload(!destroyed && unanswered > 0);
  }

  function subscribeSyncState(listener: (state: SyncState<unknown>) => void): Unsubscribe {
    if (destroyed) return () => {};
    const stop = (): void => {
      if (!syncStateListeners.delete(listener) || syncStateListeners.size > 0) return;
      if (syncStateSubId === null) return;
      post({ kind: 'unsubscribeSyncState', subscriptionId: syncStateSubId });
      syncStateSubId = null;
      latestSyncState = undefined;
    };
    syncStateListeners.add(listener);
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
      listener(latestSyncState);
    }
    return stop;
  }

  // The store closed: no state will be delivered, and there is no subscription left to end.
  function stopSyncState(): void {
    syncStateListeners.clear();
    syncStateSubId = null;
    latestSyncState = undefined;
    updateUnloadGuard();
  }

  function settleEmit(
    intentId: string, // parse-once-exempt: postMessage wire boundary
    error: Error | undefined
  ): void {
    if (!(error instanceof EmitError && error.failure === 'unresponsive')) unheard.delete(intentId);
    updateUnloadGuard();
    const waiter = pendingEmits.get(intentId);
    if (!waiter) return;
    pendingEmits.delete(intentId);
    if (error === undefined) waiter.resolve();
    else waiter.reject(error);
  }

  function rejectPendingEmits(failure: EmitFailure): void {
    for (const intentId of pendingEmits.keys()) {
      settleEmit(intentId, new EmitError(intentId, failure));
    }
  }

  /** Post `req` and wait for its `answered`. */
  function ask(
    req: Extract<StoreRequest, { kind: 'revokeWorkspace' | 'revokeProject' }>
  ): Promise<void> {
    if (destroyed) return Promise.reject(new RevokeError('closed'));
    const requestId = newRequestId();
    const { promise, reject, resolve } = Promise.withResolvers<void>();
    pendingAnswers.set(requestId, {
      reject: (failure) => reject(new RevokeError(failure)),
      resolve,
    });
    try {
      send('store', { ...req, requestId });
    } catch (error) {
      pendingAnswers.delete(requestId); // it never reached the worker, so no answer will come
      throw error;
    }
    return promise;
  }

  function settleAnswer(
    requestId: string, // parse-once-exempt: worker-protocol request id
    failure: RevokeFailure | undefined
  ): void {
    const waiter = pendingAnswers.get(requestId);
    if (!waiter) return;
    pendingAnswers.delete(requestId);
    if (failure === undefined) {
      // What waits for a frame was read before the revocation: no subscriber may get it after the promise.
      tell(new Set([...channels.keys()].map((id) => () => flush(id))));
      waiter.resolve();
    } else waiter.reject(failure);
  }

  // The `inspect()` an event answers: the oldest one waiting when it names none, since a worker that
  // does not name requests answers them in order.
  function takeInspection(id: string | undefined) {
    const answered = id ?? pendingInspections.keys().next().value;
    if (answered === undefined) return undefined;
    const waiter = pendingInspections.get(answered);
    pendingInspections.delete(answered);
    return waiter;
  }

  // A request the store core rejected: settle the call that waits on it. A revocation and
  // an `inspect()` by the request id, an emit by its intent id and a read by its subscription id. A sync
  // has its own `synced`.
  function settleRejectedRequest(
    requestId: string | undefined, // parse-once-exempt: worker-protocol request id
    context: Record<string, unknown>
  ): void {
    const { intentId, request, subscriptionId } = context;
    if (request === 'revokeWorkspace' || request === 'revokeProject') {
      if (requestId !== undefined) settleAnswer(requestId, 'not-deleted');
    } else if (request === 'emit' && typeof intentId === 'string') {
      // An earlier `emit` of the id, which had no answer in time: the one made again since may be stored yet.
      if (requestId !== undefined && requestId !== unheard.get(intentId)) return;
      settleEmit(intentId, new EmitError(intentId, 'not-stored'));
    } else if (request === 'inspect') {
      takeInspection(requestId)?.reject(new Error('[store] the store core failed to inspect'));
    } else if (request === 'subscribe' && typeof subscriptionId === 'string') {
      const rejectQuery = pendingQueries.get(subscriptionId);
      if (rejectQuery === undefined) return;
      pendingQueries.delete(subscriptionId);
      channels.delete(subscriptionId);
      post({ kind: 'unsubscribe', subscriptionId });
      rejectQuery(new Error('[store] the store core failed to answer the read'));
    } else if (request === 'subscribeSyncState' && typeof subscriptionId === 'string') {
      const read = pendingSyncStateReads.get(subscriptionId);
      if (read === undefined) return;
      pendingSyncStateReads.delete(subscriptionId);
      post({ kind: 'unsubscribeSyncState', subscriptionId });
      read.reject(new Error('[store] the store core failed to answer the read'));
    }
  }

  /** Settle the call `event` answers, when it answers one. */
  function settle(event: StoreEvent): void {
    if (event.kind === 'synced') settleSync(event.requestId, event.error);
    else if (event.kind === 'emitted') settleEmit(event.intentId, undefined);
    else if (event.kind === 'answered') settleAnswer(event.requestId, undefined);
    else if (event.kind === 'error' && event.context?.['failure'] === REQUEST_FAILURE) {
      settleRejectedRequest(event.requestId, event.context);
    }
  }

  // With tracing on, the boot span runs from the post to `ready`, and the worker's boot phases
  // (`ready.timing`, from `createBootTimer`) become its children.
  const booted = tracing === null ? null : Promise.withResolvers<BootTiming>();

  return new Promise<StoreHandle<Table>>((resolve, reject) => {
    let isBooting = true;
    // The caller gets no handle to close the store with.
    const failBoot = (error: unknown): void => {
      if (!isBooting) return;
      isBooting = false;
      clearTimeout(bootTimer);
      worker.onerror = null;
      worker.onmessage = null;
      worker.terminate();
      booted?.reject(error);
      reject(error);
    };
    const bootTimer = setTimeout(
      () => failBoot(new Error('[store] the worker did not report ready in time')),
      bootTimeoutMs
    );
    (bootTimer as unknown as { unref?: () => void }).unref?.();
    worker.onerror = (event) =>
      failBoot(new Error('[store] the worker failed to start', { cause: event }));
    worker.onmessage = (e) => {
      const event = e.data;
      const parent = tracing === null ? undefined : traceParent(event);
      if (event.kind === 'ready') {
        isBooting = false;
        clearTimeout(bootTimer);
        worker.onerror = null;
        booted?.resolve(event.timing);
        stopWatchdogTimer ??= startTimer(watchdogTick, intervalMs);
        resolve(makeHandle());
      } else if (event.kind === 'pong') {
        // Liveness ack: the worker's message loop is alive, so reset the miss counter.
        awaitingPong = false;
        consecutiveMisses = 0;
      } else if (event.kind === 'delta') {
        // Without rows it names writes its window already shows.
        if (event.delta === undefined) return;
        enqueue(event.subscriptionId, event.delta, parent);
      } else if (event.kind === 'inspection') {
        takeInspection(event.requestId)?.resolve(event.snapshot);
      } else if (event.kind === 'syncState') {
        deliverSyncState(event.subscriptionId, event.state);
      } else if (event.kind === 'synced' && tracing !== null && parent !== undefined) {
        // As a child of the worker span it names.
        spanSync(tracing, 'sync', 'ack', {}, () => settle(event), { parent });
      } else if (event.kind !== 'error') {
        settle(event);
      } else {
        // An error while the boot is pending fails it. Every one is logged, to keep
        // worker-side failures (such as a sync-apply failure that leaves the store empty) visible.
        // Subscription-level routing stays out of the read seam.
        console.error('[store] worker error:', event.message);
        settle(event);
        // Also fan the message out to the generic worker-error listeners: for a post-boot error
        // this listener seam is the only way a consumer observes it.
        tell(workerErrorListeners, event.message, event.context);
        if (isBooting) {
          // Every message is fixed, except that of a mistake in the schema.
          const own = [
            new ClientSchemaError(event.message),
            new WasmBlockedError(),
            new WasmDownloadError(event.context?.['file'] as string | undefined),
          ].find((error) => error.failure === event.context?.['failure']);
          failBoot(own ?? new Error(event.message));
        }
      }
    };
    const bootRequest = {
      kind: 'boot',
      userId: options.userId,
      workspaceId: options.workspaceId,
    } as const;
    if (tracing === null || booted === null) {
      post(bootRequest);
    } else {
      traced(
        'boot',
        'store',
        {},
        tracing.sink,
        async (ctx) => {
          post({ ...bootRequest, ...traceField(ctx) });
          await recordBootPhases(tracing, await booted.promise, ctx);
        },
        spanOptions(tracing)
      ).catch(failBoot);
    }
  });

  function makeHandle(): StoreHandle<Table> {
    return {
      ...(tracing === null ? {} : { trace: tracing }),
      source<Params, Row>(name: string): ProjectionSource<Params, Row> {
        // The live subscriptions, oldest first. `setWindow` is for the newest one still open.
        const liveSubIds: string[] = []; // parse-once-exempt: worker-protocol sub ids, re-branded in worker
        // The window `setWindow` asked for since the last frame, posted once at the next frame: a
        // scroll asks for a window per row boundary, and only the latest one is worth a query.
        let requestedWindow: Extract<StoreRequest, { kind: 'setWindow' }> | null = null;
        const postWindow = (): void => {
          const requested = requestedWindow;
          requestedWindow = null;
          // Dropped when its subscription closed or another live one replaced it meanwhile.
          if (requested === null || destroyed || requested.subscriptionId !== liveSubIds.at(-1)) {
            return;
          }
          post(requested);
        };
        // Opens worker subscription `id` without touching `liveSubIds`, so a one-shot `query()`
        // never takes the live subscription's `setWindow` slot.
        const open = (
          id: string,
          params: Params,
          onFrame: (deltas: ReadonlyArray<ProjectionDelta<Row>>) => void,
          // Set for a one-shot read: the context its subscribe carries.
          carrier?: TraceCarrier
        ): Unsubscribe => {
          const subscribe = (trace: TraceCarrier): void =>
            post({ kind: 'subscribe', subscriptionId: id, projection: name, params, ...trace });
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
          try {
            if (carrier !== undefined || tracing === null) subscribe(carrier ?? {});
            else spanSync(tracing, 'store', 'subscribe', {}, (ctx) => subscribe(traceField(ctx)));
          } catch (error) {
            channels.delete(id); // it never reached the worker, so no delta will come
            throw error;
          }
          return () => {
            channels.delete(id);
            post({ kind: 'unsubscribe', subscriptionId: id });
          };
        };
        const live = (
          params: Params,
          onFrame: (deltas: ReadonlyArray<ProjectionDelta<Row>>) => void
        ): Unsubscribe => {
          const id = `sub-${nextId++}`;
          const off = open(id, params, onFrame);
          liveSubIds.push(id);
          return () => {
            const at = liveSubIds.indexOf(id);
            if (at !== -1) liveSubIds.splice(at, 1);
            off();
          };
        };
        return {
          async query(params: Params): Promise<ProjectionResult<Row>> {
            // One-shot read: subscribe, capture the first reset, unsubscribe.
            if (destroyed) throw new Error('[store] query called after dispose');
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
                      const reset = deltas.find((delta) => delta.kind === 'reset');
                      if (reset === undefined) return;
                      pendingQueries.delete(id);
                      // Closed by id: a worker may answer inside the post, before `open` returns.
                      channels.delete(id);
                      post({ kind: 'unsubscribe', subscriptionId: id });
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
            let isOpen = true;
            const off = live(params, (deltas) => {
              for (const delta of deltas) if (isOpen) onChange(delta); // it may end inside `onChange`
            });
            return () => {
              isOpen = false;
              off();
            };
          },
          subscribeFrames: live,
          setWindow(start, end) {
            const subscriptionId = liveSubIds.at(-1);
            if (subscriptionId === undefined) return;
            const scheduled = requestedWindow !== null;
            requestedWindow = { kind: 'setWindow', subscriptionId, start, end };
            if (!scheduled) schedule(postWindow);
          },
        };
      },
      async applyChanges(table, changes) {
        if (destroyed) throw new Error('[store] applyChanges called after dispose');
        const requestId = newRequestId();
        const { promise, reject, resolve } = Promise.withResolvers<void>();
        pendingSyncs.set(requestId, { reject, resolve });
        const send = (carrier: TraceCarrier): void => {
          try {
            post({ kind: 'sync', requestId, table, changes, ...carrier });
          } catch (error) {
            pendingSyncs.delete(requestId); // it never reached the worker, so no ack will come
            throw error;
          }
        };
        if (tracing === null) {
          send({});
          return promise;
        }
        // The span runs from the post to the ack.
        return traced(
          'sync',
          'send',
          { changes: changes.length },
          tracing.sink,
          (ctx) => {
            send(traceField(ctx));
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
        const requestId = newRequestId();
        const earlier = unheard.get(spec.id);
        pendingEmits.set(spec.id, { promise, reject, resolve });
        unheard.set(spec.id, requestId);
        try {
          checkPlain(spec.change);
          // From the first write on. Listening twice is listening once.
          if (warnsBeforeUnload) subscribeSyncState(followForGuard);
          send('intent', { kind: 'emit', requestId, spec });
          updateUnloadGuard();
        } catch (error) {
          // It never reached the worker, so no answer will come, and the next emit of the id must be
          // posted rather than joined to this one.
          settleEmit(spec.id, new EmitError(spec.id, 'not-stored', { cause: error }));
          // An earlier request with the id, which had no answer in time, did reach it and may be stored yet.
          if (earlier !== undefined) {
            unheard.set(spec.id, earlier);
            updateUnloadGuard();
          }
        }
        return promise;
      },
      flush() {
        send('store', { kind: 'flush' });
      },
      inspect() {
        if (destroyed) return Promise.reject(new Error('[store] inspect called after dispose'));
        const requestId = newRequestId();
        return new Promise<InspectionSnapshot>((res, rej) => {
          pendingInspections.set(requestId, {
            // With the spans of the page. A core in its realm may share the buffer, and have them already.
            resolve: (snapshot) => {
              const all = [...snapshot.traces, ...(setup?.buffer.all() ?? [])];
              const traces = new Map(all.map((it) => [JSON.stringify(it), it]));
              res({ ...snapshot, traces: [...traces.values()].sort((a, b) => a.t - b.t) });
            },
            reject: rej,
          });
          try {
            post({ kind: 'inspect', requestId });
          } catch (error) {
            // Left waiting, it could take a snapshot meant for the next call.
            pendingInspections.delete(requestId);
            throw error; // rejects this call
          }
        });
      },
      onWatchdogMiss(listener) {
        watchdogMissListeners.add(listener);
        return () => watchdogMissListeners.delete(listener);
      },
      onWorkerError(listener) {
        workerErrorListeners.add(listener);
        return () => workerErrorListeners.delete(listener);
      },
      clearConflict(intentId) {
        send('store', { kind: 'clearConflict', intentId });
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
      // Type-erased seam, as for a source's rows: the state crosses the worker boundary untyped.
      subscribeSyncState: <V>(listener: (state: SyncState<V>) => void) =>
        subscribeSyncState(listener as (state: SyncState<unknown>) => void),
      syncState<V>(): Promise<SyncState<V>> {
        if (destroyed) return Promise.reject(new Error('[store] syncState called after dispose'));
        const { promise, reject, resolve } = Promise.withResolvers<SyncState<V>>();
        const subscriptionId = `sub-${nextId++}`;
        pendingSyncStateReads.set(subscriptionId, {
          reject,
          resolve: resolve as (state: SyncState<unknown>) => void,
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
      revokeWorkspace: (workspaceId) => ask({ kind: 'revokeWorkspace', scope: { workspaceId } }),
      revokeProject: (projectId) => ask({ kind: 'revokeProject', scope: { projectId } }),
      dispose: () => (closing ??= shutDown()),
    };
  }

  /** Ask the worker to close, wait for its `closed` ack, then terminate it. */
  async function shutDown(): Promise<void> {
    destroyed = true;
    // Stop pinging before `worker.onmessage` is repurposed for the handshake below: no more pongs
    // will be read, so the watchdog must not keep counting them as misses.
    stopWatchdogTimer?.();
    channels.clear();
    stopSyncState();
    // `channels` is gone, so no pending read can be answered now.
    rejectPendingReads(new Error('[store] disposed before the read was answered'));
    // Graceful teardown: ask the worker to close its PGlite engine and wait for the `closed` ack
    // before terminating. What was queued ahead of the request is then still handled. A timeout falls
    // back to terminate so this never hangs on a wedged worker.
    const { promise: acked, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, DESTROY_ACK_TIMEOUT_MS);
    worker.onmessage = (e) => {
      const event = e.data;
      // A sync, an emit or a revocation queued ahead of the request is still handled, and answered,
      // before `closed`.
      if (event.kind === 'closed') resolve();
      else settle(event);
    };
    post({ kind: 'dispose' });
    await acked;
    clearTimeout(timer);
    // A batch or a write not answered by now never will be: the worker is terminated next.
    for (const requestId of pendingSyncs.keys()) {
      settleSync(requestId, '[store] disposed before the batch was applied');
    }
    rejectPendingEmits('closed');
    for (const requestId of pendingAnswers.keys()) settleAnswer(requestId, 'closed');
    worker.terminate();
  }
}
