// @statebloom/local-first: the generic, app-agnostic public API surface of the desktop-native core.
// This barrel is the intentional export boundary a consumer builds on without reaching into kernel
// internals or importing app-specific projections. Composition roots that assemble their own store
// worker use the deeper `@statebloom/local-first/internal` seam instead. It re-exports only
// entity-agnostic kernel primitives:
//
//   - the projection contracts (ProjectionSource/ProjectionDelta, Intent, Command, re-exported
//     from @statebloom/boundaries) and the projection registry/source factories;
//   - the intent machine, write-path coordinator, IntentSubmitPort, and EntityMutationAdapter;
//   - optimisticEntity + EntityOverlayDescriptor (the parameterized optimism-as-join seam);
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
  CommandContext,
  CommandDefinition,
  Intent,
  IntentStatus,
  ProjectionContext,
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
  createStore,
  type Durability,
  EmitError,
  type EmitFailure,
  EvictError,
  type EvictFailure,
  type EvictOptions,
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
export type { EvictReason, WireNewIntent } from './protocol.js';
// One store belongs to one user and one workspace of theirs: the errors a boot by another user, or of
// another workspace, fails with, and the `context.failure` values an `error` event carries for them and
// for a wipe made in another tab.
export {
  STORE_OWNER_FAILURE,
  STORE_WIPED_FAILURE,
  STORE_WORKSPACE_FAILURE,
  StoreOwnerError,
  StoreWorkspaceError,
} from './store-owner.js';
// A store used for longer than its `offlineLimitMs` without `confirmAccess()` refuses reads and writes.
export { STORE_LOCKED_FAILURE, StoreLockedError } from './store-locked.js';
export {
  createOfflineLimit,
  type OfflineLimit,
  type OfflineLimitOptions,
} from './offline-limit.js';
// Removes a data directory from browser storage: part of `StoreHandle.wipe`, and for a host that
// calls `wipeStore` on an engine of its own.
export { removeDataDir } from './data-dir.js';
// Every store of the origin, across workspaces: what there is, and a user's removed at sign-out.
export { listStores, wipeUser, WipeUserError, type ListedStore } from './user-stores.js';
// A store written by a newer schema version than the booting code's is refused, not discarded.
export { SCHEMA_DOWNGRADE_FAILURE, SchemaDowngradeError } from './schema-downgrade.js';
// The application's schema declares a table of the library, or names an entity table it lacks.
export { CLIENT_SCHEMA_FAILURE, ClientSchemaError } from './client-schema-error.js';
// A Content-Security-Policy without `'wasm-unsafe-eval'` keeps the engine from starting, and so does a
// `pglite.wasm` that the server does not have.
export {
  WASM_BLOCKED_FAILURE,
  WASM_DOWNLOAD_FAILURE,
  WasmBlockedError,
  WasmDownloadError,
} from './wasm-blocked.js';
// The browser's storage did not take a write, which is then not stored.
export { StorageFlushError } from './storage-flush-error.js';
// The browser refuses the database that lists the origin's stores, so none is opened.
export { STORE_REGISTRY_FAILURE, StoreRegistryError } from './store-registry-error.js';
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
  type EntityOverlayDescriptor,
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
  cancel,
  collectGarbage,
  createIntent,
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
  resolveConflict,
  type ConflictResolution,
  type FieldConflict,
} from './intent/conflict.js';
export {
  createPgliteIntentPersistence,
  loadConflicts,
  loadIntents,
  loadRejects,
  type ConflictServerRow,
  type IntentChange,
  type IntentPersistence,
  type IntentUpdate,
} from './intent/store.js';
// Intent rows a boot could not load into the log, kept for the application.
export {
  countQuarantinedIntents,
  deleteQuarantinedIntents,
  readQuarantinedIntents,
  type QuarantinedIntent,
} from './intent/quarantine.js';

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
  createDispatchingSubmitPort,
  createHttpIntentSubmitPort,
  createSyncBackSink,
  createSyncBackSinks,
  wipeStore,
  type BootBaseOptions,
  type BootCoordinatorOptions,
  type BootReport,
  type BootSchemaOptions,
  type EntityMutationAdapter,
  type HttpSubmitPortOptions,
  type MutationResponse,
  type MutationSender,
  type SyncBackSinkEntry,
  type SyncBackSinkOptions,
  type WipeStoreOptions,
} from './intent/bindings.js';
export type { FinishedRevocation } from './revocation.js';
export {
  createBaseTableSink,
  SYNC_CHUNK_ROWS,
  type BaseTableSinkEntry,
} from './sync/base-table-sink.js';

// ── Schema loader ────────────────────────────────────────────────────────────
export {
  buildTableBlocks,
  claimStoreOwner,
  discardStaleSchema,
  guardDdl,
  loadDeferredIndexes,
  loadSchema,
  loadSchemaBoot,
  parseTableName,
  partitionSchemaDdl,
  splitSchemaBlocks,
  stampSchema,
  upgradeSchema,
  wipeSchema,
  type ClientSchema,
  type EntityTable,
  type EntityTables,
  type SchemaDiscardReason,
  type StaleSchemaCheck,
} from './schema-loader.js';
export { readSchemaVersion } from './store-meta.js';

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
  type TraceSettings,
} from './trace.js';

// ── Time-travel over the intent log ──────────────────────────────────────────
// `project` is pure over `(log, entityId)`; these are the stepping/indexing utilities a devtools
// panel needs around it, with no reconciliation logic of their own; see time-travel.ts.
export { logAtStep, projectionAtStep, stepCount } from './time-travel.js';

// ── Kernel-lite tier: the in-memory intent-log store ─────────────────────────
// Packages createLog/createIntent/submit/project + the time-travel utilities into a thin stateful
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
