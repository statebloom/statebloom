// The type declarations of `defineView`'s contract. `define-view.ts` re-exports every public name
// declared here, so this module is not an entry point and adds nothing to the published surface.
// The declarations live apart from `define-view.ts` so the implementation modules
// (`define-view-definition.ts`, `define-view-element.ts`, …) can use them without an import cycle back
// to the module that exports `defineView` itself.
import type { nothing, TemplateResult } from 'lit-html';
import type { Dispose, ReadonlySignal } from './signals.js';
import type { AriaDefaults } from './aria-defaults.js';
import type {
  ReactiveController,
  ReactiveControllerHost,
  UpdateScheduler,
} from './reactive-controller.js';
import type { FormAssociation, FormViewHost, FormViewMembers } from './forms/form-value-types.js';
import type { RenderCause } from './render-cause.js';
import type { ViewShadow } from './shadow.js';
import type { AttributeName, TemplateSurface } from './template-checks.js';

/** The value types a `defineView` prop may default to: the web-platform attribute-coercion set. An
 * attribute is always a string; the default's runtime type selects the coercion (see `coerceDeclaredAttr`). */
export type ViewPropValue = string | number | boolean;

// --- Validated, configurable attribute-backed inputs
// ----------------------------------------------
//
// A `props` entry may be a bare `ViewPropValue` default (`props: { count: 0, active: false, name:
// '' }`); `ViewPropEntry` below is a union that keeps the bare shape as one of its two members.
// `ViewPropDeclaration` is the second, richer shape the same `props` map may hold per key, for an
// input that wants custom conversion, validation, a non-default attribute name, or opt-in
// property→attribute reflection, none of which the bare shape can express. Authors mix both freely
// in one `props` object: `props: { label: 'x', volume: { default: 50, validate: ... } }`.

/**
 * The richer, per-key `props` declaration. Every field beyond `default` is optional and additive
 * over the bare-default shape; a declaration with none of them set behaves the same as the bare
 * default it wraps (`{ default: 0 }` ≡ `0`).
 */
export interface ViewPropDeclaration<T extends ViewPropValue = ViewPropValue> {
  /**
   * Override the observed attribute name (default: the auto camelCase→kebab-case conversion,
   * `camelToKebab`, as for the bare-default shape). Two props in one `defineView` call resolving to
   * the same attribute name (whether by custom `attribute` or by coincidence) is a definition-time
   * error (never a silent last-write-wins). Lower case, as HTML reads every attribute name; the type
   * keeps the literal, so a template that writes the attribute can be checked.
   */
  readonly attribute?: Lowercase<string>;
  /** The prop's default value, and the type `T` every other field below is checked against. Also
   * what an attribute removal restores, verbatim and unvalidated: a `validate` that would itself
   * reject `default` is not a contradiction, because the default is always trusted as authored
   * (never fed back through `validate`/`parse`). */
  readonly default: T;
  /**
   * Convert the raw attribute string to `T`. Omit to use the built-in conversion selected by
   * `typeof default` (boolean presence, `Number`, string passthrough); the built-in number path
   * rejects a non-finite result instead of producing `NaN`, with no `validate` required, and reads an
   * empty attribute as an absent one. A thrown
   * `parse` (a converter failure) is handled by the same malformed-input policy as a `validate`
   * rejection, below.
   *
   * A method-shorthand signature (`parse?(raw): T`) on purpose, instead of a `readonly parse?: (raw)
   * => T` function-typed property: TS compares method-shorthand parameters bivariantly, which is what
   * lets `defineView`'s `P extends ViewProps` generic inference accept a heterogeneous `props`
   * object (one key's declaration narrowed to `ViewPropDeclaration<number>`, another's to
   * `<string>`) against the single, T-erased `ViewProps` constraint. A strict (contravariant)
   * function-property type would reject that same object at the constraint-check step (each key's
   * narrower `parse`/`validate` couldn't satisfy a wider `(value: ViewPropValue) => ...` bound).
   * This is the standard, narrowly scoped TS idiom for this shape (the same reasoning behind
   * `Array.prototype.forEach`'s method-shorthand callback signature), and it loosens nothing in this
   * file's "no `any`" rule; every call site still gets the fully narrowed `T` inferred from
   * `default`.
   */
  parse?(raw: string): T;
  /**
   * Opt into property→attribute reflection: writing the settable instance property (`el.foo = x`)
   * also writes the DOM attribute (visible in devtools, usable by a CSS attribute selector) alongside
   * the internal signal. Defaults to `false`: a property write updates only the signal.
   *
   * Loop safety: reflecting calls `this.setAttribute(...)`, which synchronously fires
   * `attributeChangedCallback` for that same attribute, but that callback writes the backing signal
   * directly (`propSignals.get(key)?.set(...)`), never through this property's own setter/reflect
   * path, so there is no re-entrant `setAttribute` call and therefore no infinite loop, by
   * construction (it does not rely on `signal.set`'s `Object.is` dedup happening to break a cycle).
   *
   * With the built-in conversion the property keeps the value that was written, whatever its text would
   * parse to: `Infinity` stays, although the attribute `"Infinity"` is refused from an author. With a
   * `parse` or `stringify` of your own the written text is read back, and the value left in the signal
   * is what it resolves to, which may differ from what was assigned. Keep such a pair faithful unless
   * that snap-to-parsed-value behavior is intended.
   */
  readonly reflect?: boolean;
  /**
   * Convert `T` to the attribute string written when `reflect` is `true`. Omit to use `String(value)`
   * for a string/number-typed prop. Ignored for a boolean-typed prop, which always reflects via HTML's
   * own presence convention (`setAttribute(name, '')` / `removeAttribute(name)`), the same
   * convention the attribute→signal direction reads for booleans.
   *
   * Method-shorthand (see `parse`'s doc for why: bivariant parameter checking, required for
   * heterogeneous per-key `props` objects to satisfy the `ViewProps` generic constraint).
   */
  stringify?(value: T): string;
  /**
   * Validate the value after conversion (built-in or `parse`-produced). Returning `false` triggers
   * the malformed-input policy exactly like a `parse` throw: dev/test throws {@link
   * InvalidAttributeValueError} naming the tag, attribute, prop key, and raw value (fail-loud in
   * development and tests); production falls back to `default` and logs via `console.warn`
   * (fail-soft, like `define-element.ts`'s collision default and `icon.ts`'s unregistered-name
   * default). Never runs against `default` itself (see that field's doc), and is skipped on
   * attribute removal.
   *
   * Method-shorthand (see `parse`'s doc for why: bivariant parameter checking, required for
   * heterogeneous per-key `props` objects to satisfy the `ViewProps` generic constraint).
   */
  validate?(value: T): boolean;
}

/** One `props` entry: a bare default (shorthand for `{ default }`) or the richer {@link
 * ViewPropDeclaration}. A per-key union within the one `props` record shape; there is no separate
 * top-level `props` shape. */
export type ViewPropEntry<T extends ViewPropValue = ViewPropValue> = T | ViewPropDeclaration<T>;

/** `true`/`false` to `boolean`; any other type unchanged. Inference keeps the literal of a boolean
 * `default` (a string or number default is widened), and a callback typed from it would otherwise
 * take `false`. */
type WidenBoolean<T> = T extends boolean ? boolean : T;

/** The shape of {@link ViewPropDeclaration} over a value type `T` that is not bounded by
 * {@link ViewPropValue}: what `defineView` infers `T` from, so that each key's `default` fixes `T`
 * before an inline `validate`/`parse`/`stringify` is checked against it. Boolean literals widen. */
interface InlinePropDeclaration<T> {
  readonly attribute?: Lowercase<string>;
  readonly default: T;
  parse?(raw: string): WidenBoolean<T>;
  readonly reflect?: boolean;
  stringify?(value: WidenBoolean<T>): string;
  validate?(value: WidenBoolean<T>): boolean;
}

/** Intersected onto `defineView`'s options so an inline callback gets its parameter type from the
 * same entry's `default`. The whole-`props` generic `P` cannot supply it: an inline callback makes
 * the object non-inferable, so `P` has no candidates when the callback is checked. */
export type InlinePropContext<V> = {
  props?: { [K in keyof V]: V[K] | InlinePropDeclaration<V[K]> };
};

/** The `props` map an {@link InlinePropContext} contributes to the element's type, for the entries
 * `P` could not be inferred from. */
export type ViewPropsOf<V> = {
  [K in keyof V]: ViewPropEntry<WidenBoolean<V[K]> & ViewPropValue>;
};

/** A `defineView` `props` declaration: named inputs mapped to their default values, or to a richer
 * {@link ViewPropDeclaration}. */
export type ViewProps = Record<string, ViewPropEntry>;

/** Resolves one `props` entry's declared value type (the bare `ViewPropValue` itself, or a rich
 * declaration's `default` field type) for use in {@link PropAccessors}. Not a value-level function;
 * a private type-only extraction, so `ReadonlySignal<...>` always wraps the resolved `T`, never the
 * declaration object itself. */
type ViewPropValueOf<E> = WidenPropLiteral<
  E extends ViewPropDeclaration<infer T> ? T : E extends ViewPropValue ? E : never
>;

/** Widens a default's inferred type to the type the input accepts: a lone literal (`false`, `'x'`,
 * `0`, as `props: { active: false }` infers) becomes its primitive (`boolean`, `string`, `number`),
 * so `el.active = true` type-checks. That includes a default written `'x' as const`, which is a
 * lone literal too. A union of literals (`'sm' as 'sm' | 'lg'`) is a deliberate value set and is
 * kept, as is a lone type that is not a literal: a branded primitive (`string & { __b: 1 }`) or a
 * template literal (`` `a-${number}` ``) keeps its declared type. `boolean` (`true | false`) stays
 * `boolean`. `U` holds the whole type while `T` distributes over its members: `[U] extends [T]`
 * holds only when `T` is the sole member. A string or number is a true literal exactly when
 * `Record<T, 1>` has a required key for it: the empty object extends it for `string`, `number`,
 * a brand and a template literal (they key an index signature) and fails for a literal. */
export type WidenPropLiteral<T, U = T> = [T] extends [never]
  ? never
  : [T] extends [boolean]
    ? boolean
    : T extends unknown
      ? [U] extends [T]
        ? T extends string | number
          ? Record<never, never> extends Record<T, 1>
            ? T
            : T extends string
              ? string
              : number
          : T
        : U
      : never;

// --- Declared custom-event and CSS-state channels
// -------------------------------------------------
//
// `props`/`properties` declare what goes into a component. These two declare what comes out of it:
// the custom events it dispatches, and the `:state()` names a consumer may style it by. Both are
// opt-in and additive: a definition declaring neither is unchanged (no handle attached, nothing
// dispatched, no per-instance allocation), which `define-view-channels.test.ts`'s "declaring
// neither channel is unchanged" suite pins directly.
//
// Design decision: the declarations are load-bearing, not metadata. `host.emit(...)` is the only
// way
// to dispatch a declared event and `host.cssStates` the only writer of a declared state, so the
// declaration cannot drift from what the component does: emitting an undeclared name is a type
// error (and a dev-time throw for a JS caller), and a declared state name that no `:state()`
// selector could ever match is rejected at definition time. A pure-metadata channel would be
// smaller, but nothing would keep it true, and an out-of-date declaration is worse than none
// because the custom-elements manifest generator publishes it as the component's contract.
//
// Design decision: event and state names live in different namespaces from `props`/`properties` and
// from each other, so none of the `props`/`properties` cross-channel collision checks apply to
// them. An event name is a DOM event type (`addEventListener`'s string); a CSS state name is a
// `CSSStateSet` member. Neither becomes an element member, so neither can shadow one. In the
// reverse direction, `emit` and `cssStates` are members of the generated element, so the
// reserved-name guard rejects a `props`/`properties` entry with either name.
//
// Not in scope: component-level CSS custom properties (`--sb-thing-bg`). No such surface exists in
// this codebase (`packages/ui`/`packages/view` define none), and whether StateBloom should expose
// one is undecided. A declaration channel for a surface that does not exist would freeze dead
// public API that the surface freeze would then protect.

/**
 * One declared custom event: the `CustomEvent` init `emit` constructs it with, and (via the phantom
 * `detail` field) the detail type it carries. Build one with {@link eventType}, never by
 * hand: `detail` is a type-only carrier with no runtime value, so a hand-written literal cannot
 * satisfy it.
 */
export interface ViewEventDeclaration<D = void> {
  /**
   * Whether the dispatched event bubbles. Defaults to `true`, unlike the DOM's own `false`. A
   * declared event exists to be heard by an ancestor (that is what makes it the component's outward
   * contract rather than an internal notification), and `dialog.ts`'s `dialog-close`
   * dispatches with `{ bubbles: true, composed: true }` too. A component that wants a non-bubbling
   * signal opts out here.
   */
  readonly bubbles?: boolean;
  /**
   * Whether a listener's `preventDefault()` is honoured. Defaults to `false` (the DOM's own
   * default), because a cancelable event is a promise the component will check `emit`'s return
   * value and skip the default behavior; that has to be opted into, never assumed.
   */
  readonly cancelable?: boolean;
  /**
   * Whether the event crosses a shadow boundary. Defaults to `true`, matching `bubbles` above and
   * `dialog-close`'s init. The event starts at the element itself, so this never affects the element's
   * own shadow root, if it has one; it decides whether a consumer who places the element inside their
   * shadow root can still hear the event from outside it.
   */
  readonly composed?: boolean;
  /**
   * Phantom: the event's detail type, never a value, never read at runtime. It exists so
   * `host.emit(name, detail)` can check the detail against the declaration, and so the
   * custom-elements manifest generator can recover the detail type for the emitted `.d.ts`.
   * Required (rather than optional) so a bare object literal cannot pose as a declaration: {@link
   * eventType} is the only way to produce one.
   */
  readonly detail: D;
}

/** A `defineView` `events` declaration: dispatched event names mapped to their {@link
 * ViewEventDeclaration}. `unknown` is the outer map bound only; each entry's detail type is carried
 * by its own declaration and recovered per key, never widened. */
export type ViewEvents = Record<string, ViewEventDeclaration<unknown>>;

/** The `CustomEvent` init half of a declaration: everything except the phantom `detail`. Derived
 * from {@link ViewEventDeclaration} rather than duplicated, pinned to `never` so it mentions no type
 * parameter of its own. */
export type ViewEventInit = Omit<ViewEventDeclaration<never>, 'detail'>;

/** Resolves one `events` entry's declared detail type. Private, type-only: the counterpart of
 * {@link ViewPropValueOf} for the event channel. */
type ViewEventDetailOf<E> = E extends ViewEventDeclaration<infer D> ? D : never;

/** The trailing arguments `emit` takes for one declared event: none for a detail-less declaration
 * (`eventType()`), exactly one for a declaration that carries a detail type. A rest tuple rather than
 * an optional parameter, so a detail-carrying event cannot be emitted bare. */
export type ViewEventDetailArgs<E> = [ViewEventDetailOf<E>] extends [void]
  ? []
  : [detail: ViewEventDetailOf<E>];

/** A `defineView` `cssStates` declaration: `:state()` names mapped to their initial presence.
 * Presence only: a `CSSStateSet` is a `Set<string>`, so a valued pair collapses to the "true" side
 * of one name
 * (`open`, never `closed`); see `custom-states.ts`'s header. */
export type ViewCssStates = Record<string, boolean>;

/** The declared-state writer `state()` receives as `host.cssStates`: {@link CustomStates}, narrowed
 * to the names this definition declared. */
export interface ViewCssStateWriter<T extends ViewCssStates = ViewCssStates> {
  /** Whether this element has set `name`. Read-only; there is no path from here to a mutation. */
  has(name: keyof T & string): boolean;
  /** Add `name` to the element's `:state()` set when `present`, remove it otherwise. Idempotent. */
  set(name: keyof T & string, present: boolean): void;
}

/** What `state()`/`template()` receive for the declared props: each input as a read-tracked, `.set`-less
 * signal view. The element owns writes (via the property/attribute); consumers only read +
 * subscribe. Each key's signal wraps the resolved value type ({@link ViewPropValueOf}): for a bare
 * default that is the default's own type; for a rich {@link ViewPropDeclaration} it is that
 * declaration's `default` field type, never the declaration object itself. */
export type PropAccessors<P extends ViewProps = Record<never, never>> = {
  readonly [K in keyof P]: ReadonlySignal<ViewPropValueOf<P[K]>>;
};

/** The declaration container for rich, property-only inputs: named inputs mapped to default values
 * of arbitrary type. `unknown` is the outer map bound only; each entry's concrete type is inferred
 * from its default (`R[K]`), so authoring stays fully typed. Never widens domain code to `any`. */
export type ViewProperties = Record<string, unknown>;

/** Any value lit-html accepts in a child position: the type a "renderable content" input declares.
 * Renderable content is not a separate concept: it is a rich {@link ViewProperties} entry of this
 * type, interpolated in a child binding in the template. */
export type Renderable =
  | TemplateResult
  | string
  | number
  | boolean
  | Node
  | typeof nothing
  | null
  | undefined
  | ReadonlyArray<Renderable>;

// Design decision: declarative light-DOM content projection, via capture-and-relocate into
// `InputAccessors.content` below, not a native `<slot>`. `defineView` is light DOM unless its `shadow`
// option is set (`shadow.ts`, where `content` is a slot), and a real `<slot>` element only
// projects inside a shadow tree; in light DOM it is inert, plain markup. ADR-0010
// (`adrs/0010-compound-parts.md`, "Rejected alternatives") settles this for the
// whole project: "Named slots additionally imply shadow DOM, which the headless light-DOM verdict
// (ADR-0006 constraint 2) deliberately avoids." Do not reintroduce `<slot>` in the light DOM.
//
// This is not the problem ADR-0010 solves. ADR-0010 is for a StateBloom-authored family of
// coordinated custom elements (a Root + part elements sharing state via `context.ts`, e.g.
// `<sb-select><sb-select-trigger>…`). This is the opposite composition problem: an ordinary, single
// `defineView` leaf component accepting arbitrary, opaque consumer-authored light-DOM content it
// does not coordinate with (`<user-card><button>Edit</button></user-card>`: the `<button>` is not a
// StateBloom part, just plain content). Projected content may itself be a compound primitive (a
// `<sb-select>` projected as content); `defineView` does not need to know, because it only
// relocates nodes and never inspects or coordinates with them.
//
// The mechanism reuses the existing `Renderable`/`Node` child-binding path (rich `properties`
// already pass `Node` values straight through to lit-html) rather than adding template-binding
// machinery: on the element's first connect, before `deriveState()`/the first render, its current
// `childNodes` are taken into a private array, exposed as the fixed `content` field below, and detached
// once `state()` has returned (not cloned: they stay live nodes, so listeners/ARIA/ids/already-upgraded
// custom elements survive intact). See `DefinedView`'s `capturedContent` field
// and its `connectedCallback` capture block for the ownership/reconnect/HMR semantics.

/** What `state()`/`template()` receive: the reflected-attribute prop accessors and the rich
 * property accessors, merged into one object, plus the always-present `content` field. Each
 * prop/property is a read-tracked `.set`-less signal view; `content` is a plain (non-signal) value.
 * */
export type InputAccessors<
  P extends ViewProps = Record<never, never>,
  R extends ViewProperties = Record<never, never>,
> = PropAccessors<P> & {
  readonly [K in keyof R]: ReadonlySignal<R[K]>;
} & {
  /**
   * The element's captured light-DOM children: a one-time snapshot taken at the element's first
   * real connect (for an element the HTML parser is still building, once parsing has passed its end
   * tag), moved (not cloned) into an array of those nodes. Interpolate it in a child binding
   * (`${inputs.content}`) to render the projected content wherever the template chooses; omit it
   * and the captured nodes are never re-inserted and are garbage-collected. That is the intended
   * "if you don't render children, they don't show" contract (as in React/Vue/Svelte). The template
   * may render it conditionally (only while a panel is open) or move it between wrappers: every
   * commit re-inserts the same nodes, with their state (typed input values, listeners) intact. An
   * element with no original children gets an empty array, which lit-html commits as nothing.
   *
   * Not a signal: nothing changes it after capture (see the "dynamic child changes" rule on
   * `DefinedView`'s `connectedCallback`), so there is no `.peek()`/`.set()`/subscription to offer.
   * It is a plain value, read directly (`inputs.content`, not `inputs.content()`).
   *
   * With the `shadow` option it is a `<slot>` without a name instead: the children stay where they are,
   * and what a host changes about them shows.
   *
   * A single fixed field. It leaves room for a possible "named content zones" extension, for which
   * no metadata machinery exists.
   */
  readonly content: Renderable;
};

// --- The element type `defineView` returns -------------------------------------------------------
//
// Everything the generated element exposes to the code that uses it is already declared in the
// options: each `props`/`properties` entry is a settable instance property, and each `events` entry a
// `CustomEvent` it dispatches. `defineView`'s return carries those, so an adopter types the element
// from its definition instead of hand-writing a mirror interface beside it.

/** The settable instance properties a definition's declared inputs add to its element: each
 * `props` entry at its resolved value type, each `properties` entry at its declared type. */
export type ViewInputProperties<
  P extends ViewProps = Record<never, never>,
  R extends ViewProperties = Record<never, never>,
> = { [K in keyof P]: ViewPropValueOf<P[K]> } & { [K in keyof R]: R[K] };

/** The events a definition declares, by name, as the `CustomEvent` its element dispatches.
 * A detail-less declaration (`eventType()`) dispatches `detail: null`, the DOM's value for an
 * absent detail. */
export type ViewEventMap<E extends ViewEvents = Record<never, never>> = {
  [K in keyof E]: CustomEvent<
    [ViewEventDetailOf<E[K]>] extends [void] ? null : ViewEventDetailOf<E[K]>
  >;
};

/** `addEventListener`/`removeEventListener` overloads for a definition's declared events. Listed
 * before `HTMLElement` in {@link DefinedViewElement}, so a declared name resolves here first and
 * every other name falls through to the platform's own overloads. */
export interface ViewEventListeners<E extends ViewEvents = Record<never, never>> {
  addEventListener<K extends keyof E & string>(
    type: K,
    listener: (this: HTMLElement, event: ViewEventMap<E>[K]) => unknown,
    options?: boolean | AddEventListenerOptions
  ): void;
  removeEventListener<K extends keyof E & string>(
    type: K,
    listener: (this: HTMLElement, event: ViewEventMap<E>[K]) => unknown,
    options?: boolean | EventListenerOptions
  ): void;
}

/** The attributes of a definition's `props`. With a `parse` of its own an entry takes any text. */
type ViewAttributes<P extends ViewProps> = {
  readonly [K in keyof P as AttributeName<K, P[K]>]: P[K] extends {
    readonly parse: unknown;
  }
    ? string
    : ViewPropValueOf<P[K]>;
};

/** What `formAssociated` adds to the element, for a value of type `T`; nothing without the option. */
type FormMembersOf<T> = [T] extends [never] ? unknown : FormViewMembers<T>;

/** The attributes `formAssociated` adds. A value with a conversion of its own takes any text. */
type FormAttributesOf<T> = [T] extends [never]
  ? unknown
  : {
      readonly disabled: boolean;
      readonly name: string;
      readonly required: boolean;
      readonly value: T extends string | number ? T : string;
    };

/** An element `defineView` generates: an `HTMLElement` carrying the definition's declared
 * inputs as typed properties and its declared events as typed listeners. */
export type DefinedViewElement<
  P extends ViewProps = Record<never, never>,
  R extends ViewProperties = Record<never, never>,
  E extends ViewEvents = Record<never, never>,
  T = never,
> = ViewEventListeners<E> &
  HTMLElement &
  ViewInputProperties<P, R> &
  FormMembersOf<T> &
  TemplateSurface<ViewAttributes<P> & FormAttributesOf<T>, ViewEventMap<E>>;

/** What `defineView` returns: the element class, constructing a {@link DefinedViewElement}.
 * Assignable to `CustomElementConstructor`, so an existing annotation with that type still accepts
 * it. */
export interface DefinedViewClass<
  P extends ViewProps = Record<never, never>,
  R extends ViewProperties = Record<never, never>,
  E extends ViewEvents = Record<never, never>,
  T = never,
> {
  new (): DefinedViewElement<P, R, E, T>;
  readonly prototype: DefinedViewElement<P, R, E, T>;
}

/** The element type of a `defineView` class: what an `HTMLElementTagNameMap` augmentation
 * maps the tag to: `'my-card': ElementOf<typeof Card>`. */
export type ElementOf<C extends abstract new () => HTMLElement> = InstanceType<C>;

/** Dev-only declared-input metadata: name + channel + type, never a value. */
export interface InputDescriptor {
  /**
   * Present for every `attribute`-channel input (a bare-default `props` entry is the shorthand `{
   * default }`, so it reports `constraint: 'none'`) and absent for a `property`-channel input
   * (which has no attribute-facing contract at all). The declared attribute contract, read from the
   * same `declarationOf`/`keyToAttr`/`reflectSet` maps `attributeChangedCallback` and the property
   * setter consult, so there is no second, parallel description.
   */
  readonly attribute?: {
    /** `'none'` for a declaration with neither `parse` nor `validate` (only `attribute`/`reflect`/
     * `stringify` customized); otherwise which of the two malformed-input governors are declared. */
    readonly constraint: 'none' | 'parse' | 'parse+validate' | 'validate';
    /** The resolved attribute name: the custom `attribute` override, or the kebab-case default. */
    readonly name: string;
    /** Whether a property write also reflects to the DOM attribute (`declaration.reflect === true`). */
    readonly reflect: boolean;
  };
  /** `props` are attribute-backed; `properties` are property-only. */
  readonly channel: 'attribute' | 'property';
  readonly name: string;
  /** `typeof` the declared default value. */
  readonly type: string;
}

/** Dev-only state-field metadata: name + type + whether it is a signal, never a value. */
export interface StateFieldDescriptor {
  readonly isSignal: boolean;
  readonly name: string;
  /** For a signal, `typeof` its peeked value; otherwise `typeof` the field. */
  readonly type: string;
}

/** Dev-only result of an opt-in value peek: a read-only snapshot, a redaction sentinel, or
 * "unavailable" (e.g. state peeked before the element has connected). Never a live `Signal`. */
export type InspectionValue =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'redacted' }
  | { readonly kind: 'unavailable' };

/** Dev-only narrow, read-only view of one `defineView` instance handed to an instrumentation
 * consumer. Not the raw element, so the seam cannot become a mutation vector. */
export interface DefineViewInstrumentationTarget {
  /** Attach a dev controller (routes to the element's `addController`, so it gets the lifecycle
   * edges). */
  addController(controller: ReactiveController): void;
  describeInputs(): readonly InputDescriptor[];
  describeState(): readonly StateFieldDescriptor[];
  readonly name: string;
  peekInput(name: string): InspectionValue;
  peekState(name: string): InspectionValue;
  /** Why the instance rendered last: read it in `hostUpdated`. */
  renderCauses(): readonly RenderCause[];
}

/**
 * The host object `state()` receives: the element itself (`ReactiveControllerHost & HTMLElement`)
 * plus `addDisposer`, a component-lifetime-scoped teardown registration for raw disposables (a
 * `setInterval`, an `AsyncResource.dispose`) created directly inside `state()`. An `effect()` created
 * while `state()` runs needs no registration: the element owns it and disposes it at the same time.
 * Ownership interval: `state()` runs once per element, so a registered disposer is scoped to the
 * element's whole lifetime and survives every connect/disconnect cycle. It runs when the element is
 * disconnected and still disconnected at the end of that microtask (a move, which reconnects within
 * the microtask, does not run it), and that teardown is terminal. Use a `ReactiveController` for
 * reacquire-on-reconnect semantics. A 1-arg `state(inputs)` factory, and a 2-arg one that only
 * calls `host.addController`, both remain valid.
 */
export interface DefineViewHost<
  E extends ViewEvents = Record<never, never>,
  C extends ViewCssStates = Record<never, never>,
>
  extends HTMLElement, ReactiveControllerHost {
  /**
   * Register a disposer to run exactly once (terminally, never re-armed) when this element is
   * removed. Not needed for an `effect()` created while `state()` runs, which the element already owns.
   * It runs at the end of the microtask in which the element was disconnected, unless the
   * element was connected again by then. A DOM move (re-parent, keyed reorder) is a disconnect
   * immediately followed by a reconnect, so it does not end the registration. A disposer registered
   * after that terminal teardown has already run (e.g. an async resource's `.then` resolving
   * post-disconnect) has nothing left to wait for, since an ordinary reconnect never reacquires it,
   * so it runs immediately instead of being dropped or leaking. If more than one registered
   * disposer throws during teardown, the failures are aggregated into one `AggregateError` (like
   * `ControllerRegistry`'s controller-hook error isolation) so a single failing disposer never
   * prevents its siblings from running; the error is reported from that microtask (the global error
   * handler); it is never thrown out of the removing call.
   */
  addDisposer(dispose: Dispose): void;
  /**
   * This element's writer for default role/ARIA-state semantics: `ariaDefaults.set('role',
   * 'listbox')` writes the default to both `ElementInternals` and the DOM attribute, and never
   * overwrites a value the consumer supplied. See `aria-defaults.ts` for why both channels.
   *
   * It also owns this element's single `ElementInternals` handle, which is why it is exposed here
   * rather than kept internal: `attachInternals()` may be called at most once per element and
   * throws on the second call, so a `state()` factory that needs ARIA defaults must use this
   * instance. `new AriaDefaults(host)` would attach a second handle and throw in every environment
   * that
   * implements the method (every real browser, and jsdom). `cssStates` below shares the same handle.
   * This is the ownership shape `CompoundHostElement` uses for the same two writers.
   *
   * Lazy: an element that touches neither this nor `cssStates` allocates nothing and attaches nothing.
   */
  readonly ariaDefaults: AriaDefaults;
  /**
   * Write this element's declared CSS `:state()` hooks: `cssStates.set('open', true)` makes
   * `tag:state(open)` match. Narrowed to the names `cssStates` declared, so a typo is a type error
   * rather than a selector that silently never matches. With no `cssStates` declared the key type
   * is
   * `never` and there is nothing to call.
   *
   * The states live in `ElementInternals.states` instead of a `data-*` attribute, so a consumer cannot
   * forge them (packages/view/DESIGN.md, `custom-states.ts`, has the full argument). The handle is the element's one
   * handle, owned by {@link DefineViewHost.ariaDefaults} and attached lazily on the first write from
   * either writer; an element that touches neither attaches nothing.
   */
  readonly cssStates: ViewCssStateWriter<C>;
  /**
   * Dispatch one of this element's declared custom events, built from that declaration's
   * `bubbles`/`cancelable`/`composed` (defaults: bubbling, composed, non-cancelable). The detail
   * argument is required exactly when the declaration carries a detail type, and is checked against
   * it. Returns `dispatchEvent`'s own result: `false` when a listener called `preventDefault()` on
   * a `cancelable` event.
   *
   * Emitting a name the definition never declared is a type error; for a JS caller (or a stale
   * hand-written `.d.ts`) it throws in dev/test and warns-without-dispatching in production, the same
   * fail-loud-dev/fail-soft-prod policy {@link InvalidAttributeValueError} applies to a
   * malformed attribute.
   */
  emit<K extends keyof E & string>(type: K, ...detail: ViewEventDetailArgs<E[K]>): boolean;
}

/** The `{ state, template }` (plus optional `props`) contract {@link defineView} builds an element
 * from. */
export interface DefineViewOptions<
  S,
  P extends ViewProps = Record<never, never>,
  R extends ViewProperties = Record<never, never>,
  E extends ViewEvents = Record<never, never>,
  C extends ViewCssStates = Record<never, never>,
  T = never,
> {
  /**
   * Optional declared CSS state hooks: a record mapping `:state()` names to their initial presence
   * (`{ open: false, busy: true }`). Each name becomes a member of `host.cssStates`'s key type,
   * writable from `state()` as `host.cssStates.set('open', true)` and stylable by a consumer as
   * `my-tag:state(open)`. Presence-only: a `CSSStateSet` is a `Set<string>`, so declare the "true"
   * side of a pair (`open`, never `closed`) and let the base rule style the absent case.
   *
   * Every name must be a CSS `<custom-ident>` (throws at definition time otherwise: a name no
   * `:state()` selector could match is a dead hook). Omit for a component with
   * no
   * consumer-stylable state; nothing is allocated and no `ElementInternals` handle is attached.
   */
  cssStates?: C;
  /**
   * Optional dev-only devtools configuration. Ignored in production (the instrumentation seam is
   * unset). `redact` lists input/state field names whose values must never be surfaced by the
   * inspector's opt-in peek: `peekInput`/`peekState` return `{ kind: 'redacted' }` for them, while
   * the field's name and type still appear in `describeInputs`/`describeState`.
   */
  devtools?: { readonly redact?: readonly string[] };
  /**
   * Optional declared custom events: a record mapping the event names this component dispatches to
   * their {@link ViewEventDeclaration}, built with {@link eventType}. Each name becomes emittable
   * from `state()` as `host.emit('value-change', detail)`, with the detail checked against the
   * declaration, and `host.emit` accepts nothing else, so the declared list cannot drift from what
   * the component dispatches.
   *
   * Names are whatever the component chooses: there is no enforced prefix, and a declared name may
   * match a native DOM event (a component that re-dispatches `change` on commit is a legitimate,
   * common shape). Omit for a component with no outward event contract.
   */
  events?: E;
  /**
   * What the element renders while it cannot render its template: `fallback: () => html`<p>Not available</p>``.
   * Used when `template()` or `state()` throws, or a controller during an update. The error then stays in
   * the element, with or without this option: it is reported in the console (SB107) and to
   * `onRenderError()`, the write that caused the update returns, and the other elements update. Without a
   * `fallback` the element renders nothing.
   *
   * The next change of a signal that the template read tries the template again. After a `state()` that threw,
   * a change of an input or a new connect runs `state()` again. The function gets the error and the inputs,
   * and no state, which may not exist. It should not depend on the data that failed.
   */
  fallback?: (error: unknown, inputs: InputAccessors<P, R>) => Renderable;
  /**
   * Make the element a form control: `formAssociated: formValue({ default: '' })`, with `formValue`
   * from `@statebloom/view/forms`. The element then submits, resets and validates with its `<form>`
   * and has the members of a native control, and `state()` gets `host.field`: the value, whether the
   * field is disabled, its constraints, and the `input` and `change` events.
   *
   * It takes a value rather than `true` because the form code comes with that value: a page whose
   * views have no form control does not load it.
   */
  formAssociated?: FormAssociation<T>;
  /**
   * Optional rich, property-only inputs: a record mapping names to default values of arbitrary type
   * (objects, arrays, callbacks, {@link Renderable} content). Each becomes a settable instance
   * property backed by a signal and a read-tracked {@link InputAccessors} entry, but not an
   * observed attribute, and its value is never coerced/stringified. Updates dedupe by `Object.is`
   * (the signal default): writing the same reference does not re-render; a new reference does. A
   * name may not appear in both `props` and `properties` (throws at definition time).
   */
  properties?: R;
  /**
   * Optional external inputs: a record mapping input names to default values. Each becomes an observed
   * kebab-cased attribute, a settable instance property, and a read-tracked {@link PropAccessors}
   * entry passed to `state()`/`template()`. Omit for a component whose state is entirely internal (the
   * zero-ceremony path: omitting `props` costs nothing at the call site).
   */
  props?: P;
  /**
   * Optional coalescing scheduler for the DOM-committing part of a render, matching `MountHost`'s
   * {@link UpdateScheduler} (`(flush) => void`). Defaults to synchronous: the commit runs
   * immediately, in the same call stack as the triggering write. `template()` itself still
   * evaluates synchronously on every triggering write regardless of this option (required to keep
   * the render effect's signal subscriptions live); an injected scheduler only defers and coalesces
   * the `render()` commit (and the paired `hostUpdated` fan-out) to the latest computed template,
   * e.g. a rAF scheduler collapsing several rapid writes into one committed frame. A signal read
   * while lit-html commits (a `guard` or `repeat` callback, a custom directive's `render`, a `ref`
   * callback) is a dependency of the view with or without this option, as is a signal read in
   * `template()`. `hostUpdated` reads stay untracked when the commit is deferred.
   */
  schedule?: UpdateScheduler;
  /**
   * Render into an open shadow root: `shadow: shadowRoot({ styles })`, with `shadowRoot` from
   * `@statebloom/view/shadow`. The children written between the tags are then not moved. A `<slot>` in
   * the template shows them, and a host can add, move and remove them at any time. Styles of the page do
   * not reach into the template. Without the option the element renders into its light DOM.
   */
  shadow?: ViewShadow;
  /**
   * Per-instance state factory, invoked once the first time each element connects. Typically returns
   * an object of `signal(...)`s (and any derived `computed`s); the same object is passed to every
   * `template` call for that element, so its identity is stable across re-renders. Receives the
   * prop accessors so internal state can be seeded from an input (a factory ignoring them stays
   * valid). A derived `computed` needs no `addDisposer`, even over a longer-lived signal: once the
   * element disconnects and its render stops reading it, its sources release it.
   *
   * The element owns every `effect()` created while the factory runs: each stops when the element is
   * removed (a move does not stop it) and does not start again when the element comes back; use a
   * controller for work that has to. An effect created later, in an event handler or after an `await`,
   * is not owned. Shared code that may first run inside a `state()`, such as a store created on first use,
   * must create its effects in `unowned()` from `@statebloom/view/signals`, or they stop with that element.
   *
   * Also receives `host`, the element itself, typed {@link DefineViewHost} (`ReactiveControllerHost
   * & HTMLElement`, plus `addDisposer`), so a self-contained primitive (e.g. a combobox or tooltip)
   * can create and attach its own reactive controller(s) (`new AnchorController(host, {...})`)
   * right here, with no external `new Controller(el, ...)` wiring at the call site that constructs
   * the element, and can register component-lifetime-scoped disposables (`host.addDisposer(...)`)
   * without a one-off controller class. A factory that ignores `host` (the common case: most
   * components have no controller or disposable of their own) stays valid, as does a 1-arg `state`
   * factory (a function taking fewer parameters than a declared function type remains assignable).
   */
  state: (
    inputs: InputAccessors<P, R>,
    host: DefineViewHost<E, C> & ([T] extends [never] ? unknown : FormViewHost<T>)
  ) => S;
  /**
   * Optional custom-element tag to register the generated class under. Registration happens inside
   * this call (a reachable step with no module side effect), routed through `defineElement` (ADR-0006
   * §2): a tag another constructor already holds throws in dev/test (the default) or
   * warns-and-no-ops in production, instead of throwing `customElements.define`'s own
   * `NotSupportedError`. Each `defineView` call builds a new class, so calling it twice for the
   * same tag is a collision (not the idempotent no-op of re-registering an identical constructor).
   * Omit to defer registration.
   *
   * Typed `${string}-${string}`: a custom-element name needs a dash, so `tag: 'counter'` is a type
   * error rather than a `customElements.define` failure at run time. A tag built at run time is a
   * `string`; return it from {@link tag} or annotate it with the same type.
   */
  tag?: `${string}-${string}`;
  /**
   * Pure view of the state as a renderable root. Reading a signal here (state or prop) subscribes the
   * element's render effect to it, so a later write re-renders surgically. Colocate event handlers
   * inline via the state's own signal setters.
   *
   * Design decision: the return type is {@link Renderable}, not only `TemplateResult`. This is
   * runtime-safe: `render()` (`render.ts`) is a thin wrapper over lit-html's `render()`, which
   * creates exactly one `ChildPart` bound to the container element and calls
   * `part._$setValue(value)`, the same machinery any ordinary `${value}` child binding inside a
   * template goes through. `Renderable` values (bare `Node`, arrays, primitives, `nothing`,
   * `undefined`) already flow through that path via `inputs.content` and rich `properties`. A
   * `template()` that returns `undefined` (to render nothing, a useful "conditional empty root"
   * case) or a bare array/`Node`/primitive uses the same commit path, reached from one more call
   * site.
   *
   * Because `undefined` is a legitimate return value, the commit guard cannot use `template ===
   * undefined` to mean "no template to commit": a real "render nothing" return would be skipped
   * and leave stale, previously rendered DOM on screen. The element tracks "does a template await
   * its commit" as its own boolean (`hasLatestTemplate` in `define-view-element.ts`), independent of
   * the template's value.
   */
  template: (state: S, inputs: InputAccessors<P, R>) => Renderable;
}

/** Narrow, per-live-instance controls the HMR module drives to refresh one element in place. Built
 * only by the element's development-only HMR steps, which a production build compiles out. */
export interface HmrInstanceControls {
  /** Install a fresh render effect bound to the current template + state, and fan `hostConnected`. */
  rebuild(): void;
  /** Re-run the current `activeOptions.state(...)`, replacing `viewState` (re-attaches self controllers). */
  rederive(): void;
  /** Set state signal values by key where a matching signal exists in the freshly-derived state. */
  restoreState(values: ReadonlyMap<string, unknown>): void;
  /** Current state signal values, by key, captured before a swap so compatible values carry over.
   * */
  snapshotState(): ReadonlyMap<string, unknown>;
  /** Keys of the current state that are signals, for computing the reset-field delta. */
  stateKeys(): ReadonlySet<string>;
  /** Fan `hostDisconnected` (reverse) to every controller, clear them, and dispose the render effect. */
  teardown(): void;
}

/** What a `defineView` call hands the HMR hook: the definition's stable class, its declared-input key
 * sets, its declared `events`/`cssStates` (all four feed the compatibility gate), a writer that
 * repoints the stable class at new options, and the live-instance set the class maintains. */
export interface DefineViewHmrRegistration {
  applyOptions(
    next: DefineViewOptions<unknown, ViewProps, ViewProperties, ViewEvents, ViewCssStates>
  ): void;
  readonly cssStates: ViewCssStates;
  readonly events: ViewEvents;
  readonly instances: ReadonlySet<HmrInstanceControls>;
  readonly propertyKeys: readonly string[];
  readonly propKeys: readonly string[];
  readonly stableClass: CustomElementConstructor;
  readonly tag: string;
}

/** The hook's decision: `register` a first-seen tag (caller proceeds to `defineElement`), report a
 * `swapped` in-place update, or `reload` (incompatible edit → the caller returns the stable class and
 * the Vite glue triggers a full page reload). */
export type DefineViewHmrDecision =
  | { readonly kind: 'register' }
  | { readonly kind: 'swapped'; readonly stableClass: CustomElementConstructor }
  | {
      readonly kind: 'reload';
      readonly reason: string;
      readonly stableClass: CustomElementConstructor;
    };

/** The dev-only HMR hook. `null` in production and until `installDefineViewHmr` sets it. */
export type DefineViewHmrHook = (
  registration: DefineViewHmrRegistration,
  options: DefineViewOptions<unknown, ViewProps, ViewProperties, ViewEvents, ViewCssStates>
) => DefineViewHmrDecision;
