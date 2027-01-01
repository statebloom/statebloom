// The default store core: what a store worker runs when the application needs nothing of its own. It
// boots the engine and the write path, answers every `StoreRequest`, and keeps the open subscriptions up
// to date.
//
// When a subscription is read again: the coordinator tells of every step it stored, with the tables it
// changed (`onCommit`), whether a request caused the step or not. So an answer of the server or a delayed
// retry reaches the page as a write does. Each subscription whose projection reads one of the tables is
// then due. A sync batch is stored in chunks, and makes them due once, after its last one. A projection
// over the coordinator also follows its sync state, part of which (a failed attempt, a write listed as
// unanswered) is in no table. So is a write that is queued again after a failed attempt (`onRequeue`).
//
// The due subscriptions are read one after another, outside the request that caused it, each in a task of
// its own. A request that comes in meanwhile waits for one query at most, and a subscription changed again
// before its turn is read once. Closing the store waits for the one query that runs.
//
// Two requests can be handled at once, one of each lane (`lanes.ts`). What a request changed
// is therefore known by the kind of step that was stored, not by which request came last.
//
// `writes` of a `delta`: the ids of the writes stored before its query ran. A write is noted on each
// subscription that reads its table in the step that stores it, and named by the next event.
import { asEntityId, asIntentId, type WorkspaceId } from '@statebloom/core';
import type { ProjectionDelta, ProjectionResult } from '@statebloom/boundaries';
import { answering, requestFailedEvent } from './answer.js';
import { refusalOf, type StoreIdentity } from './auth-refusal.js';
import { createBootTimer } from './boot.js';
import { readTables } from './catalog.js';
import {
  checkDatabase,
  checkProjectionTables,
  compileTables,
  type CoreTables,
  type StoreTable,
  type StoreTables,
} from './core-tables.js';
import { diffWindows } from './delta.js';
import { openEngine, type PgliteEngine } from './engine.js';
import { buildInspectionSnapshot, createIdTags } from './inspect.js';
import { bootCoordinator, createSyncBackSinks, integerIdTables } from './intent/bindings.js';
import {
  attemptLimits,
  internalsOf,
  type Committed,
  type CoordinatorOptions,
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
import { laneOf, nextTask, type Lane } from './lanes.js';
import type { StoreCore, StoreEvent, StoreRequest } from './protocol.js';
import { PROJECTION_FAILURE } from './request-failure.js';
import { revokeProject, revokeWorkspace } from './revoke.js';
import type { ClientSchema } from './schema-loader.js';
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
   * The credentials of the last `setAuth`, for the store's user and workspace; undefined before the first.
   * Throw then, and the write waits for the next `flush`.
   */
  auth(): StoreAuth | undefined;
  readonly userId: string; // parse-once-exempt: the application's opaque user id
  readonly workspaceId: WorkspaceId;
}

/** What {@link createStoreCore} needs of the application. */
export interface StoreCoreOptions<V extends object, Table extends string> extends Pick<
  CoordinatorOptions<V>,
  'onSubmitError' | 'retryAttemptCap' | 'scheduleRetry' | 'submitTimeoutMs'
> {
  /**
   * Opens the engine of a boot. Default: the package's `openEngine`. Give one to open a dump, or to keep
   * the engine for a query of the application's own. The boot fails with `ClientSchemaError`, and changes no
   * row, when the engine holds a write in `statebloom_intents`, a table that lacks a column of the schema, or a table
   * that `tables` does not list.
   */
  openEngine?: () => Promise<PgliteEngine>;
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
  readonly registry: ProjectionRegistry;
  readonly sink: ChunkedSyncSink;
  readonly tables: CoreTables;
}

/** What a step changed: `statebloom_intents` alone when no row an overlay shows can differ. */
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
    case 'revoke':
      return 'both';
    default:
      return undefined;
  }
}

const reads = ({ tables }: RegisteredProjection<never, unknown>, changed: Changed): boolean =>
  tables === undefined || changed === 'all' || tables.some((table) => changed.has(table));

/**
 * The store core of an application, for `runStoreCore`:
 *
 * ```ts
 * const createCore = createStoreCore({ projections, schema, submit, tables });
 * const handle = runStoreCore(createCore, (event) => self.postMessage(event));
 * self.onmessage = (event) => handle(event.data);
 * ```
 *
 * It answers every request as `StoreCore.handle` says, and re-runs the query of an open subscription
 * when a write, an answer of the server, a sync or a revocation changed a table its projection declares
 * in `tables`; a projection that declares none is re-run after every change. `flush` does not hold up the
 * requests behind it, and neither does a large `sync`: its rows are
 * stored in chunks (`SYNC_CHUNK_ROWS`), with the writes and queries of the page between them.
 *
 * Throws a `RangeError` for a `retryAttemptCap` or `submitTimeoutMs` it cannot use.
 */
export function createStoreCore<V extends object, Table extends string>(
  options: StoreCoreOptions<V, Table>
): (emit: (event: StoreEvent) => void) => StoreCore {
  attemptLimits(options); // here, since the coordinator is not made before the boot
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
  let reading: Promise<void> | undefined;
  // The writes `onCommit` has told of whose `emit` request is not answered yet.
  const storedNow = new Set<string>();
  const tagOf = createIdTags({ showRawIds: options.showRawIds === true });

  const isOpen = (it: Subscription): boolean => subscriptions.get(it.req.subscriptionId) === it;

  /** Read `it` and tell the page what changed. Resolves whether there was anything to tell. */
  function read(
    { coordinator, engine }: Opened<V, Table>,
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
      let delta: ProjectionDelta<unknown> | null;
      try {
        next =
          projection.kind === 'coordinator'
            ? projection.project(coordinator as never)
            : await projection.query(engine, params as never, window);
        if (!isOpen(it)) return false;
        delta = diffWindows(it.last, next, (a, b) => projection.rowEq(a, b));
      } catch (error) {
        it.writes.unshift(...writes);
        it.hasFailed = true;
        throw error;
      }
      it.hasFailed = false;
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

  /** Resolves once no subscription is due. */
  async function readDue(store: Opened<V, Table>): Promise<void> {
    if (due.size > 0) reading ??= readEach(store);
    await reading;
  }

  async function readEach(store: Opened<V, Table>): Promise<void> {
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
          ...(it.trace !== undefined && { trace: it.trace }),
        });
      }
      if (due.size > 0) await nextTask(); // a write posted during this query goes ahead of the next
    }
    reading = undefined; // in the same step as the last look at `due`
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
    checkProjectionTables(schema, projections, req.optimistic);
    const registry = createProjectionRegistry();
    for (const projection of projections) registry.register(projection);

    const timer = createBootTimer();
    const engine = await (options.openEngine ?? openEngine)();
    timer.mark('engine-ready');
    const { userId, workspaceId } = req;
    // For a page that applies its own writes, which has to name a row as the coordinator does.
    let numbered: string[] | undefined;
    try {
      const coordinator = await bootCoordinator<V, Table>({
        engine,
        schema,
        submit: options.submit({ auth: () => auth, userId, workspaceId }),
        workspaceId,
        onFlushError: flushFailed,
        ...(options.onSubmitError && { onSubmitError: options.onSubmitError }),
        ...(options.retryAttemptCap !== undefined && { retryAttemptCap: options.retryAttemptCap }),
        ...(options.scheduleRetry && { scheduleRetry: options.scheduleRetry }),
        ...(options.submitTimeoutMs !== undefined && { submitTimeoutMs: options.submitTimeoutMs }),
        ...(tracing && { trace: tracing.settings }),
      });
      const columns = await readTables(engine);
      await checkDatabase(engine, columns, tables);
      if (req.optimistic) numbered = [...integerIdTables(schema.entities, columns)];
      timer.mark('schema-loaded');
      const store: Opened<V, Table> = {
        coordinator,
        engine,
        feed: createSyncStateFeed(coordinator, emit),
        registry,
        sink: createSyncBackSinks(
          createBaseTableSink(engine, tables.sink),
          tables.entities.map((entity) => ({ ...entity, coordinator })),
          coordinator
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
      internalsOf(coordinator).onRequeue(({ table }) => {
        const changed = withIntents([table]);
        refresh(store, (it) => it.kind === 'coordinator' && reads(it, changed));
      });
      if (projections.some((it) => it.kind === 'coordinator')) {
        coordinator.subscribeSyncState(() => refresh(store, (it) => it.kind === 'coordinator'));
      }
      opened = store;
    } catch (error) {
      await engine.close();
      throw error;
    }
    emit({
      kind: 'ready',
      timing: timer.finish(),
      ...(numbered && { integerIdTables: numbered }),
      ...answering(req),
    });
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

  async function close(): Promise<void> {
    const store = opened;
    opened = undefined;
    subscriptions.clear();
    due.clear();
    store?.feed.close();
    await store?.engine.close();
  }

  async function run(
    req: StoreRequest,
    betweenChunks: (() => Promise<void>) | undefined
  ): Promise<void> {
    switch (req.kind) {
      case 'boot':
        await boot(req);
        return;
      case 'ping': // answered by `runStoreCore` where it drives the core
        emit({ kind: 'pong', ...answering(req) });
        return;
      case 'dispose':
        await close();
        emit({ kind: 'closed', ...answering(req) });
        return;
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
        await read(store, it, req);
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
        const { conflictIntentId, entityId, entityTable, id, ...write } = req.spec;
        await store.coordinator.emit({
          // JSON and the coordinator check both: a table the schema does not name is refused.
          ...(write as typeof write & { change: Partial<V> }),
          entityId: asEntityId(entityId),
          entityTable: entityTable as Table,
          id: asIntentId(id),
          ...(conflictIntentId === undefined
            ? {}
            : { conflictIntentId: asIntentId(conflictIntentId) }),
          ...(req.trace === undefined ? {} : { trace: req.trace }),
        });
        // Known already, as for a write the application emits again: no step stored it, but
        // the page waits for an event that names it.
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
      case 'revokeWorkspace': {
        const store = openStore();
        const { coordinator, engine, tables } = store;
        const { workspaceId } = req.scope;
        const { scopedTables } = tables;
        const { schema } = options;
        await revokeWorkspace({ coordinator, engine, schema, scopedTables, workspaceId });
        await readDue(store); // the page has windows without its rows before it has the answer
        break;
      }
      case 'revokeProject': {
        const store = openStore();
        const { coordinator, engine, tables } = store;
        const { projectTables: scopedTables } = tables;
        if (Object.keys(scopedTables).length === 0) {
          throw new Error('[store] no table of the store core has a project rule');
        }
        const { projectId } = req.scope;
        await revokeProject({ coordinator, engine, projectId, scopedTables });
        await readDue(store);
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
      case 'clearConflict':
        await openStore().coordinator.clearConflict(asIntentId(req.intentId));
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
