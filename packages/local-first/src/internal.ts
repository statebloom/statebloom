// @statebloom/local-first/internal: the surface for composition roots that assemble their own store
// worker / store-core. The public API is `@statebloom/local-first` (./index): the curated,
// documented, stable surface ordinary consumers build on. This `internal` entry additionally
// exposes the low-level engine and worker building blocks (the PGlite engine handle, the
// windowed-delta differ, workspace eviction, the worker wire-protocol types, …) that a consumer
// wiring its own store worker needs. It is not app code (it imports no app projections or
// adapters), but it is a deeper, less-stable seam than the public API. A consumer's store worker
// and the reference consumer build on it; ordinary feature and UI code should use
// `@statebloom/local-first` instead.
export * from './index.js';

// Engine handle + query builder.
export {
  openEngine,
  type OpenEngineOptions,
  type PgliteEngine,
  type PgliteTransaction,
  type QueryResult,
} from './engine.js';
export { createQueryBuilder } from './client-db.js';

// Windowed-delta differ + workspace/project eviction.
export { diffWindows } from './delta.js';
export {
  projectEvictionOrder,
  type EvictProjectScopedTables,
  type EvictScopedTables,
  type ProjectPivot,
  type ProjectScopedResolution,
} from './evict.js';
export {
  evictProject,
  revokeWorkspace,
  RevokeWorkspaceError,
  type EvictProjectOptions,
  type RevokeWorkspaceFailure,
  type RevokeWorkspaceOptions,
} from './revoke.js';

// Boot timer (the `BootTiming` type is public via ./index).
export { createBootTimer } from './boot.js';

// The default store core: a worker passes `createStoreCore(options)` to the multi-tab runtime.
export {
  createStoreCore,
  type StoreAuth,
  type StoreCoreOptions,
  type StoreSession,
} from './store-core.js';
export type { ProjectRule, StoreTable, StoreTables } from './core-tables.js';

// Inspection snapshot builder + subscription info (the snapshot type is public via ./index).
export {
  buildInspectionSnapshot,
  createIdTags,
  type IdTags,
  type SubscriptionInfo,
} from './inspect.js';

// Worker wire protocol + store-core contract (WireNewIntent and EvictReason are public via ./index).
export type {
  StoreCore,
  StoreEvent,
  StoreRequest,
  TabBootRequest,
  TabRequest,
  TraceCarrier,
} from './protocol.js';
// One store core shared by every tab that opens its `dataDir`: a store worker passes the runtime
// its requests, and the runtime elects the tab that runs the core. `ChannelLike` and
// `LockManagerLike` are the parts of `BroadcastChannel` and `navigator.locks` it uses.
export {
  createMultiTabRuntime,
  type MultiTabRuntime,
  type MultiTabRuntimeOptions,
} from './multitab/runtime.js';
export type { ChannelLike, LockManagerLike } from './multitab/protocol.js';
// The registry of the origin's stores, for a test of a store worker outside a browser.
export type { StoreEntry, StoreLookup, StoreRegistry } from './store-registry.js';
// The `context.failure` a store core reports a failed `wipe` with.
export { WIPE_FAILURE } from './store-owner.js';
// The store core's answers to a tab's sync-state read (`StoreHandle.subscribeSyncState`).
export { createSyncStateFeed, type SyncStateFeed, type SyncStateSource } from './sync-state.js';

// Boundary tracing for a composition root: wrap the store core's factory so every request is a span
// under the context it carries, opened when the core begins the request (`BeginRequest`), and
// decode a received `trace` (absent or malformed: no parent).
export { traceParent, withTracing, type BeginRequest } from './trace.js';
