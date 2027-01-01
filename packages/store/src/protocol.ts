// The worker<->main message protocol. ProjectionDelta comes from @statebloom/boundaries (the
// engine-agnostic boundary); these add lifecycle, per-subscription requests, sync, and revocation
// control. Params and rows are type-erased (`unknown`) at the postMessage boundary; the typed seam
// is the client's `source<Params, Row>(name)` and the registry's `get`/`register`.
import type { ProjectId, WorkspaceId } from '@statebloom/core';
import type { IntentOp, ProjectionDelta } from '@statebloom/boundaries';
import type { BootTiming } from './boot.js';
import type { InspectionSnapshot } from './inspect.js';
import type { IntentRetrying, SurfacedReject } from './intent/coordinator.js';
import type { IntentConflict } from './intent/machine.js';
import type { RowChange } from './sync/sync-source.js';

/**
 * An `onmessage` handler that reads only `data`. It is taken from a method signature because
 * TypeScript compares those parameters both ways: a platform `Worker`, whose
 * handler is declared with a whole `MessageEvent`, is then assignable where only `data` is used.
 */
export type MessageHandler<Data> = { handle(e: { data: Data }): void }['handle'];

/** Whether an untrusted value is a JSON object: not null and not an array. Its fields stay unknown. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An id as it crosses `postMessage`: a plain string, branded again in the worker where it is used. */
type WireId = string;

/**
 * A new intent in postMessage-wire form: branded ids cross as plain strings and are re-branded in
 * the worker (parse-don't-validate). `change` is the partial column overlay the coordinator applies
 * via optimism-as-join. `Table` narrows `entityTable` on the page; what crosses is any string,
 * which the coordinator checks against the schema.
 */
export interface WireNewIntent<Table extends string = string> {
  auditLabel: string;
  /** `{}` for a `delete`. */
  change: Record<string, unknown>;
  /** The `intentId` of the listed conflict this write answers, when the user keeps the own change. */
  conflictIntentId?: string; // parse-once-exempt: postMessage wire boundary
  createdAt: number;
  entityId: WireId;
  entityTable: Table;
  /** 0 for a `create`, else the revision of the row the write was made on. */
  expectedRevision: number;
  id: string;
  op: IntentOp;
}

/**
 * Optional trace context a request or event carries across the worker boundary: the output of
 * `encodeTraceContext` (`@statebloom/observe`), naming the span the receiver's work belongs to. It is
 * absent when tracing is off, so an untraced message is byte-identical to one from a build without
 * the field, and a receiver that predates it ignores the extra property. A receiver decodes it with
 * `traceParent` (`trace.ts`): an absent or malformed value yields no parent and never throws. It
 * holds two opaque ids and no user data.
 */
export interface TraceCarrier {
  trace?: string;
}

// `requestId`: the id a page gives a request, and on an event the request it answers. `createSyncedStore` sets
// it on every request but `ping`. The core copies it to its answer: the kind of its own that a request
// has (`ready`, the `delta` of a `subscribe` or a `setWindow`, `inspection`, the first `syncState`,
// `emitted`, `synced`, `closed`), or else `answered`. The `error` for a request the core rejected names
// it too. An event that answers no request, such as the `delta` a sync causes, has none. A `setWindow`
// that a later one replaced before it started gets no answer, and neither does a `subscribe` whose
// `unsubscribe` arrived before it started.
interface Message extends TraceCarrier {
  requestId?: WireId;
}

/** A request the main thread posts to the worker; see {@link TraceCarrier} for the optional `trace`. */
export type StoreRequest = Message &
  // `workspaceId`: the single workspace this store instance serves for its whole lifetime.
  // The host boots one store per workspace and user and tears it down when the active workspace
  // changes, so this is the store's identity, not a query parameter. The write-path coordinator
  // stamps it on every persisted intent and matches it on revocation.
  // `userId`: the user the store belongs to. A `setAuth` of another one is refused.
  // `optimistic`: the projections whose rows a page made with `createOptimisticStore` changes itself, each
  // with the table whose writes it applies. The core refuses the boot when its own differ: the page would
  // go on applying a write that no `delta` names.
  (
    | {
        kind: 'boot';
        optimistic?: ReadonlyArray<{ readonly name: string; readonly table: string }>;
        userId: WireId;
        workspaceId: WorkspaceId;
      }
    | {
        kind: 'subscribe';
        params: unknown;
        projection: string;
        subscriptionId: WireId;
      }
    | {
        end: number;
        kind: 'setWindow';
        start: number;
        subscriptionId: WireId;
      }
    | { kind: 'unsubscribe'; subscriptionId: WireId }
    // With a `requestId`, the core acks the request with a `synced` event once the batch is applied (or
    // failed), so the client's `applyChanges` settles on the commit, not on the post.
    | {
        changes: ReadonlyArray<RowChange>;
        kind: 'sync';
        table: string;
      }
    // Access to the workspace was withdrawn. The store core runs `revokeWorkspace`, which deletes its rows
    // and its intents, unsent writes and conflicts included. The store stays open.
    | { kind: 'revokeWorkspace'; scope: { workspaceId: WorkspaceId } }
    // Access to one project was withdrawn. The store core runs `revokeProject`, which deletes the project's
    // rows, the intents for its entities, unsent writes included, and the conflicts not known to be another
    // project's.
    | {
        kind: 'revokeProject';
        scope: { projectId: ProjectId };
      }
    // Write path: credentials for the worker-hosted coordinator's submit port (and the user its
    // writes are made for), then the command-to-intent emit and the flush of queued intents to the
    // application's server.
    | {
        apiBaseUrl: string;
        kind: 'setAuth';
        token: string | null;
        userId: WireId;
        workspaceId: WireId;
      }
    | { kind: 'emit'; spec: WireNewIntent }
    | { kind: 'flush' }
    // Clear a surfaced conflict once the user has decided (overwrite re-emits first, then clears).
    | { intentId: WireId; kind: 'clearConflict' }
    // Acknowledge a surfaced plain reject once the UI has shown its notice.
    | { intentId: WireId; kind: 'acknowledgeReject' }
    // The user's choice for a write surfaced as unanswered (the coordinator's `listRejects`, `reason`
    // `'unanswered'`): send it again, or drop it and revert its overlay. The store core calls the
    // coordinator's `retryUnanswered` or `discardUnanswered`.
    | { intentId: WireId; kind: 'retryUnanswered' }
    | { intentId: WireId; kind: 'discardUnanswered' }
    // A page's read of where the writes stand (the coordinator's `syncState`). The core answers with a
    // `syncState` event naming `subscriptionId` at once, then again after each change (the
    // coordinator's `subscribeSyncState`), until `unsubscribeSyncState` names it.
    | { kind: 'subscribeSyncState'; subscriptionId: WireId }
    | { kind: 'unsubscribeSyncState'; subscriptionId: WireId }
    // Dev inspection: pull a redacted snapshot.
    | { kind: 'inspect' }
    // Graceful teardown: close the PGlite engine and ack `closed` so the main thread can
    // `terminate()` without leaking the handle.
    | { kind: 'dispose' }
    // Liveness probe: the main thread posts `ping` on a fixed cadence and expects a `pong`
    // back. `runStoreCore` answers it at the worker's message-loop top, not through the lanes of the store
    // core, so a busy-but-alive worker still pongs promptly while
    // a hung or killed worker (blocked event loop) stops ponging and trips the main-thread watchdog.
    | { kind: 'ping' }
  );

/**
 * An event the worker posts to the main thread. Its optional `trace` names the worker span that
 * produced it (see {@link TraceCarrier}), so the main thread's handling of a reply joins the trace
 * of the request that caused it.
 */
export type StoreEvent = Message &
  // `integerIdTables`, for a page that booted with `optimistic`: the tables whose ids are integers, where
  // `08` and `8` name one row.
  (
    | { integerIdTables?: string[]; kind: 'ready'; timing: BootTiming }
    // `writes` names, by intent id, the writes stored since the subscription's last event that its query
    // has now read: from here on its window shows what the store makes of them. `delta` is absent when
    // the window did not change, so that such an event only says so. A core that names no writes sends a
    // `delta` alone.
    | {
        delta?: ProjectionDelta<unknown>;
        kind: 'delta';
        subscriptionId: WireId;
        writes?: string[];
      }
    | { kind: 'inspection'; snapshot: InspectionSnapshot }
    // Answer to a `subscribeSyncState`, at once and after each change: the coordinator's `syncState`.
    | {
        kind: 'syncState';
        state: {
          conflicts: ReadonlyArray<IntentConflict<unknown>>;
          pending: number;
          rejects: ReadonlyArray<SurfacedReject<unknown>>;
          retrying: ReadonlyArray<IntentRetrying<unknown>>;
        };
        subscriptionId: WireId;
      }
    // `context` attributes an error to the operation that produced it. Optional and generic: any handler may
    // attribute itself, and consumers that ignore it are unaffected. `context.failure` is `'store-owner'` for
    // a `setAuth` of another user than the store's and `'store-workspace'` for one of another workspace
    // (`auth-refusal.ts`), `'wasm-blocked'` for a boot whose engine the worker's Content-Security-Policy
    // blocks (a `WasmBlockedError`, `wasm-blocked.ts`), `'wasm-download'` for one that could not load
    // the WebAssembly file `context.file` (a `WasmDownloadError`), `'client-schema'` for a mistake in the application's
    // schema (a `ClientSchemaError`, `client-schema-error.ts`), and `'request'` when the
    // store core rejected a request, whose kind is `context.request` (`StoreCore.handle`). It is
    // `'projection'` when an open subscription could not be read again after a change: `context.projection`
    // names the projection, and the page keeps the window it has. It answers no request, so it names none.
    | {
        context?: Record<string, unknown>;
        kind: 'error';
        message: string;
      }
    // Ack for a `dispose` request: the engine is closed and resources are released.
    | { kind: 'closed' }
    // Ack for an `emit`: the store core stored the write (its coordinator's `emit` resolved). Sent by the
    // core before its `handle` of that `emit` resolves; the page's
    // `emit()` resolves on it. A write the core did not store is answered with the `'request'`
    // `error` naming the intent instead.
    | { intentId: WireId; kind: 'emitted' }
    // The store core handled a request that has no answer of its own: for a `revokeWorkspace` or an
    // `revokeProject`, what it deletes is gone from the store. Sent by the core before its `handle` of that
    // request resolves, except for a `flush`, whose answer may come once the server has replied. A request
    // the core rejected is answered with the `'request'` `error` instead.
    | { kind: 'answered'; requestId: WireId }
    // Liveness ack for a `ping`: shows the worker's message loop is still turning. `runStoreCore` emits
    // it, never the store core, so it is not delayed by an
    // in-flight (long-but-legitimate) reprojection pass.
    | { kind: 'pong' }
    // Ack for a `sync` that carried a `requestId`, emitted once the core has finished handling
    // it: the batch is applied to the store, and a query handled after it reads the new rows. `error`
    // is set instead when applying failed (the failure is reported as an `error` event
    // too).
    | { error?: string; kind: 'synced'; requestId: WireId }
  );

/**
 * The generic contract of a store core: the message-handling engine a worker drives. `createStoreCore`
 * (`store-core.ts`) builds one from an application's schema, tables
 * and projections. An application with other needs writes its own against this contract, and
 * `expectStoreCore` of `@statebloom/testing` checks it. `runStoreCore` runs either: it speaks only the
 * wire protocol.
 */
export interface StoreCore {
  /**
   * Closes the core as a `dispose` request does, without an answer: for a test, or a worker that drives
   * the core itself. `runStoreCore` does not call it.
   */
  dispose(): Promise<void>;
  /**
   * Handle one request, a `boot` first. `runStoreCore` has two lanes, and calls this for one
   * request of each at a time, in the order they arrived in that lane:
   *
   * - `sync` and `flush` are in the sync's lane;
   * - `boot`, `revokeWorkspace`, `revokeProject`, `setAuth` and `dispose` are handled alone, with no other
   *   call under way;
   * - every other request is in the user's lane, and may be handled while a `sync` or a `flush` is.
   *
   * So a write can be handled before a batch that arrived first, and during it, but not across a request
   * that is handled alone. A `flush` starts after every write that arrived before it. A core that cannot
   * do two things at once has to queue them itself; the order in which it then runs them is as good.
   *
   * `betweenChunks` is for a `sync` that the core stores in several transactions: await it before each
   * one after the first. It resolves when no user request is waiting, or after a fixed number of them
   * (`lanes.ts`), so that neither side starves the other. `ChunkedSyncSink.applyChanges` takes it as it
   * is. A core that stores a batch in one transaction ignores it, and a write then waits for the batch.
   * It is absent when `runStoreCore` does not drive the core.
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
   * - `dispose`: `closed`, once the engine is closed. Nothing is sent after it.
   * - any other: `answered`. For a `revokeWorkspace` or a `revokeProject`, once `revokeWorkspace` or
   *   `revokeProject` resolved. For a `flush` the call may resolve
   *   at once, so that a slow server does not hold up the requests behind it, and the answer follows.
   *
   * A `setAuth` for another user or workspace than the boot's must not reach the submit port. Answer it
   * with an `error` whose `context.failure` is `'store-owner'` or, when only the workspace differs,
   * `'store-workspace'`.
   *
   * After an `emit`, each open subscription whose query reads the write gets a `delta` that names it in
   * `writes`, once the query has run, without rows when the window is the same. A page made with
   * `createOptimisticStore` applies the write to its rows until then. Its `boot` lists those projections in
   * `optimistic`: reject it with a `ClientSchemaError` when one is unknown, or not re-run for the table given.
   *
   * It may reject, for example when the coordinator's `emit` rejects because the write could not be
   * persisted, or a revocation failed. It then sends no answer. `runStoreCore` goes on with the next
   * request, and tells the page with an `error` event of fixed text, never the
   * rejection's own message: `requestId` is the request's, `context.failure` is `'request'` and
   * `context.request` the request's kind, with `context.intentId` for an `emit` and
   * `context.subscriptionId` for a `subscribe` or `subscribeSyncState`; the page's `emit()`, `revokeWorkspace()`,
   * `revokeProject()`, `query()`, `syncState()` or `inspect()` waiting on it rejects. A
   * `boot` rejected with a `WasmBlockedError`, `WasmDownloadError` or `ClientSchemaError` is answered with
   * that error's message and `failure`, and any other rejected `boot` with
   * `'[store] the store core failed to boot'`. A `sync` with a `requestId` gets a
   * `synced` ack with `error` set as well.
   */
  handle(req: StoreRequest, betweenChunks?: () => Promise<void>): Promise<void>;
}
