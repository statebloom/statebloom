// The root entry point of `@statebloom/view`: the core, what the author of a component calls (ADR-0044 §4).
// Everything else has a named subpath (`package.json` `exports`, one row each in the README).
//
// Rules:
//   - A plain re-export curation, no logic. Every name is sourced from its own leaf module. None may
//     lead to `anchor-controller.js` or `animation-controller.js`: a page that loads this entry through
//     an import map fetches the whole module graph, with no tree-shaking, and would fetch
//     `@floating-ui/dom` or `motion` with it. `subpath-graph.node.test.ts` holds that on the source,
//     `pnpm check:create-statebloom-nobuild` in a browser on the built output.
//   - A name is core or advanced, never both: it is here or on one subpath. `/signals` and `/announcer`
//     are the two exceptions; their files say why.
//   - `entry-surface.node.test.ts` lists the values, so a new one is a decision and not a side effect. A
//     name can join later without breaking anyone and can never leave, so one that is in doubt stays out.
//   - A type that the signature of a core function names is core too, unless it only has a use beside
//     the values of a subpath. `ReactiveController`, `ReactiveControllerHost` and `UpdateScheduler` are
//     in `/controllers`: code that writes a controller names them, a component gets `DefineViewHost`.
//     `FormAssociation` and `FormViewHost` are in `/forms`, with the `formValue()` that makes them.
//   - Names are chosen one by one, not by module. What a hand-written element, a design system or a test
//     needs beside the names here is on a subpath: `getTagPrefix`, `iconClass` and the `MOTION_*` tokens
//     on `/element`, `unmountAnnouncer` on `/announcer`, `MountHostFlushLoopError` on `/controllers`.
//   - `render` is this package's auto-batching wrapper, never lit-html's raw export (see
//     `render.ts`'s header).
//
// The reasoning for each included and excluded name: packages/view/DESIGN.md, `index.ts`.
import { noteRuntimeCopy } from './duplicate-runtime-check.js';
export {
  DefineViewFlushLoopError,
  InvalidAttributeValueError,
  defineView,
  enumProp,
  eventType,
  type DefinedViewClass,
  type DefinedViewElement,
  type DefineViewHost,
  type DefineViewInstrumentationTarget,
  type DefineViewOptions,
  type ElementOf,
  type InlinePropContext,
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
  type ViewPropsOf,
  type ViewPropValue,
} from './define-view.js';
export { onRenderError } from './render-errors.js';
// The type of `DefineViewHost.ariaDefaults`, sourced from its own leaf module (which imports
// nothing at all). Costs no bytes: `define-view.js` already imports this module as a value.
export { AriaDefaults, type AriaDefaultAttribute } from './aria-defaults.js';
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
  type NamedNodeOptions,
  type ReadonlySignal,
  type Signal,
  type SignalOptions,
} from './signals.js';
export { html, nothing, svg, type TemplateResult } from 'lit-html';
export { ifDefined } from 'lit-html/directives/if-defined.js';
// `live` binds a property a user can change (a checkbox's `.checked`, an input's `.value`) by
// comparing against the element's current value, so a re-render restores a value the user changed.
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
export { watch } from './watch.js';
export { safeUrl } from './safe-url.js';
export { trustedHtml, trustedUrl } from './script-sinks.js';
export { fromObject, type SignalBag } from './from-object.js';
export { cx, type CxInput } from './cx.js';

// Registration (ADR-0006 §2): idempotent and collision-aware, so callers need no
// `if (!customElements.get(name))` guard, with a configurable tag prefix.
export { setTagPrefix, defineElement, tag, type DefineElementOptions } from './define-element.js';
export {
  icon,
  registerIcons,
  type IconCatalogEntry,
  type IconDefinition,
  type IconOptions,
  type IconSize,
} from './icon.js';
export { visuallyHiddenClass, type VisuallyHiddenOptions } from './visually-hidden.js';
export { resolveTextDirection, type TextDirection } from './text-direction.js';

// What the page around the components needs: a message for screen readers, the link past the
// navigation, and the development warning for an element nobody registered. An application calls the
// check only behind `import.meta.env.DEV`, so its production bundle has none of it
// (`define-unregistered-element-check.prod-bundle.node.test.ts`).
export { announce, type AnnounceOptions, type AnnouncePoliteness } from './announcer.js';
export { skipLink, type SkipLinkOptions } from './skip-link.js';
export {
  installUnregisteredElementCheck,
  type UnregisteredElementCheckOptions,
} from './define-unregistered-element-check.js';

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
