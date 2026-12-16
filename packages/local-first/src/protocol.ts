// The worker<->main message protocol. ProjectionDelta comes from @statebloom/boundaries (the
// engine-agnostic boundary); these add lifecycle, per-subscription requests, sync, and eviction
// control. Params and rows are type-erased (`unknown`) at the postMessage boundary; the typed seam
// is the client's `source<Params, Row>(name)` and the registry's `get`/`register`.
//
// Each message type is inferred from its Zod schema, so a receiver that parses with the schema and
// a sender that builds against the type share one definition. Every field is checked except
// subscription params, which are opaque, and the nested payloads (a delta, a sync's changes, an
// intent's change overlay, a boot timing, an inspection snapshot): those are checked to be an
// object or an array and passed on as they are, so a parse neither walks nor copies a large batch
// row by row.
import { z } from 'zod';
import { asProjectId, asWorkspaceId } from '@statebloom/core';
import type { ProjectionDelta } from '@statebloom/boundaries';
import type { BootTiming } from './boot.js';
import type { InspectionSnapshot } from './inspect.js';
import type { RowChange } from './sync/sync-source.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const record = <T>() => z.custom<T>(isRecord);

const wireNewIntentSchema = z.object({
  auditLabel: z.string(),
  change: record<Record<string, unknown>>(),
  entityId: z.string(), // postMessage wire boundary (re-branded in the worker)
  expectedRevision: z.number(),
  id: z.string(),
  ts: z.number(),
});

/**
 * A new intent in postMessage-wire form: branded ids cross as plain strings and are
 * re-branded in the worker (parse-don't-validate). `change` is the partial column overlay the
 * coordinator applies via optimism-as-join.
 */
export type WireNewIntent = z.infer<typeof wireNewIntentSchema>;

const evictReasonSchema = z.enum(['teardown', 'revoked']);

/**
 * Why an eviction was requested.
 *
 * - `teardown`: the host is releasing this workspace (workspace switch, app dispose). The data is
 *   still the user's; a sibling tab that still has the workspace open must keep it, so the
 *   multi-tab leader skips the destructive DELETE while any other tab is attached.
 * - `revoked`: access to the workspace was confirmed withdrawn. The data must not remain readable
 *   from any tab, so the leader honours it regardless of who else is attached.
 *
 * Optional on the wire and defaulting to `teardown`, so a consumer that omits it (or hand-builds a
 * `StoreRequest`) gets the teardown behaviour.
 */
export type EvictReason = z.infer<typeof evictReasonSchema>;

const traceCarrierSchema = z.object({ trace: z.string().exactOptional() });

/**
 * Optional trace context a request or event carries across the worker boundary: the output of
 * `encodeTraceContext` (`@statebloom/observe`), naming the span the receiver's work belongs to. It is
 * absent when tracing is off, so an untraced message is byte-identical to one from a build without
 * the field, and a receiver that predates it ignores the extra property. A receiver decodes it with
 * `traceParent` (`trace.ts`): an absent or malformed value yields no parent and never throws. It
 * holds two opaque ids and no user data.
 */
export type TraceCarrier = z.infer<typeof traceCarrierSchema>;

/** One message kind: its own fields plus the optional `trace` every request and event may carry. */
const traced = <Shape extends z.ZodRawShape>(shape: Shape) => traceCarrierSchema.extend(shape);

/** Parses a request the main thread posts to the worker, or a follower tab forwards to the leader. */
export const storeRequestSchema = z.discriminatedUnion('kind', [
  // `workspaceId`: the single workspace this store instance serves for its whole lifetime.
  // The host boots one store per workspace and user and tears it down when the active workspace
  // changes, so this is the store's identity, not a query parameter. The write-path coordinator
  // stamps it on every persisted intent and matches it on eviction.
  // `userId`: the user the store belongs to. The core passes it to `bootCoordinator`, which refuses
  // a store stamped with another user. A multi-tab follower forwards its boot to the leader, which
  // refuses a tab whose user differs from its own.
  // `takeOver`: the application chose to replace a store of another user. The core passes it to
  // `bootCoordinator`, which drops that store before adopting it; a multi-tab leader serving that
  // user wipes the store (as for `wipe`) instead of refusing the tab, then hands over the lock.
  traced({
    dataDir: z.string(),
    kind: z.literal('boot'),
    takeOver: z.literal(true).exactOptional(),
    userId: z.string(),
    workspaceId: z.string().transform(asWorkspaceId),
  }),
  traced({
    kind: z.literal('subscribe'),
    params: z.unknown(),
    projection: z.string(),
    subscriptionId: z.string(),
  }),
  traced({
    end: z.number(),
    kind: z.literal('setWindow'),
    start: z.number(),
    subscriptionId: z.string(),
  }),
  traced({ kind: z.literal('unsubscribe'), subscriptionId: z.string() }),
  // `syncId`: when present, the core acks the request with a `synced` event carrying the
  // same id once the batch is applied (or failed), so the client's `applyChanges` settles on the
  // commit, not on the post. Optional so a sender that needs no ack (a test, a harness) omits it.
  traced({
    changes: z.custom<ReadonlyArray<RowChange>>(Array.isArray),
    kind: z.literal('sync'),
    syncId: z.string().exactOptional(),
    table: z.string(),
  }),
  traced({
    kind: z.literal('evict'),
    reason: evictReasonSchema.exactOptional(),
    scope: z.object({ workspaceId: z.string().transform(asWorkspaceId) }),
  }),
  // Project-granular eviction: unlike `evict`, there is no `teardown` variant and no multi-tab
  // skip. A project revocation must clear every tab's copy of that one project's rows regardless of
  // who else has the workspace open. `multitab/leader.ts`'s `route()` only special-cases
  // `req.kind === 'evict'`, so this kind is unconditionally forwarded by construction.
  traced({
    kind: z.literal('evict-project'),
    scope: z.object({ projectId: z.string().transform(asProjectId) }),
  }),
  // Write path: credentials for the worker-hosted coordinator's submit port (and the user its
  // writes are made for), then the command-to-intent emit and the flush of queued intents to the
  // application's server.
  traced({
    apiBaseUrl: z.string(),
    kind: z.literal('setAuth'),
    token: z.string().nullable(),
    userId: z.string(), // postMessage wire boundary
    workspaceId: z.string(), // postMessage wire boundary
  }),
  traced({ kind: z.literal('emit'), spec: wireNewIntentSchema }),
  traced({ kind: z.literal('flush') }),
  // Clear a surfaced conflict once the user has decided (overwrite re-emits first, then clears).
  // The intent ids below cross as plain strings and are re-branded via asIntentId.
  traced({ intentId: z.string(), kind: z.literal('resolveConflict') }),
  // Durably acknowledge a surfaced plain reject once the UI has shown its notice.
  traced({ intentId: z.string(), kind: z.literal('acknowledgeReject') }),
  // Dev inspection: pull a redacted snapshot; replay re-emits an intent worker-side.
  traced({ kind: z.literal('inspect') }),
  traced({ intentId: z.string(), kind: z.literal('replay') }),
  // Graceful teardown: close the PGlite engine and ack `closed` so the main thread can
  // `terminate()` without leaking the handle.
  traced({ kind: z.literal('dispose') }),
  // Sign-out: delete the store's data (`wipeStore`), then close the engine and ack `closed`, as
  // for `dispose`. A deletion that fails is reported as an `error` whose `context.failure` is
  // `'wipe'` before the `closed`. The multi-tab leader never skips it, and every other tab's store
  // closes after it.
  traced({ kind: z.literal('wipe') }),
  // Liveness probe: the main thread posts `ping` on a fixed cadence and expects a `pong`
  // back. It is answered at the worker's message-loop top (in the multi-tab runtime), not routed
  // through the serialized store-core queue, so a busy-but-alive worker still pongs promptly while
  // a hung or killed worker (blocked event loop) stops ponging and trips the main-thread watchdog.
  // It is a purely local per-tab probe: it never crosses the cross-tab channel.
  traced({ kind: z.literal('ping') }),
]);

/** A request the main thread posts to the worker; see {@link TraceCarrier} for the optional `trace`. */
export type StoreRequest = z.infer<typeof storeRequestSchema>;

/** Parses an event the worker posts to the main thread, or the leader forwards to a follower tab. */
export const storeEventSchema = z.discriminatedUnion('kind', [
  traced({ kind: z.literal('ready'), timing: record<BootTiming>(), warm: z.boolean() }),
  traced({
    delta: record<ProjectionDelta<unknown>>(),
    kind: z.literal('delta'),
    subscriptionId: z.string(),
  }),
  traced({ kind: z.literal('inspection'), snapshot: record<InspectionSnapshot>() }),
  // `context` attributes an error to the operation that produced it. Eviction uses it, because a
  // failed eviction leaves revoked rows readable, a security-relevant outcome that an anonymous
  // worker error would bury among ordinary faults. Optional and generic: any handler may attribute
  // itself, and consumers that ignore it are unaffected. `context.failure` is `'store-owner'` for a
  // boot or `setAuth` refused because the store belongs to another user (a core reports a
  // `StoreOwnerError` that way), `'store-wiped'` when another tab wiped the store and `'wipe'` for a
  // failed wipe (`store-owner.ts`).
  traced({
    context: record<Record<string, unknown>>().exactOptional(),
    kind: z.literal('error'),
    message: z.string(),
  }),
  // Ack for a `dispose` request: the engine is closed and resources are released.
  traced({ kind: z.literal('closed') }),
  // Leadership signal for the multi-tab runtime: the main thread gates sync ingress
  // and write-path auth on it (only the leader tab pulls sync / submits).
  traced({ isLeader: z.boolean(), kind: z.literal('role') }),
  // Liveness ack for a `ping`: shows the worker's message loop is still turning. Emitted
  // directly by the multi-tab runtime, never by the store core, so it is not delayed by an
  // in-flight (long-but-legitimate) reprojection pass.
  traced({ kind: z.literal('pong') }),
  // Ack for a `sync` that carried a `syncId`, emitted once the core has finished handling
  // it: the batch is applied to the store, and a query handled after it reads the new rows. `error`
  // is set instead when applying failed (the core still reports the failure as an `error` event
  // too). The multi-tab leader namespaces `syncId` per tab like `subscriptionId` and strips it on
  // the way back; a follower relay acks its in-flight syncs with an `error` when the leader they
  // were forwarded to is replaced, since that leader's ack can no longer arrive.
  traced({ error: z.string().exactOptional(), kind: z.literal('synced'), syncId: z.string() }),
]);

/**
 * An event the worker posts to the main thread. Its optional `trace` names the worker span that
 * produced it (see {@link TraceCarrier}), so the main thread's handling of a reply joins the trace
 * of the request that caused it.
 */
export type StoreEvent = z.infer<typeof storeEventSchema>;

/**
 * The generic contract of a store core: the message-handling engine a worker (or the multi-tab
 * leader) drives. The consuming app builds one — wiring its concrete projections, adapters, and
 * schema — via its own `createStoreCore`; the kernel's multi-tab runtime multiplexes it across tabs
 * without knowing any of that. Entity-agnostic: it speaks only the wire protocol.
 */
export interface StoreCore {
  dispose(): Promise<void>;
  handle(req: StoreRequest): Promise<void>;
}
