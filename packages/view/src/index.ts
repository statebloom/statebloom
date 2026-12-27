import { noteRuntimeCopy } from './duplicate-runtime-check.js';
export * from './signals.js';
export * from './virtual-list.js';
export { coalesce } from './coalesce.js';
export { bindProjection, type BindOptions, type DeltaSink } from './bind.js';
// The delta type `VirtualList.apply` / `DeltaSink.apply` take, re-exported so an adopter can type
// one without depending on `@statebloom/boundaries` directly.
export type { ProjectionDelta } from '@statebloom/boundaries';
// Shared abortable-fetch primitive: owns the `AbortController` bookkeeping for one in-flight
// request so a `mount*` controller does not hand-roll it.
export { createAbortHandle, type AbortHandle } from './abort-handle.js';
// The async-resource primitive built on `createAbortHandle`: `{data, loading, error}` signals plus
// one-in-flight cancellation for the REST/`apiFetch` path (not the synced/kernel path; see the
// module header and reactivity_api_gap_analysis.md §3).
export {
  createAsyncResource,
  type AsyncResource,
  type AsyncResourceOptions,
  type AsyncRun,
} from './async-resource.js';
// A shared debounce primitive for keystroke-driven filter/search inputs: collapses a burst of rapid
// `call()`s into one delayed invocation with the latest value. See the module header for why this
// is debounce (not throttle) and plain-callback-shaped (not signal-shaped).
export {
  createDebouncedCallback,
  DEFAULT_DEBOUNCE_MS,
  type DebouncedCallback,
} from './debounce.js';
// The contract for lazily importing, registering, prefetching, and rendering a component:
// `{data, loading, error}` signals plus a deduplicated `load()` (not `createAsyncResource`'s
// cancel-and-restart `run()`; see packages/view/DESIGN.md for why exactly-once loading under concurrency
// needs a different primitive), a fire-and-forget `preload()` that never produces an unhandled
// rejection, and a `dispose()` that mirrors `AsyncResource.dispose()`'s abort-without-mutating-state
// contract.
export {
  createLazyComponent,
  type LazyComponent,
  type LazyComponentOptions,
} from './lazy-component.js';
// ADR-0006: the Reactive Controller protocol and the headless host adapter the owned `mount*`
// controllers compose behavior on.
export {
  MountHost,
  type ControllerDispose,
  type MountHostOptions,
  type ReactiveController,
  type ReactiveControllerHost,
  type UpdateScheduler,
} from './reactive-controller.js';
export { MountHostFlushLoopError } from './define-view-errors.js';
// The shared base for compound primitives (ADR-0010): a non-template-rendering
// ReactiveControllerHost that Select and the RadioGroup/ToggleGroup/Accordion/Table family extend.
export { CompoundHostElement } from './compound-host-element.js';
// The dual-channel writer for default role/ARIA-state semantics. Exported because
// `CompoundHostElement.ariaDefaults` is `protected`: a consumer extending that base to build its own
// compound needs the type nameable, and `tsc`'s declaration emit requires it regardless.
export { AriaDefaults, type AriaDefaultAttribute } from './aria-defaults.js';
// The UI-state writer that page script cannot forge: `internals.states` plus `:state()`, used by
// every part that owns state. Exported for the same two reasons `AriaDefaults` is:
// `CompoundHostElement.customStates` is `protected`, so a consumer extending that base needs the type
// nameable, and `tsc`'s declaration emit requires it regardless. The public read side is
// `CompoundHostElement.hasCustomState(name)`; there is deliberately no public writer.
export { CustomStates } from './custom-states.js';
// The compound RadioGroup (ADR-0010 native compound parts). Root-level (not `overlays/`): a radio
// group has no popover/anchoring, so it lives beside `signals`/`render` rather than under the
// overlay subpath.
export {
  RadioElement,
  RadioGroupElement,
  RADIO_GROUP_CONTEXT,
  RADIO_GROUP_DEFAULT_TAG,
  defineRadioGroup,
  type RadioGroupChangeDetail,
  type RadioGroupContext,
  type RadioItemHandle,
} from './radio-group.js';
// The compound Toggle/ToggleGroup (ADR-0010 native compound parts). Root-level (not `overlays/`):
// like RadioGroup, a toggle group has no popover/anchoring. `ToggleElement` has a dual nature
// (standalone self-managed control, or a grouped part driven by `ToggleGroupContext`); see the module
// header for the detection mechanism.
export {
  ToggleElement,
  ToggleGroupElement,
  TOGGLE_GROUP_CONTEXT,
  TOGGLE_GROUP_DEFAULT_TAG,
  defineToggleGroup,
  type ToggleChangeDetail,
  type ToggleGroupChangeDetail,
  type ToggleGroupContext,
  type ToggleGroupItemHandle,
} from './toggle-group.js';
// The compound Accordion (ADR-0010 native compound parts). Root-level (not `overlays/`): like its
// siblings, an accordion has no popover/anchoring. Four parts (Root, item, trigger, panel), not two:
// `AccordionItemElement` carries `value` and generates the trigger/panel id pair unconditionally
// (independent of any Root ancestor); see packages/view/DESIGN.md for why. Focus model differs from
// RadioGroup/ToggleGroup: all triggers stay in the normal tab order (not roving), and arrows move
// focus only, per the APG accordion pattern.
export {
  AccordionElement,
  AccordionItemElement,
  AccordionPanelElement,
  AccordionTriggerElement,
  ACCORDION_CONTEXT,
  ACCORDION_DEFAULT_TAG,
  defineAccordion,
  type AccordionChangeDetail,
  type AccordionContext,
  type AccordionTriggerHandle,
} from './accordion.js';
// The draggable split-pane / window splitter. Root-level (not `overlays/`): like its
// ToggleGroup/RadioGroup/Accordion siblings it has no popover/anchoring; the panes and the handle
// are always-visible light DOM. Not a compound-parts family (ADR-0010): a splitter has exactly one
// stateful widget (the separator), so a single element upgrading `[data-resizable-pane]` /
// `[data-resizable-handle]` in place carries the whole pattern. `orientation` is the separator's,
// i.e. `aria-orientation` verbatim, which is the opposite of shadcn `Resizable`'s `direction`; see
// the module header. It generates the WCAG 2.2 SC 2.5.7 pointer step controls when the consumer
// authors none, so a drag-only splitter is not constructible.
export {
  ResizableElement,
  RESIZABLE_DEFAULT_TAG,
  defineResizable,
  type ResizableChangeDetail,
  type ResizableOrientation,
} from './resizable.js';
// The headless Table. Unlike Select/RadioGroup/ToggleGroup/Accordion (native compound parts,
// ADR-0010), Table is a data/config-driven factory (ADR-0010 §5) that composes `createVirtualList`
// for the virtualized body; it does not re-implement virtualization, selection, or grid keyboard
// nav. It adds sortable `aria-sort` column headers (plus an `onSort` hook), a caption (accessible
// name), and pass-through of virtual-list's selection/activate hooks. See the module header for the
// split. The query model (`TableColumnFilters`/`TableQuery` plus per-column
// `filterable`/`filterOptions`/`searchable`/`value`) is headless too: Table stores and reflects the
// query (`data-filtered`), and the consumer resolves it and feeds rows back.
export {
  createTable,
  type SortDirection,
  type TableColumn,
  type TableColumnFilters,
  type TableHandle,
  type TableOptions,
  type TableQuery,
  type TableSortState,
} from './table.js';
// The two as elements, for a page or framework that does not render lit templates: `<sb-virtual-list>`
// and `<sb-table>` are the containers, driven by one `configuration` property.
export {
  VIRTUAL_LIST_DEFAULT_TAG,
  VirtualListElement,
  defineVirtualList,
  type CursorChangeDetail,
  type EditCommitDetail,
  type GridConfiguration,
  type GridKeymap,
  type RowActivateDetail,
  type RowPreviewDetail,
  type SelectionChangeDetail,
  type VirtualListConfiguration,
  type WindowChangeDetail,
} from './virtual-list-element.js';
export {
  TABLE_DEFAULT_TAG,
  TableElement,
  defineTable,
  type SortChangeDetail,
  type TableConfiguration,
} from './table-element.js';
// `applyTableQuery`: the opt-in in-memory row model for Table's `TableQuery`. Table itself never
// calls this. It is a separate resolver for a consumer whose data lives in memory rather than a
// backend, so a backend-resolved consumer never pays for it (`sideEffects: false` plus ESM
// tree-shakes an unused export). Its only import from `./table.js` is type-only, so the dependency
// stays one-directional: `table.ts` does not import it. See `table-query.ts`'s module header.
export { applyTableQuery } from './table-query.js';
// The renderer's own templating primitive. A `Column.cell` may return a lit-html `TemplateResult`
// (e.g. a status/urgency badge), so consumers build rich cells with this instead of taking a direct
// dependency on lit-html, which stays an implementation detail of the owned renderer.
// `svg` is the SVG-namespaced sibling of `html`: an SVG fragment (bare `<path>`/`<circle>`/… with no
// enclosing `<svg>` in the same template) must be authored with this tag so lit-html creates the
// nodes in the SVG namespace. The Icon registry relies on it to keep each icon's inner paths as an
// interpolatable fragment inside a single shared `<svg>` wrapper.
export { html, nothing, svg, type TemplateResult } from 'lit-html';
// `ifDefined(x)` yields the attribute value when defined, else `nothing` (removes the attribute).
// Same runtime behaviour as the bare `x ?? nothing` idiom, but its directive typing is what
// lit-analyzer's `no-incompatible-type-binding` rule accepts when binding an optional value to a
// typed string DOM attribute like `title`/`name`/`placeholder`; plain `?? nothing` widens the type to
// include `nothing`'s Symbol and trips the rule. Re-exported through the owned boundary (app code
// never imports lit-html directives directly).
export { ifDefined } from 'lit-html/directives/if-defined.js';
// `live(x)` binds a property/attribute by comparing against the live DOM value instead of lit's
// last-committed one. Required for browser-mutable controls (checkbox `.checked`, `<select>`
// `.value`): the user's edit moves the DOM away from the committed value, so a plain binding whose
// value did not change writes nothing and a refused write never snaps the control back.
export { live } from 'lit-html/directives/live.js';
// A wrapping `render()` that auto-batches template-bound `@event=` handlers (`batch()` is otherwise
// opt-in discipline), exported in place of lit-html's raw `render` so every consumer gets
// transactional handler semantics with no template-authoring change. Same call signature, same DOM
// output for every non-event binding; see `./render` for the mechanism.
export { render } from './render.js';
// Curated, auto-batching-safe template directives beyond html/svg/render/nothing/ifDefined:
// `keyedRepeat` (the owned replacement for lit-html's `repeat()`, which honours `key=` while keeping
// the batching guarantee for handlers inside repeated items), `ref`/`createRef` (a stable DOM
// reference without selector-string plumbing) and `styleProperties` (inline styles written through
// the CSSOM, which a strict `style-src 'self'` CSP allows, in place of lit-html's `styleMap`).
// `classMap` is deliberately not curated; see `template-directives.ts`'s header for the directive
// inventory and packages/view/DESIGN.md for the alternatives it points at: the `cx` helper
// (`export { cx }` below) for class composition, and `cn` (`twMerge(clsx(...))`) in the consumer for
// Tailwind-conflict resolution.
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
// The check for a link whose URL comes from data: `undefined` for a URL that could run script. The
// components of this package and `@statebloom/ui` that write a link go through it.
export { safeUrl } from './safe-url.js';
export { trustedHtml, trustedUrl } from './script-sinks.js';
export {
  RovingTabindexController,
  type RovingTabindexOptions,
} from './roving-tabindex-controller.js';
// The single import site for `@floating-ui/dom`: a collision-aware (flip/shift/scroll-reposition)
// anchoring controller every floating primitive (popover/tooltip/menu/combobox) positions through,
// so no primitive imports floating-ui directly.
export {
  AnchorController,
  defaultAnchorEngine,
  type AnchorControllerOptions,
  type AnchorEngine,
  type Placement,
} from './anchor-controller.js';
// The single import site for Motion One (`motion`): a spring/gesture animation controller every
// animated primitive/view runs through, so no consumer imports `motion` directly (as
// AnchorController does for floating-ui). Also the AnimatePresence-equivalent enter/exit controller
// (exit animation completes before DOM removal) that delegates to it, the shared timing constants,
// and the keyframe/transition/gesture types consumers need. Those types are StateBloom's own, not
// re-exports of Motion's, so importing this barrel never type-checks Motion's `.d.ts` files (which
// fail under `skipLibCheck: false`; `lib-check.node.test.ts`).
export {
  AnimationController,
  DEFAULT_SPRING_BOUNCE,
  MOTION_DURATION_BASE,
  MOTION_DURATION_FAST,
  MOTION_DURATION_SLOW,
  MOTION_EASE_STANDARD,
  defaultAnimationEngine,
  springTransition,
  type AnimationBezier,
  type AnimationControllerOptions,
  type AnimationEasing,
  type AnimationEngine,
  type AnimationHandle,
  type AnimationKeyframeValue,
  type AnimationOptions,
  type AnimationPlaybackControls,
  type AnimationValueKeyframes,
  type DOMKeyframesDefinition,
  type OnHoverEndEvent,
  type OnHoverStartEvent,
  type OnPressEndEvent,
  type OnPressStartEvent,
  type SpringConfig,
} from './animation-controller.js';
// The low-ceremony authoring factory: one call generates the element and its signal-driven render
// wiring, with a `props` external-input channel, and the generated element is a
// `ReactiveControllerHost`. `DefineViewHost` is `state`'s second parameter, exported so an author who
// hoists `state` out of the `defineView` call into a standalone, explicitly-annotated function has a
// type to annotate it with. Both flush-loop error classes are thrown to adopters, so both are
// nameable here.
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
  type InlinePropContext,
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
  type ViewPropsOf,
  type ViewPropValue,
} from './define-view.js';
// ADR-0006 §2: the shared registration authority (idempotent and collision-aware, so callers need
// no `if (!customElements.get(name))` guard) plus the configurable tag-prefix resolver.
export {
  DEFAULT_TAG_PREFIX,
  configureTagPrefix,
  defineElement,
  getTagPrefix,
  tag,
  type DefineElementOptions,
} from './define-element.js';
// The dev render profiler: a `ReactiveController` that times each MountHost flush via the
// `hostUpdate`/`hostUpdated` edges and reports per-host render count and frame time to a small
// in-module registry the dev HUD (`<sb-render-hud>`) subscribes to. `installMountHostProfiler` is the
// dev-only opt-in seam (wired behind `import.meta.env.DEV`); not calling it leaves the whole subtree
// tree-shakeable, so production pays only a single null-check in `MountHost`'s constructor.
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
// Dev instrumentation that registers `defineView` instances with the profiler (shared render-metrics
// registry) and the inspector (per-instance inspection registry). Tree-shakes from production:
// nothing here is reachable unless the app calls an installer behind `import.meta.env.DEV`.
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
// Dev-only, state-preserving, custom-element-aware HMR for `defineView`. A repeated definition of a
// registered tag hot-swaps the implementation behind the stable constructor and re-renders live
// instances in place instead of triggering a full page reload. Tree-shakes from production: nothing
// here is reachable unless the app installs the hook (the create-statebloom Vite plugin does so only
// in dev). `setDefineViewHotReloadHook` stays internal (not re-exported) so its only importer
// (define-view-hmr.ts) drops with it. See the module header.
export {
  acceptDefineViewHotReload,
  applyDefineViewHotUpdate,
  drainDefineViewHotReloadReload,
  installDefineViewHotReload,
  uninstallDefineViewHotReload,
  type DefineViewHotUpdateResult,
  type ViteHotContext,
} from './define-view-hmr.js';
// The dev-only "unknown StateBloom element in the DOM" check. Registration is explicit and
// caller-driven (never a side effect), so a forgotten `defineX()` renders as a silent empty box; this
// scans and observes the DOM and emits one actionable `console.warn` per distinct unregistered tag.
// Tree-shakes from production: `define-element.ts`/`define-view.ts` import nothing from it, and
// nothing is reachable unless the app calls `installUnregisteredElementCheck` behind
// `import.meta.env.DEV` (as the create-statebloom scaffold does). A production-bundle test pins that.
export {
  installUnregisteredElementCheck,
  resetUnregisteredElementCheckState,
  unregisteredElementMessage,
  type UnregisteredElementCheckOptions,
} from './define-unregistered-element-check.js';
// The Web Components CG Context Protocol (`context-request`), implemented here without a
// `@lit/context` dependency but protocol-compatible with it on the wire (same event name and
// own-property `context`/`callback`/`subscribe` shape), so a StateBloom provider serves a Lit
// consumer and vice versa. A `ContextProvider`/`ContextConsumer` reactive-controller pair (plus the
// `consume()` signal helper) over composed DOM events, with no module-level state, so two
// application roots on one page resolve independently, and a `Signal<T>` provided over context
// propagates reactively to consumers.
export {
  ContextConsumer,
  ContextProvider,
  ContextRequestEvent,
  consume,
  createContext,
  type Context,
  type ContextCallback,
  type ContextConsumerOptions,
  type ContextValueSource,
} from './context.js';
// The icon-registry mechanism: a name-keyed svg-fragment registry (`registerIcons`), the `icon()`
// wrapper template, and `IconSize`/`iconClass` spacing-token sizing. The icon catalog itself (names,
// path data, any semantic-action mapping) belongs to the host, which registers it once via
// `registerIcons` at boot. A root-barrel export rather than a dedicated subpath like
// `forms`/`overlays`, because it is one small file. See `./icon.js`'s module header for the
// module-level-not-per-instance reasoning and the fail-loud (dev/test) / fail-soft (production)
// unregistered-name contract.
export {
  icon,
  iconClass,
  registerIcons,
  type IconCatalogEntry,
  type IconDefinition,
  type IconOptions,
  type IconSize,
} from './icon.js';
// The per-key-signals helper recommended by `reactivity_api_gap_analysis.md` §3 item 4: turns a
// plain object into a bag of per-key `Signal`s built entirely on `signal()` (no new core reactive
// primitive). Local ephemeral view state only (shallow, one level, no Proxy, no deep reactivity);
// synced, durable, or shared structured data belongs to `@statebloom/local-first`. See the module
// header for the scope boundary and why this is not a Solid-style `createStore`.
export { fromObject, type SignalBag } from './from-object.js';
// The typed-action state-machine primitive: a pure `(model, action) => model` fold behind a
// `.set`-less `ReadonlySignal` plus a `dispatch`. Like `fromObject` above, it is built entirely on
// `signal()`/`untrack()`/`readonly()` and adds no new core reactive primitive, so it lives in its own
// sibling module rather than in `signals.ts`. Design boundary: the fold returns the next model and
// nothing else, with no effect channel and no injected-dependency parameter (read upstream signals
// directly inside `apply`, which runs untracked). See `./reducer-signal.js`'s header for the
// queueing/reentrancy/`batch` contract and the deliberately un-suppressed read-and-dispatch cycle.
export { reducerSignal } from './reducer-signal.js';
// The general per-key incrementality combinator, `keyedMap`. Turns a live array `source` (any
// `Signal`/`ReadonlySignal`/`Computed`-shaped callable) into an identity-keyed collection where a
// value change on one key notifies only that key's subscribers, while insert / remove / reorder
// notify the collection's `entries()`/`keys()` instead. Like `fromObject` and `reducerSignal` above,
// it is built entirely on `signal()`/`effect()`/`batch()`/`untrack()`/`readonly()`/`onCleanup()` and
// adds no new core reactive primitive, so it lives outside `signals.ts`. It is separate from
// `fromObject` (the static, fixed-key-set case; this is the dynamic one with real disposal to do)
// and independent of `vlist-identity.ts` (rank<->id remapping for the vlist selection/editor state,
// which owns no signals and shares no logic with this). See `./keyed-map.js`'s header for the
// notification-channel split, the owner-scope mechanism used for the mapper form's disposal, and the
// duplicate-key contract.
export { keyedMap, type KeyedEntry, type KeyedMap, type KeyedMapOptions } from './keyed-map.js';
// The shared, `clsx`-shaped, dependency-free class-name composition helper, which
// `template-directives.ts` points at in place of lit-html's `classMap`. It is not a re-export of the
// `clsx` npm package (this package keeps its two external dependencies); a `cn`
// (`twMerge(clsx(...))`, Tailwind-conflict resolution) stays outside this package. See `cx.ts`'s header.
export { cx, type CxInput } from './cx.js';
// Two helpers for a hand-written element's `connectedCallback`, used by every element this package and
// `@statebloom/ui` ship: `upgradeProperties` applies what a host assigned before the tag was defined,
// and `setDefaultDisplay` gives the tag a `display` that `hidden` and the host's own style still beat.
export { setDefaultDisplay } from './default-display.js';
export { upgradeProperties } from './upgrade-properties.js';
// The shared `sr-only`-equivalent class primitive, with an explicit `focusable` mode for a
// hidden-until-focused control. See the module header for why it lives in `packages/view` rather
// than `packages/ui` (dependency direction) and the Tailwind purge problem that placement avoids.
export { visuallyHiddenClass, type VisuallyHiddenOptions } from './visually-hidden.js';
// The single announcer primitive for transient screen-reader messages: a polite/assertive
// live-region pair created once per document, with cross-source de-duplication and an explicit
// workaround so the same text can speak again. See packages/view/DESIGN.md for the design rationale.
// Root-level (like `debounce`/`fromObject`), not under `overlays/`, because it is not
// overlay-specific. `overlays/toaster-element.ts` speaks every toast through it. See
// packages/view/DESIGN.md, `overlays/toaster-element.ts`, for the rationale.
export {
  ANNOUNCE_DEDUPE_WINDOW_MS,
  ANNOUNCE_REPEAT_DELAY_MS,
  announce,
  mountAnnouncer,
  teardownAnnouncer,
  type AnnouncePoliteness,
  type AnnounceOptions,
} from './announcer.js';
// The Bypass Blocks skip-to-content link: visually hidden until focused (built on
// `visuallyHiddenClass({ focusable: true })`), moving focus directly into a landmark on activation
// rather than merely scrolling to it. See the module header for the landmark-focusability
// requirement placed on the caller and the router-interaction analysis.
export { skipLink, type SkipLinkOptions } from './skip-link.js';
// The single writing-direction resolver behind StateBloom's RTL posture
// (`guides/design_system_authoring.md` §5j). Layout mirrors via logical CSS properties and
// needs no JS; only direction-sensitive keyboard handling (horizontal arrow keys) calls this. See the
// module header for why it reads computed style first and an ancestor `dir` attribute only as a
// fallback.
export { resolveTextDirection, type TextDirection } from './text-direction.js';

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
