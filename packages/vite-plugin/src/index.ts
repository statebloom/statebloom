// @statebloom/vite-plugin — explicit public API.
//
// `statebloom` is the supported entry point: a Vite plugin enabling state-preserving,
// custom-element-aware HMR for `defineView` components. `injectDefineViewHmr` (the pure string→string
// transform underneath it) is also exported — primarily for direct unit testing and advanced
// composition (e.g. a consumer building a custom plugin pipeline around the same transform) — but
// `statebloom()` is the one entry point every consumer actually wires into
// `vite.config.ts`'s `plugins: [...]`.
export { statebloom, injectDefineViewHmr } from './vite-statebloom-hmr.js';
export type { StatebloomOptions } from './vite-statebloom-hmr.js';
export {
  assertRuntimeCompatibility,
  checkRuntimeCompatibility,
  COMPATIBLE_RUNTIME_RANGE,
} from './runtime-compatibility.js';
export type { RuntimeCompatibilityResult } from './runtime-compatibility.js';
