// @statebloom/testing — adopter-facing component testing kit: registry-safe fresh tags, fixture
// mount/cleanup, connect/disconnect/reconnect lifecycle helpers, and a synchronous-default-aware
// settle(). Dependency-free — no @statebloom/* runtime dependency, no bundled assertion/DOM-shim
// libraries — so it works against any custom element, under any test runner that exposes a global
// afterEach (registerAutoCleanup()) or lets the caller wire cleanup() into its own teardown hook.
//
// The keyboard helpers (tabWalk, expectTabWalk, expectFocusContained, focusedStop) drive a page in
// a real browser through a Playwright-shaped `KeyboardPage`; they do not run under happy-dom.
//
// expectStoreCore and expectSyncServer check the two sides of `@statebloom/store` an application may write
// itself: its store core and its server.
//
// DOM shims (ResizeObserver/isContentEditable/<dialog>) are a separate, opt-in subpath —
// `@statebloom/testing/setup` — deliberately not re-exported here, so importing this entry never
// mutates any global.
export { freshTag } from './fresh-tag.js';
export { expectFocusContained, expectTabWalk, focusedStop, tabWalk } from './keyboard.js';
export type {
  FocusContainmentOptions,
  FocusStop,
  KeyboardPage,
  TabWalkOptions,
  TabWalkProblem,
  TabWalkProblemKind,
  TabWalkResult,
} from './keyboard.js';
export { cleanup, mount, mountElement, registerAutoCleanup } from './mount.js';
export type { MountHandle, MountOptions } from './mount.js';
export { connect, disconnect, reconnect } from './lifecycle.js';
export { renderSnapshot } from './render-snapshot.js';
export type {
  RenderSnapshotDiffOptions,
  RenderSnapshotOptions,
  RenderSnapshotView,
} from './render-snapshot.js';
export { settle } from './settle.js';
export { expectStoreCore } from './store-core.js';
export type {
  StoreCoreEvent,
  StoreCoreLike,
  StoreCoreRequest,
  StoreCoreSamples,
} from './store-core.js';
export { pushedSyncSource, scriptedSubmitPort, storeSettled } from './store-helpers.js';
export type {
  LocalStoreLike,
  PushedSyncSource,
  ScriptedAnswer,
  ScriptedSubmitPort,
  SettlingStore,
} from './store-helpers.js';
export { expectSyncServer } from './sync-server.js';
export type { SyncServerSamples } from './sync-server.js';
export type { SubmitAnswer, SubmittedWrite, SyncedChange, SyncTarget } from './store-seams.js';
