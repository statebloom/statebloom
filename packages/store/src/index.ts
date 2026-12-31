// @statebloom/store: the generic, app-agnostic public API surface of the desktop-native core.
// This barrel is the intentional export boundary a consumer builds on without reaching into kernel
// internals or importing app-specific projections. The module of a store worker also imports from
// `@statebloom/store/worker`, and a store core of one's own from `@statebloom/store/internal`. It re-exports only
// entity-agnostic kernel primitives:
//
//   - the projection contracts (ProjectionSource/ProjectionDelta, Intent, Command, re-exported
//     from @statebloom/boundaries) and the projection registry/source factories;
//   - the intent machine, write-path coordinator, IntentSubmitPort, and EntityMutationAdapter;
//   - optimisticEntity + EntityOverlayDefinition (the parameterized optimism-as-join seam);
//   - the schema loader; the store handle; the sync source/sink contracts.
//
// It excludes every concrete projection definition (task-window, blocked, comments, attention,
// my-work, plan-timeline, risk-signals, project-dashboard, team-loads, triage, conflicts, canonical,
// commitment), the risk-signal infrastructure, and the task/comment mutation adapters: those are
// application surface and live in the application. The two other entry points of the generic core are
// whole packages:
//   - `@statebloom/view`: signals + the owned renderer (fully generic);
//   - `@statebloom/boundaries`: the boundary contracts, types only (re-exported below for
//     convenience).
//
// The no-app-leak invariant is guarded by `index.guard.test.ts`.

// ── Projection contracts (Boundaries 1–4) — re-exported from @statebloom/boundaries ───
export type {
  Intent,
  IntentOp,
  IntentStatus,
  ProjectionDelta,
  ProjectionRequest,
  ProjectionResult,
  ProjectionSource,
  RowPatch,
  Unsubscribe,
} from '@statebloom/boundaries';

// ── Store handle (main-thread, engine-agnostic) ─────────────────────────────
// StoreHandle is composed from role interfaces (interface segregation): a read-only consumer
// depends on ProjectionReader alone, a write-path consumer on WritePath, etc. StoreHandle satisfies
// all of them.
export {
  createSyncedStore,
  EmitError,
  type EmitFailure,
  RevokeError,
  type RevokeFailure,
  type ProjectionReader,
  type StoreAdmin,
  type StoreDiagnostics,
  type StoreHandle,
  type StoreOptions,
  type WatchdogOptions,
  type WorkerLike,
  type WritePath,
} from './client.js';
// The same store for a page that shows its own writes before the worker answers.
export { createOptimisticStore, type OptimisticStoreOptions } from './optimistic-store.js';
export type { OptimisticProjection, OptimisticRows } from './projection/optimistic.js';
export type { WireNewIntent } from './protocol.js';
// The `context.failure` values of the `error` event that refuses a `setAuth` for another user or workspace.
export { STORE_OWNER_FAILURE, STORE_WORKSPACE_FAILURE } from './auth-refusal.js';
// The application's schema declares a table of the library, or names an entity table it lacks.
export { CLIENT_SCHEMA_FAILURE, ClientSchemaError } from './client-schema-error.js';
// A Content-Security-Policy without `'wasm-unsafe-eval'` keeps the engine from starting, and so does a
// WebAssembly file of PGlite that the server does not have.
export {
  WASM_BLOCKED_FAILURE,
  WASM_DOWNLOAD_FAILURE,
  WasmBlockedError,
  WasmDownloadError,
} from './wasm-blocked.js';
export { PROJECTION_FAILURE, REQUEST_FAILURE } from './request-failure.js';

// ── Projection registry + source factories ──────────────────────────────────
export {
  createProjectionRegistry,
  type CoordinatorProjectionDefinition,
  type ProjectionDefinition,
  type ProjectionRegistry,
  type ProjectionWindow,
  type RegisteredProjection,
} from './projection/registry.js';
export { createEngineSource, type ProjectionQuery } from './projection/source.js';
export { findEquivalenceMismatches, type EquivalenceMismatch } from './projection/equivalence.js';

// ── Optimism-as-join seam (entity-parameterized) ─────────────────────────────
export {
  OVERLAY_STATUSES,
  optimisticEntity,
  type CastColumn,
  type EntityOverlayDefinition,
  type PgCastType,
} from './projection/entity-overlay.js';

// ── Boot timing ─────────────────────────────────────────────────────────────
export type { BootTiming } from './boot.js';

// ── Sync source/sink contracts + sync replication ──────────────────────
export type {
  ChunkedSyncSink,
  RowChange,
  SyncChunk,
  SyncSink,
  SyncSource,
  TransactionalSyncSink,
} from './sync/sync-source.js';

// ── Intent machine ──────────────────────────────────────────────────────────
export {
  acknowledgeReject,
  applyServerResult,
  abandonIntent,
  collectGarbage,
  appendIntent,
  createLog,
  findIntent,
  project,
  submit,
  syncBase,
  type BaseRow,
  type IntentConflict,
  type IntentLog,
  type IntentReject,
  type NewIntent,
  type ProjectedEntity,
  type SeedRows,
  type ServerResult,
  type SyncBaseDelete,
  type SyncBaseEntry,
  type SyncBaseRow,
} from './intent/machine.js';
// The key of `IntentLog.base`: a table and an id.
export { rowKey } from './id-key.js';
export {
  hasConflict,
  listConflicts,
  describeConflict,
  type ConflictView,
  type FieldConflict,
} from './intent/conflict.js';
export {
  createPgliteIntentPersistence,
  type ConflictServerRow,
  type IntentChange,
  type IntentPersistence,
  type IntentUpdate,
} from './intent/store.js';
// ── Write-path coordinator + submit port ─────────────────────────────────────
export {
  createWritePathCoordinator,
  isSemanticAuditLabel,
  DEFAULT_RETRY_ATTEMPT_CAP,
  DEFAULT_SUBMIT_TIMEOUT_MS,
  type CoordinatorOptions,
  type IntentRetrying,
  type IntentSubmitPort,
  type RejectReason,
  type SurfacedReject,
  type SyncState,
  type WritePathCoordinator,
} from './intent/coordinator.js';

// ── Write-path bindings (entity-agnostic; the task/comment adapters are excluded) ──
export {
  bootCoordinator,
  createDispatchingIntentSubmitPort,
  createHttpIntentSubmitPort,
  createSyncBackSink,
  createSyncBackSinks,
  type BootCoordinatorOptions,
  type EntityMutationAdapter,
  type HttpIntentSubmitPortOptions,
  type MutationResponse,
  type MutationSender,
  type SyncBackSinkEntry,
  type SyncBackSinkOptions,
} from './intent/bindings.js';
export {
  createBaseTableSink,
  SYNC_CHUNK_ROWS,
  type BaseTableSinkEntry,
} from './sync/base-table-sink.js';

// ── Schema loader ────────────────────────────────────────────────────────────
export {
  buildTableBlocks,
  guardDdl,
  createDeferredIndexes,
  applySchema,
  applyBootSchema,
  parseTableName,
  partitionSchemaDdl,
  splitSchemaBlocks,
  type ClientSchema,
  type EntityTable,
  type EntityTables,
} from './schema-loader.js';

// ── Dev inspection surface + trace types ─────────────────────────────────────
export type {
  InspectedConflict,
  InspectedIntent,
  InspectedSubscription,
  InspectionSnapshot,
} from './inspect.js';
/** The trace events a sink receives: `TraceOk` for an op that completed, `TraceErr` for one that threw, and `TraceEvent` for either, discriminated on `ok`. Declared in `@statebloom/observe`. */
export type { TraceErr, TraceEvent, TraceOk } from '@statebloom/observe';
export {
  traceNetwork,
  type NetworkRequest,
  type NetworkTrace,
  type StoreTraceOptions,
  type TraceOptions,
} from './trace.js';

// ── Time-travel over the intent log ──────────────────────────────────────────
// `project` is pure over `(log, entityId)`; these are the stepping/indexing utilities a devtools
// panel needs around it, with no reconciliation logic of their own; see time-travel.ts.
export { logAtStep, projectionAtStep, stepCount } from './time-travel.js';

// ── Kernel-lite tier: the in-memory intent-log store ─────────────────────────
// Packages createLog/appendIntent/submit/project + the time-travel utilities into a thin stateful
// store with no Postgres/worker (and no @statebloom/view) dependency: the middle rung of the
// data-layer gradient. Entity-agnostic, with no reconciliation logic of its own; see local-store.ts.
export {
  createLocalStore,
  plainSignalFactory,
  type LocalStore,
  type LocalStoreOptions,
  type LocalStoreUpdateMeta,
  type SignalFactory,
  type WritableSignal,
} from './local-store.js';
