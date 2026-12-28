// The default store core: what a store worker runs when the application needs nothing of its own. It
// boots the engine and the write path, answers every `StoreRequest`, and keeps the open subscriptions up
// to date.
//
// When a subscription is read again: the coordinator tells of every step it stored, with the tables it
// changed (`onCommit`), whether a request caused the step or not. So an answer of the server or a delayed
// retry reaches the page as a write does. Each subscription whose projection reads one of the tables is
// then due. A sync batch is stored in chunks, and makes them due once, after its last one. A projection
// over the coordinator also follows its sync state, part of which (a failed attempt, a write listed as
// unanswered) is in no table.
//
// The due subscriptions are read one after another, outside the request that caused it. A request that
// comes in meanwhile waits for one query at most, and a subscription changed again before its turn is
// read once. Closing the store waits for the one query that runs.
//
// Two requests can be handled at once, one of each lane (`multitab/lanes.ts`). What a request changed
// is therefore known by the kind of step that was stored, not by which request came last.
//
// Past the offline limit (`offline-limit.ts`) the store ends every subscription and refuses reads and
// writes. A query or a sync-state change that is ready by then is not sent. A `sync` that arrives while the
// store is locked is refused as a write is: nothing is stored for a user whose access is in doubt, and the
// feed, told so, delivers the batch again after `confirmAccess`. One already being stored goes on to its end.
//
// `writes` of a `delta`: the ids of the writes stored before its query ran. A write is noted on each
// subscription that reads its table in the step that stores it, and named by the next event.
import { asEntityId, asIntentId, type WorkspaceId } from '@statebloom/core';
import type { ProjectionResult } from '@statebloom/boundaries';
import { answering, requestFailedEvent } from './answer.js';
import { createBootTimer } from './boot.js';
import {
  checkProjectionTables,
  compileTables,
  type CoreTables,
  type StoreTable,
  type StoreTables,
} from './core-tables.js';
import { diffWindows } from './delta.js';
import { openEngine, type OpenEngineOptions, type PgliteEngine } from './engine.js';
import { buildInspectionSnapshot, createIdTags } from './inspect.js';
import {
  bootCoordinator,
  createSyncBackSinks,
  wipeStore,
  type BootBaseOptions,
} from './intent/bindings.js';
import {
  internalsOf,
  type Committed,
  type IntentSubmitPort,
  type Transition,
  type WritePathCoordinator,
} from './intent/coordinator.js';
import { INTENTS_TABLE } from './intent/table.js';
import {
  createProjectionRegistry,
  type ProjectionRegistry,
  type ProjectionWindow,
  type RegisteredProjection,
} from './projection/registry.js';
import { laneOf, type Lane } from './multitab/lanes.js';
import { createOfflineLimit, type OfflineLimit } from './offline-limit.js';
import type { StoreCore, StoreEvent, StoreRequest } from './protocol.js';
import { PROJECTION_FAILURE } from './request-failure.js';
import { evictProject, revokeWorkspace } from './revoke.js';
import type { ClientSchema } from './schema-loader.js';
import { StoreLockedError } from './store-locked.js';
import { refusalOf, StoreOwnerError, type StoreIdentity } from './store-owner.js';
import { createBaseTableSink } from './sync/base-table-sink.js';
import type { ChunkedSyncSink } from './sync/sync-source.js';
import { createSyncStateFeed, type SyncStateFeed } from './sync-state.js';
import { traceSetup, withTracing, type BeginRequest, type StoreTraceOptions } from './trace.js';

type Request<Kind extends StoreRequest['kind']> = Extract<StoreRequest, { kind: Kind }>;

/** The credentials the page gave with `StoreHandle.setAuth`. */
export type StoreAuth = Pick<Request<'setAuth'>, 'apiBaseUrl' | 'token' | 'userId' | 'workspaceId'>;

/** The store a submit port sends the writes of. */
export interface StoreSession {
  /**
   * The credentials of the last `setAuth`, for the store's user and workspace; undefined before the first. The writes
   * of an earlier session are sent at boot, before any: throw then, and they wait for the next `flush`.
   */
  auth(): StoreAuth | undefined;
  readonly userId: string; // parse-once-exempt: the application's opaque user id
  readonly workspaceId: WorkspaceId;
}

/** What {@link createStoreCore} needs of the application. */
export interface StoreCoreOptions<V extends object, Table extends string> extends Pick<
  BootBaseOptions<V>,
  'onBootReport' | 'onSubmitError' | 'retryAttemptCap' | 'scheduleRetry' | 'submitTimeoutMs'
> {
  /**
   * How long the store may be used without a call of `StoreHandle.confirmAccess`, in ms. Past it the store
   * is locked, in every tab: reads and writes fail with `StoreLockedError`, open subscriptions end with an
   * empty result and nothing is sent, until `confirmAccess` is called. Nothing is deleted. The first boot
   * with the option starts the count. An application that sets it has to call `confirmAccess` whenever its
   * server has confirmed the user's access, or the store locks although the user is online. It is kept to
   * the minute. It is a barrier in the application: the files stay readable. Absent: no limit, and nothing is stored.
   */
  offlineLimitMs?: number;
  /**
   * Opens the engine of a boot. Default: the package's `openEngine`. Give one to open a dump, to keep
   * the engine for a query of the application's own, or to share one between boots in a test.
   */
  openEngine?: (options: OpenEngineOptions) => Promise<PgliteEngine>;
  /**
   * The projections a page may subscribe to, by their `name`. One of `kind` `'coordinator'` is given
   * the store's `WritePathCoordinator` as its state.
   */
  projections: ReadonlyArray<RegisteredProjection<never, unknown>>;
  schema: ClientSchema<Table>;
  /**
   * Show entity ids, audit labels, intent ids and subscription ids in `inspect()` as they are, in place
   * of their tags. For development alone: they can be personal data. Everything else stays redacted.
   */
  showRawIds?: boolean;
  /** Makes the port that sends the writes of a store to the application's server, once per boot. */
  submit: (session: StoreSession) => IntentSubmitPort<V>;
  /**
   * Every table the schema defines, with its columns, its overlay, and how its rows belong to a
   * workspace and a project. What the sync feed writes, what the coordinator adopts and what a
   * revocation deletes are derived from it. A map that does not fit the schema fails the boot with
   * `ClientSchemaError`.
   */
  tables: Readonly<Record<NoInfer<Table>, StoreTable>> & StoreTables;
  /** Trace the requests and the write path; `inspect()` then returns the spans. */
  trace?: StoreTraceOptions;
}

/** One open subscription of a page. */
interface Subscription {
  readonly createdAt: number;
  /** Its last query failed: the page does not have `window` as it is now. */
  hasFailed: boolean;
  /** The window the page has: the next `delta` is relative to it. */
  last: ProjectionResult<unknown> | null;
  lastChangeAt: number | null;
  readonly projection: RegisteredProjection<never, unknown>;
  readonly req: Request<'subscribe'>;
  /** The trace of the request that last made it due. */
  trace: string | undefined;
  /** Its reads run one at a time, so that each is compared with the one before. */
  turn: Promise<unknown>;
  window: ProjectionWindow | undefined;
  /** The writes stored since the last event. */
  writes: string[];
}

/** An open store, from the end of its boot. */
interface Opened<V extends object, Table extends string> extends StoreIdentity {
  readonly coordinator: WritePathCoordinator<V, Table>;
  readonly engine: PgliteEngine;
  readonly feed: SyncStateFeed;
  /** What a projection's `query` is given. */
  readonly projected: PgliteEngine;
  readonly registry: ProjectionRegistry;
  readonly sink: ChunkedSyncSink;
  readonly tables: CoreTables;
}

/** `engine` with a `query` that only reads, so that it does not flush. */
const projectedBy = (engine: PgliteEngine): PgliteEngine => ({
  close: () => engine.close(),
  exec: (sql) => engine.exec(sql),
  query: (sql, params) => engine.read(sql, params),
  read: (sql, params) => engine.read(sql, params),
  transaction: (fn) => engine.transaction(fn),
});

/** What a step changed: `intents` alone when no row an overlay shows can differ. */
type Changed = ReadonlySet<string> | 'all';
const withIntents = (tables: ReadonlyArray<string>): Changed => new Set([INTENTS_TABLE, ...tables]);
const INTENTS_ONLY = withIntents([]);

function changedBy({ entities, tables }: Committed): Changed {
  if (tables === 'all') return 'all';
  return withIntents([...tables, ...entities.map((it) => it.table)]);
}

/** The lane whose request stores a step of this kind; none for one the coordinator does by itself. */
function laneStoring(transition: Transition): Lane | undefined {
  switch (transition) {
    case 'dismiss':
    case 'emit':
      return 'user';
    case 'discard':
    case 'evict':
      return 'both';
    default:
      return undefined;
  }
}

const reads = ({ tables }: RegisteredProjection<never, unknown>, changed: Changed): boolean =>
  tables === undefined || changed === 'all' || tables.some((table) => changed.has(table));

/**
 * The store core of an application, for `createMultiTabRuntime`'s `createCore`:
 *
 * ```ts
 * const runtime = createMultiTabRuntime({
 *   createCore: createStoreCore({ projections, schema, submit, tables }),
 *   …
 * });
 * ```
 *
 * It answers every request as `StoreCore.handle` says, and re-runs the query of an open subscription
 * when a write, an answer of the server, a sync or an eviction changed a table its projection declares
 * in `tables`; a projection that declares none is re-run after every change. A teardown keeps the synced
 * rows. `flush` does not hold up the requests behind it, and neither does a large `sync`: its rows are
 * stored in chunks (`SYNC_CHUNK_ROWS`), with the writes and queries of the page between them.
 */
export function createStoreCore<V extends object, Table extends string>(
  options: StoreCoreOptions<V, Table>
): (emit: (event: StoreEvent) => void) => StoreCore {
  const tracing = traceSetup(options.trace);
  if (tracing === null) return (emit) => buildCore(options, tracing, emit, (req) => req);
  return withTracing((emit, begin) => buildCore(options, tracing, emit, begin), tracing.settings);
}

function buildCore<V extends object, Table extends string>(
  options: StoreCoreOptions<V, Table>,
  tracing: ReturnType<typeof traceSetup>,
  emit: (event: StoreEvent) => void,
  begin: BeginRequest
): StoreCore {
  let opened: Opened<V, Table> | undefined;
  let hasBooted = false;
  let auth: StoreAuth | undefined;
  // The request being handled in each lane, whose trace the deltas it causes carry.
  const handling: { [L in Lane]?: StoreRequest | undefined } = {};
  // The tables the chunks of the sync under way have changed.
  let synced: Set<string> | undefined;
  const subscriptions = new Map<string, Subscription>();
  const due = new Set<Subscription>();
  let isReading = false;
  const limit: OfflineLimit | undefined =
    options.offlineLimitMs === undefined
      ? undefined
      : createOfflineLimit({
          limitMs: options.offlineLimitMs,
          onChange({ locked, until }) {
            if (locked) endSubscriptions(opened);
            emit({ kind: 'access', locked, until });
          },
        });
  const isLocked = (): boolean => limit?.isLocked() === true;
  // The writes `onCommit` has told of whose `emit` request is not answered yet.
  const storedNow = new Set<string>();
  const tagOf = createIdTags({ showRawIds: options.showRawIds === true });

  const isOpen = (it: Subscription): boolean => subscriptions.get(it.req.subscriptionId) === it;

  /** Read `it` and tell its tab what changed. Resolves whether there was anything to tell. */
  function read(
    { coordinator, projected }: Opened<V, Table>,
    it: Subscription,
    req?: StoreRequest
  ): Promise<boolean> {
    const run = it.turn.then(async () => {
      if (!isOpen(it)) return false;
      due.delete(it); // a change from here on makes it due again
      const { projection, window } = it;
      const { params, subscriptionId } = it.req;
      const writes = it.writes.splice(0);
      let next: ProjectionResult<unknown>;
      try {
        next =
          projection.kind === 'coordinator'
            ? projection.project(coordinator as never)
            : await projection.query(projected, params as never, window);
      } catch (error) {
        it.writes.unshift(...writes);
        it.hasFailed = true;
        throw error;
      }
      it.hasFailed = false;
      if (isLocked() || !isOpen(it)) return false;
      const delta = diffWindows(it.last, next, (a, b) => projection.rowEq(a, b));
      it.last = next;
      if (delta === null && writes.length === 0) return false;
      if (delta !== null) it.lastChangeAt = Date.now();
      emit({
        kind: 'delta',
        subscriptionId,
        ...(delta === null ? {} : { delta }),
        ...(writes.length === 0 ? {} : { writes }),
        ...(req === undefined ? it.trace !== undefined && { trace: it.trace } : answering(req)),
      });
      return true;
    });
    it.turn = run.catch(() => {});
    return run;
  }

  async function readDue(store: Opened<V, Table>): Promise<void> {
    if (isReading) return;
    isReading = true;
    for (const it of due) {
      try {
        await read(store, it);
      } catch (error) {
        if (!isOpen(it)) continue; // the store closed under the query
        const projection = it.projection.name;
        console.error('[store] the projection %s could not be read again:', projection, error);
        emit({
          kind: 'error',
          message: '[store] an open subscription could not be read again',
          context: { failure: PROJECTION_FAILURE, projection },
          ...answering(it.req),
        });
      }
    }
    isReading = false;
  }

  /**
   * Make every subscription `isStale` selects due, for the request with this `trace`, and note the write
   * `stored` on it.
   */
  function refresh(
    store: Opened<V, Table>,
    isStale: (projection: RegisteredProjection<never, unknown>) => boolean,
    trace?: string,
    stored?: string // parse-once-exempt: an intent id, as the wire has it
  ): void {
    for (const it of subscriptions.values()) {
      if (!isStale(it.projection)) continue;
      if (stored !== undefined) it.writes.push(stored);
      it.trace = trace;
      due.add(it);
    }
    if (due.size > 0) void readDue(store);
  }

  async function boot(req: Request<'boot'>): Promise<void> {
    if (hasBooted) throw new Error('[store] the store core has booted already');
    hasBooted = true;
    const { projections, schema } = options;
    const tables = compileTables(schema, options.tables);
    checkProjectionTables(schema, projections);
    const registry = createProjectionRegistry();
    for (const projection of projections) registry.register(projection);

    const timer = createBootTimer();
    const engine = await (options.openEngine ?? openEngine)({ dataDir: req.dataDir });
    timer.mark('engine-ready');
    const { userId, workspaceId } = req;
    let created = false;
    try {
      const coordinator = await bootCoordinator<V, Table>({
        engine,
        schema,
        submit: options.submit({ auth: () => auth, userId, workspaceId }),
        userId,
        workspaceId,
        onFlushError: flushFailed,
        ...(limit && { offlineLimit: limit }),
        onBootReport(report) {
          created = report.schema?.priorVersion === null; // no schema was ever stamped here
          options.onBootReport?.(report);
        },
        ...(options.onSubmitError && { onSubmitError: options.onSubmitError }),
        ...(options.retryAttemptCap !== undefined && { retryAttemptCap: options.retryAttemptCap }),
        revisionColumns: Object.fromEntries(
          tables.entities.map((it) => [it.overlayTable, it.revisionColumn])
        ),
        ...(options.scheduleRetry && { scheduleRetry: options.scheduleRetry }),
        ...(options.submitTimeoutMs !== undefined && { submitTimeoutMs: options.submitTimeoutMs }),
        ...(req.takeOver && { takeOver: req.takeOver }),
        ...(tracing && { trace: tracing.settings }),
      });
      timer.mark('schema-loaded');
      const store: Opened<V, Table> = {
        coordinator,
        engine,
        feed: createSyncStateFeed(coordinator, (event) => {
          if (!isLocked()) emit(event);
        }),
        projected: projectedBy(engine),
        registry,
        sink: createSyncBackSinks(
          createBaseTableSink(engine, tables.sink),
          tables.entities.map((entity) => ({ ...entity, coordinator }))
        ),
        tables,
        userId,
        workspaceId,
      };
      internalsOf(coordinator).onCommit((committed) => {
        if (committed.transition === 'stage') return; // no query sees it yet
        if (committed.transition === 'sync' && synced !== undefined) {
          for (const table of [...committed.tables, ...committed.entities.map((it) => it.table)]) {
            synced.add(table);
          }
          return;
        }
        const changed = changedBy(committed);
        const lane = laneStoring(committed.transition);
        // A claim turns `queued` into `pending`, which an overlay shows the same way.
        const shown = committed.transition === 'claim' ? INTENTS_ONLY : changed;
        if (committed.write !== undefined) storedNow.add(committed.write);
        refresh(
          store,
          (it) => reads(it, it.kind === 'coordinator' ? changed : shown),
          lane && handling[lane]?.trace,
          committed.write
        );
      });
      if (projections.some((it) => it.kind === 'coordinator')) {
        coordinator.subscribeSyncState(() => refresh(store, (it) => it.kind === 'coordinator'));
      }
      opened = store;
    } catch (error) {
      limit?.close();
      await engine.close(); // the next tab to lead opens the directory
      throw error;
    }
    emit({ kind: 'ready', created, timing: timer.finish(), warm: false, ...answering(req) });
  }

  /** A flush no request waits for failed: its writes stay queued. */
  function flushFailed(error: unknown): void {
    if (opened === undefined) return; // closed under it
    console.error('[store] a flush could not be stored:', error);
    emit(requestFailedEvent({ kind: 'flush' }));
  }

  function openStore(): Opened<V, Table> {
    if (opened === undefined) throw new Error('[store] the store core is not open');
    return opened;
  }

  function endSubscriptions(store: Opened<V, Table> | undefined): void {
    subscriptions.clear();
    due.clear();
    store?.feed.close();
  }

  /** Nothing is told of the store any more. */
  function silence(store: Opened<V, Table> | undefined): void {
    limit?.close();
    endSubscriptions(store);
  }

  /** Refuses what a locked store does not do. */
  function admit(req: StoreRequest): void {
    if (limit === undefined || opened === undefined || !limit.isLocked()) return;
    // A write a follower sends again to a new leader may be stored already, and its tab is told so.
    const isStored =
      req.kind === 'emit' &&
      opened.coordinator.snapshot().intents.some((it) => it.id === req.spec.id);
    if (!isStored) limit.admit(req);
  }

  async function close(): Promise<void> {
    const store = opened;
    opened = undefined;
    silence(store);
    await store?.engine.close();
  }

  async function run(
    req: StoreRequest,
    betweenChunks: (() => Promise<void>) | undefined
  ): Promise<void> {
    admit(req);
    switch (req.kind) {
      case 'boot':
        await boot(req);
        return;
      case 'ping': // answered by the multi-tab runtime where there is one
        emit({ kind: 'pong', ...answering(req) });
        return;
      case 'dispose':
        await close();
        emit({ kind: 'closed', ...answering(req) });
        return;
      case 'wipe': {
        const store = openStore();
        if (req.userId !== undefined && req.userId !== store.userId) throw new StoreOwnerError();
        silence(store);
        const { coordinator, engine } = store;
        await wipeStore({ coordinator, engine, schema: options.schema });
        await close();
        emit({ kind: 'closed', ...answering(req) });
        return;
      }
      case 'subscribe': {
        const store = openStore();
        const projection = store.registry.get<never, unknown>(req.projection);
        if (projection === undefined) {
          throw new Error(`[store] no projection is named "${req.projection}"`);
        }
        const it: Subscription = {
          createdAt: Date.now(),
          hasFailed: false,
          last: null,
          lastChangeAt: null,
          projection,
          req,
          trace: undefined,
          turn: Promise.resolve(),
          window: undefined,
          writes: [],
        };
        subscriptions.set(req.subscriptionId, it);
        // Left open when it fails, as the page's handle leaves it: the next change reads it again.
        if (!(await read(store, it, req)) && isLocked()) throw new StoreLockedError();
        return;
      }
      case 'setWindow': {
        const store = openStore();
        const it = subscriptions.get(req.subscriptionId);
        const { end, start } = req;
        const isShown = it?.window?.start === start && it.window.end === end && !it.hasFailed;
        if (it !== undefined && !isShown) {
          it.window = { end, start };
          if (await read(store, it, req)) return;
        }
        break;
      }
      case 'unsubscribe': {
        const it = subscriptions.get(req.subscriptionId);
        if (it !== undefined) due.delete(it);
        subscriptions.delete(req.subscriptionId);
        break;
      }
      case 'emit': {
        const store = openStore();
        const { entityId, entityTable, id, ...write } = req.spec;
        await store.coordinator.emit({
          // JSON and the coordinator check both: a table the schema does not name is refused.
          ...(write as typeof write & { change: Partial<V> }),
          entityId: asEntityId(entityId),
          entityTable: entityTable as Table,
          id: asIntentId(id),
          ...(req.trace === undefined ? {} : { trace: req.trace }),
        });
        // Known already, as for a write a follower sends again to a new leader: no step stored it, but
        // its tab waits for an event that names it.
        if (!storedNow.delete(id)) {
          refresh(store, (it) => reads(it, withIntents([entityTable])), req.trace, id);
        }
        emit({ kind: 'emitted', intentId: id, ...answering(req) });
        return;
      }
      case 'sync': {
        const store = openStore();
        const { changes, table } = req;
        const takesWrites = Object.hasOwn(options.schema.entities, table);
        const changed = new Set(takesWrites ? [] : [table]);
        synced = changed;
        try {
          await store.sink.applyChanges(table, changes, betweenChunks);
        } finally {
          synced = undefined;
          // The chunks before one that failed are stored too.
          if (changes.length > 0 && changed.size > 0 && opened === store) {
            if (takesWrites) changed.add(INTENTS_TABLE);
            refresh(store, (it) => reads(it, changed), req.trace);
          }
        }
        if (req.requestId !== undefined) emit({ kind: 'synced', requestId: req.requestId });
        return;
      }
      case 'flush':
        // Not awaited: it waits for the server, and the requests behind this one do not.
        void openStore()
          .coordinator.flush()
          .then(
            () => {
              if (opened !== undefined) answered(req);
            },
            (error: unknown) => {
              if (opened === undefined) return; // closed under it
              console.error('[store] a flush could not be stored:', error);
              emit(requestFailedEvent(req));
            }
          );
        return;
      case 'evict': {
        const { coordinator, engine, tables } = openStore();
        const { workspaceId } = req.scope;
        if (req.reason === 'revoked') {
          const { scopedTables } = tables;
          const { schema } = options;
          await revokeWorkspace({ coordinator, engine, schema, scopedTables, workspaceId });
        } else await coordinator.evictWorkspace(workspaceId);
        break;
      }
      case 'evict-project': {
        const { coordinator, engine, tables } = openStore();
        const { projectTables: scopedTables } = tables;
        if (Object.keys(scopedTables).length === 0) {
          throw new Error('[store] no table of the store core has a project rule');
        }
        const { projectId } = req.scope;
        await evictProject({ coordinator, engine, projectId, scopedTables });
        break;
      }
      case 'setAuth': {
        const { apiBaseUrl, token, userId, workspaceId } = req;
        const refusal = refusalOf(req, openStore());
        if (refusal !== undefined) {
          emit({ ...refusal, ...answering(req) });
          return;
        }
        auth = { apiBaseUrl, token, userId, workspaceId };
        break;
      }
      case 'confirmAccess': {
        const store = openStore();
        if (limit === undefined) break;
        const wasLocked = limit.isLocked();
        await limit.confirm(req.at);
        if (limit.isLocked()) throw new StoreLockedError();
        // The boot's own flush, and those asked for meanwhile, sent nothing.
        if (wasLocked) void store.coordinator.flush().catch(flushFailed);
        break;
      }
      case 'resolveConflict':
        await openStore().coordinator.resolveConflict(asIntentId(req.intentId));
        break;
      case 'acknowledgeReject':
        await openStore().coordinator.acknowledgeReject(asIntentId(req.intentId));
        break;
      case 'retryUnanswered':
        openStore().coordinator.retryUnanswered(asIntentId(req.intentId));
        break;
      case 'discardUnanswered':
        await openStore().coordinator.discardUnanswered(asIntentId(req.intentId));
        break;
      case 'subscribeSyncState':
        openStore().feed.handle(req);
        return;
      case 'unsubscribeSyncState':
        openStore().feed.handle(req);
        break;
      case 'inspect': {
        const { coordinator } = openStore();
        const open = [...subscriptions.values()].map((it) => ({
          count: it.last?.count ?? null,
          createdAt: it.createdAt,
          lastChangeAt: it.lastChangeAt,
          params: it.req.params,
          projection: it.projection.name,
          subscriptionId: it.req.subscriptionId,
        }));
        const traces = tracing?.buffer.all() ?? [];
        const snapshot = buildInspectionSnapshot(coordinator.snapshot(), open, traces, tagOf);
        emit({ kind: 'inspection', snapshot, ...answering(req) });
        return;
      }
      default:
        throw new Error(`[store] unknown request: ${(req satisfies never as StoreRequest).kind}`);
    }
    answered(req);
  }

  /** Answers a request that has no answer of its own. */
  function answered({ requestId }: StoreRequest): void {
    if (requestId !== undefined) emit({ kind: 'answered', requestId });
  }

  return {
    dispose: close,
    async handle(given, betweenChunks) {
      const req = begin(given);
      const lane = laneOf(req.kind);
      handling[lane] = req;
      try {
        await run(req, betweenChunks);
      } finally {
        handling[lane] = undefined;
      }
    },
  };
}
