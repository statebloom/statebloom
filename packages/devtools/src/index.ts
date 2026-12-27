// @statebloom/devtools: StateBloom's dev-only debugging surface as a shippable package. Time-travel
// over an intent log, plus the inspector and render-HUD profiler, enabled with one documented call.
// Depends on @statebloom/view (owned renderer) + @statebloom/local-first (time-travel primitives +
// StoreHandle). Dev-only; a production build tree-shakes the whole thing out.
//
// The runnable proofs are in examples/devtools-demo.

// ── One-call enable ──────────────────────────────────────────────────────────
export { installStatebloomDevtools, type InstallStatebloomDevtoolsOptions } from './install.js';

// ── Store-coupling inversion seam ────────────────────────────────────────────
export { storeSourceFromHandle, type StoreSource } from './store-source.js';

// ── Time-travel data seam + adapters ─────────────────────────────────────────
export {
  entitiesInLog,
  localStoreIntentLogSource,
  staticIntentLogSource,
  syncedStoreIntentLogSource,
  syncedStoreIntentLogSourceFromHandle,
  type FullIntentLogSource,
  type IntentLogSource,
  type LogEntity,
  type RedactedIntentLogSource,
} from './intent-log-source.js';

// ── Owned elements (registered by `installStatebloomDevtools()`, not on import) ─
// Importing these registers nothing: `installStatebloomDevtools()` registers each element it
// mounts under `@statebloom/view`'s `tag()` resolver evaluated at call time —
// `sb-inspector` / `sb-render-hud` / `sb-time-travel-panel` / `sb-signal-graph-panel` under the default prefix. A caller that
// mounts an element class directly registers it itself: `defineElement(tag('inspector'), InspectorElement)`.
// A caller wires an installation's `StoreSource`/`IntentLogSource` by assigning it directly onto the
// element instance (`storeSource`/`source`) before appending it; there is no module-level singleton
// to import (see `store-source.ts`'s header for the rationale).
export { InspectorElement } from './InspectorElement.js';
export { RenderHudElement } from './RenderHudElement.js';
export { TimeTravelPanelElement } from './TimeTravelPanelElement.js';
export { SignalGraphPanelElement } from './SignalGraphPanelElement.js';

// ── Inspection poller (the inspector's redacted-snapshot adapter) ────────────
export {
  createInspectionStore,
  type InspectionStore,
  type InspectionStoreOptions,
} from './createInspectionStore.js';
