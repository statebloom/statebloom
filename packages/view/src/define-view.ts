// The low-ceremony authoring factory: `defineView({ state, template })` generates the element and
// its wiring behind one call. Signals are read directly in the template, with surgical, Solid-style
// updates. For a component whose state is entirely internal, it replaces the
// custom-element class + `mount*` controller + `el.options` setter split.
//
// Design decisions:
//   - No separate "api" argument to the template. It receives what `state()` returns (plus the
//     read-tracked prop accessors), and a `Signal<T>` carries `.set`, so handlers colocate as
//     `@click=${() => count.set(count() + 1)}`.
//   - Light DOM by default (the core is headless, so page CSS has to reach it): `render()` targets the
//     element itself. Capability 5 below is the exception.
//   - Registration is explicit and caller-driven, never a module side effect. Passing `tag`
//     registers inside the `defineView(...)` call through the guarded `defineElement` (ADR-0006
//     §2, §3); omit `tag` to get the class back and register it yourself.
//
// Five optional capabilities, each additive:
//   1. External inputs. `props` (a record of defaults) makes each input an observed kebab-cased
//      attribute, a settable property, and a read-tracked `ReadonlySignal` for `state()` and
//      `template()`. The element owns the write: consumers write the property or the attribute,
//      never the signal. String, number and boolean inputs only.
//   2. Controller hosting. The element is a `ReactiveControllerHost`. One `effect()` fans
//      `hostUpdate`, evaluates `template()`, commits, then fans `hostUpdated`, in Lit's order;
//      `requestUpdate()` bumps a tick signal that effect always reads.
//   3. Render scheduler. `schedule` (`MountHost`'s `UpdateScheduler` shape, synchronous by default)
//      defers only the DOM commit and its `hostUpdated` fan-out, coalesced to the latest template.
//      `template()` still runs synchronously in the tracked effect on every write, or the effect
//      would stop tracking. `updateComplete` resolves when the deferred commit lands and settles
//      `false` on disconnect. Covered by "render scheduler" in `define-view-render.test.ts`.
//      `state(props, host)` also receives the host, so a factory can attach its own controller;
//      `template()` never receives it.
//   4. Form association. `formAssociated: formValue({ default })` makes the element a form control.
//      The code is in `forms/form-value.ts` and reaches a bundle only with `formValue`: this module
//      hands it the generated class and registers the class it returns.
//   5. Shadow root. `shadow: shadowRoot({ styles })` renders into a shadow root with live slots. The code
//      is in `shadow.ts` and reaches a bundle in the same way.
//
// Module layout: this file holds `defineView`, `enumProp` and `eventType` and re-exports the types
// (`define-view-types.ts`), the two error classes (`define-view-errors.ts`) and the dev hook setters
// (`define-view-hooks.ts`). `defineView` sequences definition validation
// (`define-view-definition.ts`, `define-view-form-check.ts`), the element class
// (`define-view-element.ts`, `define-view-instance.ts`, `define-view-hot-steps.ts`, `define-view-inputs.ts`, `define-view-attributes.ts`,
// `define-view-inspection.ts`), the classes `shadow` and `formAssociated` make of it, the reserved-name
// guard, the dev diagnostics and registration.
//
// Rejected alternatives and trade-offs: packages/view/DESIGN.md, `define-view.ts`.
// Dev-only, like the check below.
import { installCapturedChildrenCheck } from './captured-children-check.js';
import { defineElement } from './define-element.js';
// The dev-only callback-prop interception diagnostic. Reached only from the bare
// `process.env.NODE_ENV` branch near the end of `defineView`, so a production bundle drops it.
import { installCallbackCollisionCheck } from './define-view-callback-collision-check.js';
import { resolveViewDefinition } from './define-view-definition.js';
// Dev-only, like the check above.
import { assertFormAssociation } from './define-view-form-check.js';
import { createDefinedViewClass, reservedViewInputNames } from './define-view-element.js';
import { viewHotReload } from './define-view-hot-steps.js';
import { installInputPrototypeAccessors } from './define-view-inputs.js';
import type {
  DefinedViewConstructor,
  DefineViewOptions,
  ViewCssStates,
  ViewEventDeclaration,
  ViewEventInit,
  ViewEvents,
  ViewProperties,
  ViewPropDeclaration,
  ViewProps,
  ViewPropValue,
  InlinePropContext,
  ViewPropsOf,
} from './define-view-types.js';

export { DefineViewFlushLoopError, DefineViewInvalidAttributeError } from './define-view-errors.js';
export {
  setDefineViewHotReloadHook,
  setDefineViewInstrumentationHook,
} from './define-view-hooks.js';
export type {
  DefinedViewConstructor,
  DefinedViewElement,
  DefineViewHost,
  DefineViewHotReloadDecision,
  DefineViewHotReloadHook,
  DefineViewHotReloadRegistration,
  DefineViewInstrumentationTarget,
  DefineViewOptions,
  ElementOf,
  HotReloadInstanceControls,
  InputAccessors,
  InlinePropContext,
  InputDescriptor,
  InspectionValue,
  PropAccessors,
  Renderable,
  StateFieldDescriptor,
  ViewCssStates,
  ViewCssStateWriter,
  ViewEventDeclaration,
  ViewEvents,
  ViewProperties,
  ViewPropDeclaration,
  ViewPropEntry,
  ViewProps,
  ViewPropsOf,
  ViewPropValue,
} from './define-view-types.js';

/**
 * Constructor for the common "constrained string enum" case: a strictly typed alternative to
 * hand-writing `{ default: ..., validate: (v): v is 'a' | 'b' => ... } satisfies
 * ViewPropDeclaration<'a' | 'b'>`. `values` is inferred as a literal tuple via a `const` type
 * parameter, so the returned declaration's type parameter is the literal union of `values` (never a
 * bare `string`), with no `any`/`as` widening anywhere in this path.
 *
 * ```ts
 * props: { status: enumProp(['active', 'inactive'] as const, 'active') }
 * // → ViewPropDeclaration<'active' | 'inactive'>; inputs.status is ReadonlySignal<'active' | 'inactive'>
 * ```
 */
export function enumProp<const T extends readonly [ViewPropValue, ...ViewPropValue[]]>(
  values: T,
  defaultValue: T[number]
): ViewPropDeclaration<T[number]> {
  const allowed = new Set<ViewPropValue>(values);
  return {
    default: defaultValue,
    validate: (value: T[number]): value is T[number] => allowed.has(value),
  };
}

/**
 * Declare a dispatched custom event, with its detail type as an explicit type argument (there is no
 * value to infer one from). The companion to `events`, as {@link enumProp} is to
 * `props`.
 *
 * ```ts
 * events: {
 *   'value-change': eventType<{ value: string }>(),   // host.emit('value-change', { value: 'x' })
 *   'overlay-close': eventType({ cancelable: true }), // host.emit('overlay-close')
 * }
 * ```
 *
 * Two overloads exist because one signature with `D = void` fails. The `events` property is contextually typed by
 * `E`'s constraint, `Record<string, ViewEventDeclaration<unknown>>`, and a contextual return type
 * is
 * an inference site, so a single `<D = void>` signature resolves `D` to `unknown` from the context
 * instead of falling back to its default. `host.emit('ping')` then demands a detail argument for an
 * event that has no detail. The detail-less overload's concrete `ViewEventDeclaration<void>` return
 * type has nothing to infer, so the context cannot reach it; an explicit type argument skips that
 * overload (it declares none) and lands on the generic one.
 */
export function eventType(init?: ViewEventInit): ViewEventDeclaration<void>;
export function eventType<D>(init?: ViewEventInit): ViewEventDeclaration<D>;
export function eventType<D>(init: ViewEventInit = {}): ViewEventDeclaration<D> {
  // The single cast the phantom costs: `init` has no `detail` at runtime and never needs one;
  // `emit` reads only `bubbles`/`cancelable`/`composed` from it.
  return init as ViewEventDeclaration<D>;
}

/**
 * Build (and optionally register) a custom-element class from a `{ state, template }` pair (plus an
 * optional `props` input channel). The generated element creates its state once on first connect,
 * renders the template into its own light DOM (or, with `shadow`, its shadow root) through an
 * {@link effect} so signal writes re-render it, and disposes that effect on disconnect so a
 * post-removal write never touches detached DOM. It also
 * implements {@link ReactiveControllerHost}, so reactive controllers attach directly. Returns the class
 * for direct `new`/registration, typed from the definition: its instances carry the declared
 * `props`/`properties` as typed properties and the declared `events` as typed listeners (see
 * {@link DefinedViewConstructor}; name the instance type with `ElementOf<typeof View>`).
 */
export function defineView<
  S,
  P extends ViewProps = Record<never, never>,
  R extends ViewProperties = Record<never, never>,
  E extends ViewEvents = Record<never, never>,
  C extends ViewCssStates = Record<never, never>,
  V extends Record<string, unknown> = Record<never, never>,
  T = never,
>(
  options: DefineViewOptions<S, P, R, E, C, T> & InlinePropContext<V>
): DefinedViewConstructor<P & ViewPropsOf<V>, R, E, T> {
  // `V` only types the result and the inline callbacks; the definition is built from `P` alone.
  // `T` types `host.field`, which the class `formAssociated` returns has.
  const definition = resolveViewDefinition(options as unknown as DefineViewOptions<S, P, R, E, C>);
  // The branch folds in a production bundle; see the one below.
  try {
    if (process.env.NODE_ENV !== 'production') assertFormAssociation(definition);
  } catch (error) {
    if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
      throw error;
    }
  }
  // No DOM (SSR, a node-environment test): a component module that calls `defineView` at module
  // scope must still import. Validate the definition (above), register nothing, and hand back an
  // inert class whose construction (a real use of the element) names the cause instead of the bare
  // `ReferenceError: HTMLElement is not defined` the generated class would raise here.
  if (typeof HTMLElement === 'undefined')
    return inertViewClass<P & ViewPropsOf<V>, R, E, T>(options.tag);
  let DefinedView = createDefinedViewClass(definition);
  // The shadow root first: a field looks for its control in it.
  for (const option of [options.shadow, options.formAssociated]) {
    if (option !== undefined) {
      DefinedView = option.extend(
        DefinedView as CustomElementConstructor,
        definition
      ) as typeof DefinedView;
    }
  }
  const { eventDeclarationOf, propEntries, propertyEntries } = definition;

  // Reject an input name that collides with a reserved element member (a DefinedView internal
  // instance field, or a member on the DefinedView/HTMLElement prototype chain) at definition time,
  // before registration, so a corrupt element never gets registered.
  const reserved = reservedViewInputNames(DefinedView);
  for (const key of [...propEntries, ...propertyEntries].map(([k]) => k as string)) {
    if (reserved.has(key)) {
      throw new Error(
        `defineView: input "${key}" collides with a reserved element member or internal field ` +
          `(the DefinedView/HTMLElement prototype chain or an internal instance field). Rename the input.`
      );
    }
  }

  // The inputs' settable properties, once per definition on the prototype. Runs after the check
  // above, which walks this same prototype.
  installInputPrototypeAccessors(DefinedView.prototype, definition);

  // Dev-only: warn when a host intercepts a declared callback-property as an event registration
  // (see `define-view-callback-collision-check.ts`). The branch is a bare `process.env.NODE_ENV`
  // read, unlike `isProductionEnvironment()`'s runtime-safe `globalThis` form: only the bare
  // expression is what bundlers statically replace, so only it lets a production build fold this
  // branch and drop the whole module (verified by
  // `define-view-callback-collision-check.prod-bundle.node.test.ts`). It is `try`-wrapped rather than
  // `typeof process`-guarded because Vite's dev server replaces the expression without defining a
  // `process` global, so a `typeof` guard would switch the diagnostic off in the browser dev loop
  // it exists for. The one environment that reaches the `catch` is an unbundled consumer with no
  // `process` at all (a no-build import map): it has no dev/production signal, so it gets no
  // instrumentation. Any other error is rethrown.
  try {
    if (process.env.NODE_ENV !== 'production') {
      installCallbackCollisionCheck(DefinedView, propertyEntries, eventDeclarationOf);
      if (options.shadow === undefined) installCapturedChildrenCheck(DefinedView);
    }
  } catch (error) {
    if (typeof process !== 'undefined' || (error as Error | null)?.name !== 'ReferenceError') {
      throw error;
    }
  }

  if (options.tag !== undefined) {
    // Dev-only HMR. When the hook is installed, a re-definition of an already-registered tag is a
    // hot update, not a registration collision: the hook swaps the live implementation behind the
    // stable class (which the platform forbids re-registering), and that stable class is returned
    // instead of registering this one (`registerHotDefinition` in `define-view-hot-steps.ts`). A
    // first-seen tag falls through to the normal `defineElement` path below. `viewHotReload` is
    // `undefined` in a production build, which compiles this step out.
    const hotClass = viewHotReload?.define(options.tag, definition, DefinedView);
    if (hotClass !== undefined)
      return hotClass as unknown as DefinedViewConstructor<P & ViewPropsOf<V>, R, E, T>;
    // Delegates to the shared registration authority (ADR-0006 §2): a different constructor already
    // holding `options.tag` throws a descriptive error in dev/test, and warns and keeps the first
    // registration in production.
    defineElement(options.tag, DefinedView);
  }
  return DefinedView as unknown as DefinedViewConstructor<P & ViewPropsOf<V>, R, E, T>;
}

/** What {@link defineView} returns without a DOM. */
function inertViewClass<P extends ViewProps, R extends ViewProperties, E extends ViewEvents, T>(
  tag: string | undefined
): DefinedViewConstructor<P, R, E, T> {
  const name = tag ?? '(no tag)';
  return class InertView {
    constructor() {
      throw new Error(
        `defineView("${name}"): no DOM (HTMLElement is undefined) — this ran during SSR or in a ` +
          'node test environment, where defineView registers nothing. Create the element in the ' +
          'browser, or use a DOM test environment (happy-dom, jsdom).'
      );
    }
  } as unknown as DefinedViewConstructor<P, R, E, T>;
}
