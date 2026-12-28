// The worker<->main message protocol. ProjectionDelta comes from @statebloom/boundaries (the
// engine-agnostic boundary); these add lifecycle, per-subscription requests, sync, and eviction
// control. Params and rows are type-erased (`unknown`) at the postMessage boundary; the typed seam
// is the client's `source<Params, Row>(name)` and the registry's `get`/`register`.
//
// Each message type is inferred from its Zod schema, so a receiver that parses with the schema and
// a sender that builds against the type share one definition. Every field is checked except
// subscription params, which are opaque, and the nested payloads (a delta, a sync's changes, an
// intent's change overlay, a boot timing, an inspection snapshot, a sync state's lists): those are
// checked to be an object or an array and passed on as they are, so a parse neither walks nor
// copies a large batch row by row.
//
// The package's schemas use `zod/mini` because `zod` tests whether it may use `eval` when an object
// schema is built, which a strict Content-Security-Policy reports as a violation.
import * as z from 'zod/mini';
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import type { ProjectionDelta } from '@statebloom/boundaries';
import type { BootTiming } from './boot.js';
import type { InspectionSnapshot } from './inspect.js';
import type { IntentRetrying, SurfacedReject } from './intent/coordinator.js';
import type { RowChange } from './sync/sync-source.js';

/**
 * An `onmessage` handler that reads only `data`. It is taken from a method signature because
 * TypeScript compares those parameters both ways: a platform `Worker` or `BroadcastChannel`, whose
 * handler is declared with a whole `MessageEvent`, is then assignable where only `data` is used.
 */
export type MessageHandler<Data> = { handle(e: { data: Data }): void }['handle'];

/** Whether an untrusted value is a JSON object: not null and not an array. Its fields stay unknown. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const record = <T>() => z.custom<T>(isRecord);

const wireNewIntentSchema = z.object({
  auditLabel: z.string(),
  change: record<Record<string, unknown>>(),
  entityId: z.string(), // postMessage wire boundary (re-branded in the worker)
  entityTable: z.string(),
  expectedRevision: z.number(),
  id: z.string(),
  ts: z.number(),
});

/**
 * A new intent in postMessage-wire form: branded ids cross as plain strings and are re-branded in
 * the worker (parse-don't-validate). `change` is the partial column overlay the coordinator applies
 * via optimism-as-join. `Table` narrows `entityTable` on the page; what crosses is any string,
 * which the coordinator checks against the schema.
 */
export type WireNewIntent<Table extends string = string> = z.infer<typeof wireNewIntentSchema> & {
  entityTable: Table;
};

const evictReasonSchema = z.enum(['teardown', 'revoked']);

/**
 * Why an eviction was requested. The store core runs the coordinator's `evictWorkspace` for a
 * `teardown` and `revokeWorkspace` for `revoked`.
 *
 * - `teardown`: the host is releasing this workspace (workspace switch, app dispose). The data is
 *   still the user's: the intent log is kept, unsent writes included, and the next boot of the
 *   workspace sends them. The intent quarantine is kept too. Whether the synced tables are deleted
 *   is the store core's choice. A sibling tab that still has the workspace open must keep its data,
 *   so the leader tab of `createMultiTabRuntime` skips the request while any other tab is attached.
 * - `revoked`: access to the workspace was confirmed withdrawn. Its intent log is deleted, unsent
 *   writes included, and so are the intent quarantine, its synced rows and the tables of earlier
 *   schema versions: the data must not remain readable from any tab, so the leader honours it
 *   regardless of who else is attached. The next boot finishes one that failed or was interrupted once
 *   its record was stored.
 *
 * Both delete rows logically: their bytes stay in the data directory's files. Signing out is
 * neither: `wipe` deletes every table, the intent log and the store's stamps, and removes the directory.
 *
 * Optional on the wire and defaulting to `teardown`, so a consumer that omits it (or hand-builds a
 * `StoreRequest`) gets the behaviour that deletes no write.
 */
export type EvictReason = z.infer<typeof evictReasonSchema>;

const traceCarrierSchema = z.object({ trace: z.exactOptional(z.string()) });

/**
 * Optional trace context a request or event carries across the worker boundary: the output of
 * `encodeTraceContext` (`@statebloom/observe`), naming the span the receiver's work belongs to. It is
 * absent when tracing is off, so an untraced message is byte-identical to one from a build without
 * the field, and a receiver that predates it ignores the extra property. A receiver decodes it with
 * `traceParent` (`trace.ts`): an absent or malformed value yields no parent and never throws. It
 * holds two opaque ids and no user data.
 */
export type TraceCarrier = z.infer<typeof traceCarrierSchema>;

// `requestId`: the id a tab gives a request, and on an event the request it answers. `createStore` sets
// it on every request but `ping`. The core copies it to its answer: the kind of its own that a request
// has (`ready`, the `delta` of a `subscribe` or a `setWindow`, `inspection`, the first `syncState`,
// `emitted`, `synced`, `closed`), or else `answered`. The `error` for a request the core rejected names
// it too. An event that answers no request, such as the `delta` a sync causes, has none. The multi-tab
// leader namespaces it per tab and routes the answer by it. Two answers may lack it: a `closed`, which
// ends every request of the tab, and that of a core that does not copy it, which the leader hands to
// the tab whose request started last; with two in flight that can be the wrong one. A `setWindow` that a
// later one replaced before it started gets no answer, and neither does a `subscribe` whose `unsubscribe`
// arrived before it started. Optional, because a tab or a leader of another version may not send it.
const messageSchema = z.extend(traceCarrierSchema, { requestId: z.exactOptional(z.string()) });

/** One message kind: its own fields plus the optional ones every request and event may carry. */
const message = <Shape extends z.core.$ZodLooseShape>(shape: Shape) =>
  z.extend(messageSchema, shape);

const workspaceIdSchema = z.pipe(z.string(), z.transform(asWorkspaceId));
const projectIdSchema = z.pipe(z.string(), z.transform(asProjectId));

/** Parses a request the main thread posts to the worker, or a follower tab forwards to the leader. */
export const storeRequestSchema = z.discriminatedUnion('kind', [
  // `workspaceId`: the single workspace this store instance serves for its whole lifetime.
  // The host boots one store per workspace and user and tears it down when the active workspace
  // changes, so this is the store's identity, not a query parameter. The write-path coordinator
  // stamps it on every persisted intent and matches it on eviction.
  // `userId`: the user the store belongs to. The core passes it to `bootCoordinator`, which refuses
  // a store stamped with another user or workspace. A multi-tab follower forwards its boot to the leader,
  // which refuses a tab whose user or workspace differs from its own.
  // `takeOver`: the application chose to replace a store of another user. The core passes it to
  // `bootCoordinator`, which drops that store before adopting it; a multi-tab leader serving that
  // user wipes the store (as for `wipe`) instead of refusing the tab, then hands over the lock.
  message({
    dataDir: z.string(),
    kind: z.literal('boot'),
    takeOver: z.exactOptional(z.literal(true)),
    userId: z.string(),
    workspaceId: workspaceIdSchema,
  }),
  message({
    kind: z.literal('subscribe'),
    params: z.unknown(),
    projection: z.string(),
    subscriptionId: z.string(),
  }),
  message({
    end: z.number(),
    kind: z.literal('setWindow'),
    start: z.number(),
    subscriptionId: z.string(),
  }),
  message({ kind: z.literal('unsubscribe'), subscriptionId: z.string() }),
  // With a `requestId`, the core acks the request with a `synced` event once the batch is applied (or
  // failed), so the client's `applyChanges` settles on the commit, not on the post.
  message({
    changes: z.custom<ReadonlyArray<RowChange>>(Array.isArray),
    kind: z.literal('sync'),
    table: z.string(),
  }),
  message({
    kind: z.literal('evict'),
    reason: z.exactOptional(evictReasonSchema),
    scope: z.object({ workspaceId: workspaceIdSchema }),
  }),
  // Project-granular eviction: unlike `evict`, there is no `teardown` variant and no multi-tab
  // skip. A project revocation must clear every tab's copy of that one project's rows regardless of
  // who else has the workspace open. `multitab/leader.ts`'s `route()` only special-cases
  // `req.kind === 'evict'`, so this kind is unconditionally forwarded by construction. The store
  // core runs `evictProject`, which deletes the project's rows, the intents for its entities, unsent
  // writes included, and the conflicts and quarantined intents not known to be another project's.
  message({
    kind: z.literal('evict-project'),
    scope: z.object({ projectId: projectIdSchema }),
  }),
  // Write path: credentials for the worker-hosted coordinator's submit port (and the user its
  // writes are made for), then the command-to-intent emit and the flush of queued intents to the
  // application's server.
  message({
    apiBaseUrl: z.string(),
    kind: z.literal('setAuth'),
    token: z.nullable(z.string()),
    userId: z.string(), // postMessage wire boundary
    workspaceId: z.string(), // postMessage wire boundary
  }),
  message({ kind: z.literal('emit'), spec: wireNewIntentSchema }),
  message({ kind: z.literal('flush') }),
  // Clear a surfaced conflict once the user has decided (overwrite re-emits first, then clears).
  // The intent ids below cross as plain strings and are re-branded via asIntentId.
  message({ intentId: z.string(), kind: z.literal('resolveConflict') }),
  // Durably acknowledge a surfaced plain reject once the UI has shown its notice.
  message({ intentId: z.string(), kind: z.literal('acknowledgeReject') }),
  // The user's choice for a write surfaced as unanswered (the coordinator's `listRejects`, `reason`
  // `'unanswered'`): send it again, or drop it and revert its overlay. The store core calls the
  // coordinator's `retryUnanswered` or `discardUnanswered`.
  message({ intentId: z.string(), kind: z.literal('retryUnanswered') }),
  message({ intentId: z.string(), kind: z.literal('discardUnanswered') }),
  // A tab's read of where the writes stand (the coordinator's `syncState`). The core answers with a
  // `syncState` event naming `subscriptionId` at once, then again after each change (the
  // coordinator's `subscribeSyncState`), until `unsubscribeSyncState` names it. The multi-tab
  // leader namespaces `subscriptionId` per tab as for `subscribe`, and a follower sends its
  // subscriptions to each new leader, which answers them from its own coordinator.
  message({ kind: z.literal('subscribeSyncState'), subscriptionId: z.string() }),
  message({ kind: z.literal('unsubscribeSyncState'), subscriptionId: z.string() }),
  // The application's server confirmed the user's access at the time `at`, on this device's clock. The
  // time is the page's, because a follower may hold the request until there is a leader. It unlocks a
  // store that is past its offline limit (`offline-limit.ts`); a store without a limit only answers it.
  message({ at: z.number(), kind: z.literal('confirmAccess') }),
  // Dev inspection: pull a redacted snapshot.
  message({ kind: z.literal('inspect') }),
  // Graceful teardown: close the PGlite engine and ack `closed` so the main thread can
  // `terminate()` without leaking the handle.
  message({ kind: z.literal('dispose') }),
  // Sign-out: delete the store's data (`wipeStore`), then close the engine and ack `closed`, as
  // for `dispose`. A deletion that fails is reported as an `error` whose `context.failure` is
  // `'wipe'` before the `closed`. The data directory is removed after the core's `closed`, not by
  // the core: by the multi-tab leader, which passes the `closed` on afterwards, or without the
  // multi-tab runtime by the tab's `StoreHandle.wipe`. The multi-tab leader never skips a wipe, and
  // every other tab's store closes after it. `userId` is the user who signs out: a leader or a core
  // that serves another user's store deletes nothing and answers with the owner error. Absent from a
  // tab of a version without it, whose boot alone says whose store it is.
  message({ kind: z.literal('wipe'), userId: z.exactOptional(z.string()) }),
  // Liveness probe: the main thread posts `ping` on a fixed cadence and expects a `pong`
  // back. It is answered at the worker's message-loop top (in the multi-tab runtime), not routed
  // through the serialized store-core queue, so a busy-but-alive worker still pongs promptly while
  // a hung or killed worker (blocked event loop) stops ponging and trips the main-thread watchdog.
  // It is a purely local per-tab probe: it never crosses the cross-tab channel.
  message({ kind: z.literal('ping') }),
]);

/** A request the main thread posts to the worker; see {@link TraceCarrier} for the optional `trace`. */
export type StoreRequest = z.infer<typeof storeRequestSchema>;

type BootRequest = Extract<StoreRequest, { kind: 'boot' }>;

/** A `boot` as the page posts it. Without a `dataDir` the multi-tab runtime names the directory. */
export type TabBootRequest = Omit<BootRequest, 'dataDir'> & { dataDir?: string };

/**
 * A message the page posts to its worker. It is a {@link StoreRequest}, except that a `boot` may
 * leave out the `dataDir`: `createMultiTabRuntime` takes it from the registry of stores before the
 * request reaches a store core, whose `boot` always has one.
 */
export type TabRequest = Exclude<StoreRequest, { kind: 'boot' }> | TabBootRequest;

/** Parses an event the worker posts to the main thread, or the leader forwards to a follower tab. */
export const storeEventSchema = z.discriminatedUnion('kind', [
  // `created`: this boot made the store. A core that does not say so is taken to have found one.
  message({
    created: z.exactOptional(z.boolean()),
    kind: z.literal('ready'),
    timing: record<BootTiming>(),
    warm: z.boolean(),
  }),
  // `writes` names, by intent id, the writes stored since the subscription's last event that its query
  // has now read: from here on its window shows what the store makes of them. `delta` is absent when
  // the window did not change, so that such an event only says so. A core that names no writes sends a
  // `delta` alone.
  message({
    delta: z.exactOptional(record<ProjectionDelta<unknown>>()),
    kind: z.literal('delta'),
    subscriptionId: z.string(),
    writes: z.exactOptional(z.array(z.string())),
  }),
  message({ kind: z.literal('inspection'), snapshot: record<InspectionSnapshot>() }),
  // Answer to a `subscribeSyncState`, at once and after each change: the coordinator's `syncState`.
  message({
    kind: z.literal('syncState'),
    state: z.object({
      pending: z.number(),
      rejects: z.custom<ReadonlyArray<SurfacedReject<unknown>>>(Array.isArray),
      retrying: z.custom<ReadonlyArray<IntentRetrying<unknown>>>(Array.isArray),
    }),
    subscriptionId: z.string(),
  }),
  // `context` attributes an error to the operation that produced it. Eviction uses it, because a
  // failed eviction leaves revoked rows readable, a security-relevant outcome that an anonymous
  // worker error would bury among ordinary faults. Optional and generic: any handler may attribute
  // itself, and consumers that ignore it are unaffected. `context.failure` is `'store-owner'` for a
  // boot or `setAuth` refused because the store belongs to another user (a core reports a
  // `StoreOwnerError` that way), `'store-workspace'` for a boot or `setAuth` refused because the store holds
  // another workspace of its user (a `StoreWorkspaceError`), `'store-wiped'` when another tab wiped the store and `'wipe'` for
  // a failed wipe (`store-owner.ts`), `'schema-downgrade'` for a boot refused because a newer
  // schema version wrote the store (a `SchemaDowngradeError`, `schema-downgrade.ts`),
  // `'wasm-blocked'` for a boot whose engine the worker's Content-Security-Policy blocks (a
  // `WasmBlockedError`, `wasm-blocked.ts`), `'wasm-download'` for one that could not load
  // `pglite.wasm` (a `WasmDownloadError`), `'client-schema'` for a mistake in the application's
  // schema (a `ClientSchemaError`, `client-schema-error.ts`), `'store-registry'` when the registry
  // of stores could not be read or written (`store-registry-error.ts`), and `'request'` when the
  // store core rejected a request, whose kind is `context.request` (`StoreCore.handle`). It is
  // `'projection'` when an open subscription could not be read again after a change: `context.projection`
  // names the projection, `requestId` the `subscribe`, and the page keeps the window it has. It is
  // `'store-locked'` for a request refused because the store is past its offline limit
  // (`store-locked.ts`), with the fields of a `'request'` one.
  message({
    context: z.exactOptional(record<Record<string, unknown>>()),
    kind: z.literal('error'),
    message: z.string(),
  }),
  // Ack for a `dispose` request: the engine is closed and resources are released.
  message({ kind: z.literal('closed') }),
  // Ack for an `emit`: the store core stored the write (its coordinator's `emit` resolved), so it
  // survives a reload. Sent by the core before its `handle` of that `emit` resolves; the tab's
  // `emit()` resolves on it. A write the core did not store is answered with the `'request'`
  // `error` naming the intent instead.
  message({ intentId: z.string(), kind: z.literal('emitted') }),
  // The store core handled a request that has no answer of its own: for an `evict` or an
  // `evict-project`, what it deletes is gone from storage. Sent by the core before its `handle` of that
  // request resolves, except for a `flush`, whose answer may come once the server has replied, and by
  // the multi-tab runtime for a request it does not pass on, such as a `teardown` it skips. A request
  // the core rejected is answered with the `'request'` `error` instead.
  message({ kind: z.literal('answered'), requestId: z.string() }),
  // Sent by a store with an offline limit only: before its `ready`, when it locks and after each
  // `confirmAccess`. The multi-tab leader sends it to every tab it serves. The store has ended every
  // subscription when `locked`; a page asks for its own again once it is not. `until` is when the store
  // locks: a page goes by it too, because the leader may be asleep when this page wakes.
  message({ kind: z.literal('access'), locked: z.boolean(), until: z.number() }),
  // Leadership signal for the multi-tab runtime: the main thread gates sync ingress
  // and write-path auth on it (only the leader tab pulls sync / submits).
  message({ isLeader: z.boolean(), kind: z.literal('role') }),
  // Liveness ack for a `ping`: shows the worker's message loop is still turning. Emitted
  // directly by the multi-tab runtime, never by the store core, so it is not delayed by an
  // in-flight (long-but-legitimate) reprojection pass.
  message({ kind: z.literal('pong') }),
  // Ack for a `sync` that carried a `requestId`, emitted once the core has finished handling
  // it: the batch is applied to the store, and a query handled after it reads the new rows. `error`
  // is set instead when applying failed (the core still reports the failure as an `error` event
  // too). A follower relay acks its in-flight syncs with an `error` when the leader they
  // were forwarded to is replaced, since that leader's ack can no longer arrive.
  message({ error: z.exactOptional(z.string()), kind: z.literal('synced'), requestId: z.string() }),
]);

/**
 * An event the worker posts to the main thread. Its optional `trace` names the worker span that
 * produced it (see {@link TraceCarrier}), so the main thread's handling of a reply joins the trace
 * of the request that caused it.
 */
export type StoreEvent = z.infer<typeof storeEventSchema>;

/**
 * The generic contract of a store core: the message-handling engine a worker (or the multi-tab
 * leader) drives. `createStoreCore` (`store-core.ts`) builds one from an application's schema, tables
 * and projections. An application with other needs writes its own against this contract, and
 * `expectStoreCore` of `@statebloom/testing` checks it. The multi-tab runtime multiplexes a core
 * across tabs without knowing any of that: it speaks only the wire protocol.
 */
export interface StoreCore {
  /**
   * For a worker that drives the core itself. `createMultiTabRuntime` does not call it: it closes
   * the core with a `dispose` (or `wipe`) request to `handle`, which the core answers with `closed`
   * once its engine is closed: after a `wipe` the data directory is removed, which fails while the
   * engine has it open.
   */
  dispose(): Promise<void>;
  /**
   * Handle one request, a `boot` first. The multi-tab leader has two lanes, and calls this for one
   * request of each at a time, in the order they arrived in that lane:
   *
   * - `sync` and `flush` are in the sync's lane;
   * - `boot`, `evict`, `evict-project`, `setAuth`, `dispose` and `wipe` are handled alone, with no other
   *   call under way;
   * - every other request is in the user's lane, and may be handled while a `sync` or a `flush` is.
   *
   * So a write can be handled before a batch that arrived first, and during it, but not across a request
   * that is handled alone. A `flush` starts after every write that arrived before it. A core that cannot
   * do two things at once has to queue them itself; the order in which it then runs them is as good.
   *
   * `betweenChunks` is for a `sync` that the core stores in several transactions: await it before each
   * one after the first. It resolves when no user request is waiting, or after a fixed number of them
   * (`multitab/lanes.ts`), so that neither side starves the other. `ChunkedSyncSink.applyChanges` takes it as it
   * is. A core that stores a batch in one transaction ignores it, and a write then waits for the batch.
   * It is absent when no leader drives the core.
   *
   * Every request with a `requestId` is answered, before this call resolves, with an event that
   * carries the same `requestId`:
   *
   * - `boot`: `ready`.
   * - `subscribe`: the `delta` that holds the whole window, a `reset`. Later deltas of the
   *   subscription are relative to the one before, and have no `requestId`.
   * - `setWindow`: the `delta` it causes, or `answered` when the window did not change.
   * - `emit`: `{ kind: 'emitted', intentId }`, once the coordinator's `emit` resolved. It is sent for a
   *   request without a `requestId` too.
   * - `sync`: `synced`, once a query reads the whole batch, so after its last chunk.
   * - `inspect`: `inspection`.
   * - `subscribeSyncState`: a `syncState`, then one more after each change until the
   *   `unsubscribeSyncState` of its id: `createSyncStateFeed` does both from the core's coordinator.
   * - `dispose` and `wipe`: `closed`, once the engine is closed. Nothing is sent after it.
   * - any other: `answered`. For an `evict` or an `evict-project`, once `revokeWorkspace`,
   *   `evictProject` or the coordinator's `evictWorkspace` resolved. For a `flush` the call may resolve
   *   at once, so that a slow server does not hold up the requests behind it, and the answer follows.
   *   A core without an offline limit does nothing else for a `confirmAccess`.
   *
   * A core with an offline limit (`createOfflineLimit`) sends an `access` event before `ready`, when the
   * store locks and after each `confirmAccess`. While it is locked it sends no `delta`, `syncState` or
   * `inspection`, submits no write, and rejects these requests with a `StoreLockedError`: `subscribe`,
   * `subscribeSyncState`, `inspect`, `emit`, `sync`, `resolveConflict`, `acknowledgeReject`,
   * `retryUnanswered` and `discardUnanswered`. The leader reports that with `context.failure`
   * `'store-locked'` in place of `'request'`. It answers the others as always, and a `flush` without
   * sending anything. Every subscription ends when the store locks, and the pages ask again after it.
   *
   * After an `emit`, each open subscription whose query reads the write gets a `delta` that names it in
   * `writes`, once the query has run, without rows when the window is the same. A page made with
   * `createOptimisticStore` applies the write to its rows until then.
   *
   * It may reject, for example when the coordinator's `emit` rejects because the write could not be
   * persisted, or a revocation failed. It then sends no answer. The leader goes on with the next
   * request, and tells the tab that sent this one with an `error` event of fixed text, never the
   * rejection's own message: `requestId` is the request's, `context.failure` is `'request'` and
   * `context.request` the request's kind, with `context.intentId` for an `emit` and
   * `context.subscriptionId` for a `subscribe` or `subscribeSyncState`; the tab's `emit()`, `evict()`,
   * `evictProject()`, `query()`, `syncState()` or `inspect()` waiting on it rejects. A worker that hands
   * requests to a core without the multi-tab runtime reports a rejection to its tab the same way. A
   * `boot` rejected with a `StoreOwnerError`, `SchemaDowngradeError`, `WasmBlockedError`,
   * `WasmDownloadError` or `ClientSchemaError` is answered with that error's message and `failure`, and any other rejected
   * `boot` with `'[store] the store core failed to boot'`. The answer also reaches the tabs waiting
   * on that boot, except that a leader refused for its user or its schema version steps down and
   * the next leader answers them. A rejected `wipe` is answered with an `error` whose
   * `context.failure` is `'wipe'`, followed by a `dispose`. A `sync` with a `requestId` gets a
   * `synced` ack with `error` set, a revocation of a follower tab is sent to the next leader, and a
   * follower tab's `emit` is not acknowledged as handled, so that tab does not replay it to a later
   * leader.
   */
  handle(req: StoreRequest, betweenChunks?: () => Promise<void>): Promise<void>;
}
