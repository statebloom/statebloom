// The `@statebloom/view/element` entry point: what a published element is made with (ADR-0041). The
// elements of `@statebloom/ui` and the configurable ones of this package are declared through it, and a
// design system built the same way can use it. An application component uses `defineView`.
//
// It is on no other entry point: the root entry stays as large as an application needs.

/**
 * What the event `item-activate` carries, by element. `<sb-command>` adds its entry, and a package with
 * another element that fires the event adds its own:
 *
 * ```ts
 * declare module '@statebloom/view/element' {
 *   interface ItemActivateDetails {
 *     readonly breadcrumb: BreadcrumbItemActivateDetail;
 *   }
 * }
 * ```
 */
// oxlint-disable-next-line typescript/no-empty-object-type -- filled by declaration merging
export interface ItemActivateDetails {}

declare global {
  interface HTMLElementEventMap {
    'item-activate': CustomEvent<ItemActivateDetails[keyof ItemActivateDetails]>;
  }
}

export {
  declaredElement,
  type ControlAdditions,
  type DeclaredElement,
  type DeclaredElementClass,
} from './declared-element.js';
export type { OutsideLabel } from './outside-label.js';
export {
  declaredOptions,
  type DeclaredOptionsClass,
  type DeclaredOptionsElement,
} from './declared-options.js';
export type { Additions } from './element-additions.js';
export {
  declareElement,
  type AnyElementDeclaration,
  type DeclaredEvent,
  type ElementContent,
  type ElementControl,
  type ElementDeclaration,
  type ElementEvents,
  type ElementOptions,
  type ElementPropDeclaration,
  type ElementProps,
  type EventsOf,
  type FactoryOptions,
  type TextOption,
} from './element-declaration.js';
export { elementFactory } from './element-factory.js';
// For an element that draws a glyph of its own where the host's catalog has none.
export { iconWithFallback } from './icon.js';
// For an option that takes attribute names from the caller, which no template binding sees.
export { setCheckedAttribute } from './script-sinks.js';
// For `statebloom-templates`, which checks html`` templates with `tsc`.
export type {
  AttributesWithoutProperty,
  TemplateChecks,
  templateSurface,
} from './template-checks.js';
