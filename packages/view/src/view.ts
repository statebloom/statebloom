// The lean `@statebloom/view/view` entry point for ordinary reactive custom-element authoring: the
// runtime minus `AnchorController`/`AnimationController`. The root barrel's `export … from`
// evaluates `@floating-ui/dom` and `motion` for any importer, and a browser import-map consumer
// loading a module directly cannot tree-shake them away, so it imports this entry instead.
//
// Rules:
//   - A plain re-export curation, no logic. Every name is sourced from its own leaf module, never
//     from `./index.js` or a module that reaches `anchor-controller.js`/`animation-controller.js`,
//     so this entry must never pull in `@floating-ui/dom` or `motion`.
//     `pnpm check:create-statebloom-nobuild` (`scripts/create-statebloom-nobuild-check.mjs`, on
//     demand) asserts that on the built output: it loads this entry in a real browser with no
//     import-map entry for either package, so reaching one fails the load.
//   - Scope: "the runtime minus the two heavy controllers". A module belongs here when it is a leaf
//     that does not lead to either controller; the test is the module graph, not the name count.
//   - A module exported here is exported at root-barrel parity: `icon()` without `registerIcons()`,
//     or `defineElement()` without `configureTagPrefix()`, would be a capability a consumer cannot
//     configure.
//   - `defineView` ships with its complete public type surface (`DefineViewHost`, `AriaDefaults`,
//     `AriaDefaultAttribute`).
//   - `render` is this package's auto-batching wrapper, never lit-html's raw export (see
//     `render.ts`'s header).
//
// Excluded: `MountHost`/`ReactiveController`/`ReactiveControllerHost`, the two heavy controllers,
// forms/overlays/table/virtual-list/latency-budget/context/announcer, and dev-only
// instrumentation/HMR/unregistered-element-check helpers.
//
// The reasoning for each included and excluded name: packages/view/DESIGN.md, `view.ts`.
import { noteRuntimeCopy } from './duplicate-runtime-check.js';
export {
  DefineViewFlushLoopError,
  DefineViewInvalidAttributeError,
  defineView,
  enumProp,
  eventType,
  type DefinedViewConstructor,
  type DefinedViewElement,
  type DefineViewHost,
  type DefineViewInstrumentationTarget,
  type DefineViewOptions,
  type ElementOf,
  type InputAccessors,
  type InputDescriptor,
  type InspectionValue,
  type PropAccessors,
  type Renderable,
  type StateFieldDescriptor,
  type ViewCssStates,
  type ViewCssStateWriter,
  type ViewEventDeclaration,
  type ViewEvents,
  type ViewProperties,
  type ViewPropDeclaration,
  type ViewPropEntry,
  type ViewProps,
  type ViewPropValue,
} from './define-view.js';
// The type of `DefineViewHost.ariaDefaults`, sourced from its own leaf module (which imports
// nothing at all, so it can route through neither controller). Matches the root barrel's pair in
// `index.ts`. Costs no bytes: `define-view.js` already imports this module as a value.
export { AriaDefaults, type AriaDefaultAttribute } from './aria-defaults.js';
// The `MountHost` loop-guard error, for a `/view` consumer catching it from a controller
// its `state()` factory attached. Sourced from the errors leaf, which `define-view.js` already imports,
// so it adds no module to this entry's graph.
export { MountHostFlushLoopError } from './define-view-errors.js';
// `untrack` is the fix SB203 and SB205 name, `batch` groups writes in a handler, `onCleanup` disposes
// what an `effect` set up, and `readonly` hands a signal out without its setter. All four are in
// `signals.js`, which this entry already loads.
export {
  batch,
  computed,
  effect,
  onCleanup,
  readonly,
  signal,
  untrack,
  type Computed,
  type Dispose,
  type ReadonlySignal,
  type Signal,
} from './signals.js';
export { html, nothing, svg, type TemplateResult } from 'lit-html';
export { ifDefined } from 'lit-html/directives/if-defined.js';
// `live` binds a property a user can change (a checkbox's `.checked`, an input's `.value`) by
// comparing against the element's current value, so a re-render restores a value the user changed.
// Same source as the root barrel's export.
export { live } from 'lit-html/directives/live.js';
export { render } from './render.js';
export {
  createRef,
  keyedRepeat,
  ref,
  type KeyedRepeatItemTemplate,
  type KeyedRepeatKeyFn,
  type Ref,
  type RefOrCallback,
} from './template-directives.js';
export { styleProperties, type StyleProperties } from './style-properties.js';
export { safeUrl } from './safe-url.js';
export { trustedHtml, trustedUrl } from './script-sinks.js';
export { fromObject, type SignalBag } from './from-object.js';
export { cx, type CxInput } from './cx.js';
// What a hand-written element's `connectedCallback` needs to behave under any host: the properties
// assigned before its tag was defined, and a `display` of its own that `hidden` still beats.
export { setDefaultDisplay } from './default-display.js';
export { upgradeProperties } from './upgrade-properties.js';

// Leaf modules that `@statebloom/ui` factories (`avatar`, `checkbox`, `input`, `switch`, `textarea`,
// `tabs`, `slider`) need, so those factories can import from this entry instead of the root barrel.
// Each is sourced from its own leaf module, as every export above is, and each mirrors the root
// barrel's export set for that module exactly (see "Scope" above for why parity rather than the
// callers' minimum).
export {
  DEFAULT_TAG_PREFIX,
  configureTagPrefix,
  defineElement,
  getTagPrefix,
  tag,
  type DefineElementOptions,
} from './define-element.js';
export {
  icon,
  iconClass,
  registerIcons,
  type IconCatalogEntry,
  type IconDefinition,
  type IconOptions,
  type IconSize,
} from './icon.js';
export { visuallyHiddenClass, type VisuallyHiddenOptions } from './visually-hidden.js';
export { resolveTextDirection, type TextDirection } from './text-direction.js';
// The motion tokens, for timing a native `Element.animate` (the `@statebloom/ui` drawer slide)
// without `AnimationController`. Sourced from the dependency-free `motion-tokens.ts`, never from
// `animation-controller.ts`, so this entry still does not reach `motion`.
export {
  MOTION_DURATION_BASE,
  MOTION_DURATION_FAST,
  MOTION_DURATION_SLOW,
  MOTION_EASE_STANDARD,
} from './motion-tokens.js';

// Dev-only duplicate-runtime-copy warning (`duplicate-runtime-check.ts`). The branch is a bare
// `process.env.NODE_ENV` read inside a `try`, for the reasons given at `signals.ts`'s NODE_ENV gate:
// only the bare expression folds in a production bundle, and a `typeof process` guard would switch
// the warning off in Vite's dev server.
try {
  if (process.env.NODE_ENV !== 'production') {
    noteRuntimeCopy();
  }
} catch (error) {
  if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
    throw error;
  }
}
