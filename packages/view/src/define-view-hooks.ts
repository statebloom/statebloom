// The two dev-only hook slots `defineView` consults (`define-view.ts` re-exports both setters): the
// instrumentation hook and the HMR hook. Each slot is a module-level binding that only its setter
// writes. A bundle that never calls a setter drops the setter, but a bundler cannot prove that a
// `let` binding stays `null`, so a `hook !== null` branch is not dead code by itself; what keeps a
// slot's machinery out of a production bundle is said at each slot below.
import type {
  DefineViewHotReloadHook,
  DefineViewInstrumentationTarget,
} from './define-view-types.js';

/** Dev-only construction hook. `null` in production and until a caller opts in via
 * `installDefineViewProfiler` (define-view-instrumentation.ts). Counterpart of
 * `mountHostProfilerHook`.
 *
 * What keeps its machinery out of a production bundle is the `viewInstrumentation` binding in
 * `define-view-element.ts`: the element reads this slot only through that binding, which a bare
 * `process.env.NODE_ENV !== 'production'` branch assigns, so a production build folds the branch and
 * drops `instrumentViewElement` and the inspection helpers with it. */
type DefineViewInstrumentationHook = (target: DefineViewInstrumentationTarget) => void;
export let instrumentationHook: DefineViewInstrumentationHook | null = null;

/** Install/clear the dev instrumentation hook. Internal seam: app code calls the public
 * `installDefineViewProfiler` (define-view-instrumentation.ts). Not surfaced on the package barrel.
 * */
export function setDefineViewInstrumentationHook(hook: DefineViewInstrumentationHook | null): void {
  instrumentationHook = hook;
}

// --- Dev-only state-preserving HMR seam ----------------------------------------------------------
//
// An already-defined custom-element constructor cannot be replaced in the registry, and
// `defineView` creates a new class on every call, so an HMR re-execution of a component module
// would hit `defineElement`'s collision throw. This seam lets the same stable class swap the
// implementation behind it (its `state`/`template`) and re-render its live instances in place
// instead.
//
// Only the HMR steps in `define-view-hot-steps.ts` read this slot, and `defineView` and the element
// reach those steps only through `viewHotReload`, which is assigned in a bare
// `process.env.NODE_ENV !== 'production'` branch. A production build folds that branch, so the
// steps, the `activeOptions` writer, the live-instance sets and this slot lose every reference and
// are dropped (`define-view-hmr.prod-bundle.node.test.ts`); the registry, the swap algorithm and the
// Vite glue (`define-view-hmr.ts`, which this module imports nothing from) are in a bundle only
// when it installs the hook. Production keeps the captured-constant behavior unchanged.

export let hotReloadHook: DefineViewHotReloadHook | null = null;

/** Install/clear the dev HMR hook. Internal seam: app code installs via the public
 * `installDefineViewHotReload` (define-view-hmr.ts). Not surfaced on the package barrel, so a
 * bundle that never installs HMR tree-shakes both this and its only importer. Counterpart of
 * `setDefineViewInstrumentationHook`. */
export function setDefineViewHotReloadHook(hook: DefineViewHotReloadHook | null): void {
  hotReloadHook = hook;
}
