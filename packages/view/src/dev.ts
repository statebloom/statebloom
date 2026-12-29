// The `@statebloom/view/dev` entry point: what development tools hook into. The render profiler, the
// inspection of `defineView` instances, hot reload and the test side of the unregistered-element check.
// `@statebloom/devtools` and `@statebloom/vite-hmr` are its callers; an application rarely is one.
//
// Nothing here runs until an installer is called, and an application calls those behind
// `import.meta.env.DEV`, so a production bundle has none of it. It is an entry of its own so that a page
// without a bundler does not fetch it. `installUnregisteredElementCheck` is on the root entry, because
// every application should call it.
export {
  RenderProfilerController,
  getRenderStats,
  installMountHostProfiler,
  recordRender,
  resetRenderStats,
  subscribeRenderStats,
  type MountHostProfilerFactory,
  type RenderProfilerOptions,
  type RenderStat,
} from './render-profiler.js';
export type { RenderCause } from './render-cause.js';
export {
  devSnapshot,
  type DevSnapshot,
  type DevSnapshotNode,
  type DevSnapshotOptions,
  type DevSnapshotStore,
} from './dev-snapshot.js';
export {
  DefineViewInstrumentationController,
  getInspectableComponents,
  installDefineViewProfiler,
  installRuntimeProfiler,
  resetInspectables,
  subscribeInspectable,
  type DefineViewProfilerFactory,
  type DefineViewProfilerOptions,
  type InspectableComponent,
} from './define-view-instrumentation.js';
// `setDefineViewHotReloadHook` is not exported: `define-view-hmr.ts` is its only importer, so it leaves
// a production bundle together with that file.
export {
  acceptDefineViewHotReload,
  applyDefineViewHotUpdate,
  drainDefineViewHotReloadReload,
  installDefineViewHotReload,
  uninstallDefineViewHotReload,
  type DefineViewHotUpdateResult,
  type ViteHotContext,
} from './define-view-hmr.js';
export {
  resetUnregisteredElementCheckState,
  unregisteredElementMessage,
} from './define-unregistered-element-check.js';
