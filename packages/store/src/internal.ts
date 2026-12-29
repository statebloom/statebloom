// @statebloom/store/internal: the parts of a store core, for the author of one and for the packages of this
// repository. It carries no promise of stability (ADR-0044 §4). An application whose worker runs the
// default core needs none of it: `@statebloom/store` (./index) and `@statebloom/store/worker` (./worker)
// have everything such a worker imports.

// Opening the engine.
export {
  openEngine,
  type OpenEngineOptions,
  type PgliteTransaction,
  type QueryResult,
} from './engine.js';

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

// Inspection snapshot builder + subscription info (the snapshot type is public via ./index).
export {
  buildInspectionSnapshot,
  createIdTags,
  type IdTags,
  type SubscriptionInfo,
} from './inspect.js';

// The trace a request or an event carries (the messages themselves are in ./worker).
export type { TraceCarrier } from './protocol.js';
// The store core's answers to a page's sync-state read (`StoreHandle.subscribeSyncState`).
export { createSyncStateFeed, type SyncStateFeed, type SyncStateSource } from './sync-state.js';

// Boundary tracing for a composition root: wrap the store core's factory so every request is a span
// under the context it carries, opened when the core begins the request (`BeginRequest`), and
// decode a received `trace` (absent or malformed: no parent).
export { traceParent, withTracing, type BeginRequest } from './trace.js';
