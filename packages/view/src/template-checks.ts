// What a template may write on a tag, as types. No runtime code.
//
// `statebloom-template-check` (packages/template-check) rewrites each binding of an html``
// template as a call on `TemplateChecks` and lets `tsc` judge it. The types are here, beside the
// declarations they read, so an element and the check of its templates change together.
//
// Where a name comes from:
//   - a tag: `HTMLElementTagNameMap`;
//   - a property: the element's type;
//   - an attribute: `TemplateSurface` for an element with a declaration (`defineView`,
//     `declareElement`). For any other custom element, the kebab-case name of each property it adds,
//     and what `AttributesWithoutProperty` lists. For a native element, the lower-case name of each of its properties, so a newer DOM library brings its
//     attributes along;
//   - an event: `HTMLElementEventMap`, and the declared events of every element in the tag map, since an
//     event also reaches the elements around the one that fires it.
import type { noChange, nothing } from 'lit-html';
import type { DirectiveResult } from 'lit-html/directive.js';
import type { ReadonlySignal } from './signals.js';

// lit-html leaves this member out of its declarations. `DirectiveResult` is then an empty interface,
// which every value fits, and a wrong one would pass as a directive.
declare module 'lit-html/directive.js' {
  interface DirectiveResult<C extends DirectiveClass = DirectiveClass> {
    readonly ['_$litDirective$']: C;
  }
}

/** The key of a member that no element has at run time: what a template may write on it. */
export declare const templateSurface: unique symbol;

/** The attributes (name to the value they stand for) and events (name to event type) of an element.
 * Only the type checker sees it. */
export interface TemplateSurface<Attributes, Events> {
  readonly [templateSurface]?: { readonly attributes: Attributes; readonly events: Events };
}

/**
 * For an element class written by hand: the attributes it reads that have no property of the same name,
 * each with the value it stands for.
 *
 * ```ts
 * class TagsElement extends FormAssociatedElement {
 *   declare readonly [templateSurface]?: AttributesWithoutProperty<{ readonly separator: string }>;
 * }
 * ```
 */
export interface AttributesWithoutProperty<Attributes> {
  readonly withoutProperty: Attributes;
}

/** `maxCount` to `max-count`, as `camelToKebab` does. */
export type KebabCase<S extends string> = S extends `${infer Head}${infer Tail}`
  ? Head extends Lowercase<Head>
    ? `${Head}${KebabCase<Tail>}`
    : `-${Lowercase<Head>}${KebabCase<Tail>}`
  : S;

/** The attribute of the `props` entry `E` named `K`. Distributes over `K` first: without an entry `K` is
 * `never`, and TypeScript would otherwise take any name. */
export type AttributeName<K, E> = K extends string
  ? E extends { readonly attribute: infer Name extends string }
    ? Name
    : KebabCase<K>
  : never;

/** `{}` for an element that says nothing. */
type SurfaceOf<T> = T extends { readonly [templateSurface]?: infer S }
  ? NonNullable<S>
  : Record<never, never>;
type DeclaredEvents<T> =
  SurfaceOf<T> extends { readonly events: infer E } ? E : Record<never, never>;

// --- Tags -----------------------------------------------------------------------------------------

type ForeignTags = MathMLElementTagNameMap & SVGElementTagNameMap;
/** In lower case, as HTML reads every tag: the parser gives `linearGradient` its capital back. */
type OtherTags = {
  [K in keyof ForeignTags as Exclude<Lowercase<K>, keyof HTMLElementTagNameMap>]: ForeignTags[K];
};
type TagName = keyof HTMLElementTagNameMap | keyof OtherTags;
type CustomTagName = keyof HTMLElementTagNameMap & `${string}-${string}`;
/** Nothing is known of an unknown tag, which is reported once, for the tag. */
type ElementFor<K> = K extends keyof HTMLElementTagNameMap
  ? HTMLElementTagNameMap[K]
  : K extends keyof OtherTags
    ? OtherTags[K]
    : never;

// --- Values ---------------------------------------------------------------------------------------

/** What lit takes in any binding: a directive's result, or "leave it as it is". */
type Handled = DirectiveResult | typeof noChange;
type Text = bigint | boolean | number | string;

/** The attribute text that stands for a `V`. A boolean attribute is on whatever its text is, so
 * `disabled="false"` is refused. */
type TextOf<V, Name> = [Extract<V, Text>] extends [never]
  ? string
  : V extends boolean
    ? Name | '' | 'true'
    : V extends number
      ? `${number}`
      : V extends string
        ? V
        : never;
/** Parameters compare in both directions, as for `addEventListener` on a DOM type. */
type Listener<E> =
  | Handled
  | typeof nothing
  | null
  | undefined
  | { bivarianceHack(event: E): unknown }['bivarianceHack']
  | { handleEvent(event: E): unknown };

// --- Attributes -----------------------------------------------------------------------------------

type AriaName<K> = K extends `aria${infer Rest}`
  ? Rest extends `${infer Name}Element${'' | 's'}`
    ? `aria-${Lowercase<Name>}`
    : `aria-${Lowercase<Rest>}`
  : never;
type AriaAttribute = AriaName<keyof Element>;
/** Attributes that have no property of the same name. */
type UnreflectedAttribute =
  | 'accept-charset'
  | 'allowtransparency'
  | 'autocorrect'
  | 'blocking'
  | 'capture'
  | 'charset'
  | 'class'
  | 'closedby'
  | 'command'
  | 'commandfor'
  | 'controlslist'
  | 'exportparts'
  | 'for'
  | 'http-equiv'
  | 'is'
  | 'itemid'
  | 'itemprop'
  | 'itemref'
  | 'itemscope'
  | 'itemtype'
  | 'popovertarget'
  | 'property'
  | 'shadowrootclonable'
  | 'shadowrootdelegatesfocus'
  | 'shadowrootmode'
  | 'shadowrootserializable'
  | 'xmlns';
type DataAttribute = `data-${string}`;
/** Written as "true" and "false", though the property is a boolean. */
type Enumerated = 'draggable' | 'spellcheck' | 'translate';

type NativeAttributes<T> = {
  readonly [K in keyof T & string as Lowercase<K>]: K extends Enumerated
    ? string
    : [T[K]] extends [boolean]
      ? boolean
      : unknown;
} & Readonly<Record<AriaAttribute | DataAttribute | UnreflectedAttribute, unknown>>;

type PropertyAttributes<T> = {
  readonly [K in Exclude<keyof T, keyof HTMLElement> & string as KebabCase<K>]: T[K];
};
type CustomAttributes<T> = (SurfaceOf<T> extends { readonly attributes: infer A }
  ? A
  : PropertyAttributes<T>) &
  (SurfaceOf<T> extends { readonly withoutProperty: infer A } ? A : unknown);
type PlatformAttributes = NativeAttributes<HTMLElement> & { readonly 'defer-hydration': boolean };
/** The attributes of the tag `K`, each with the value it stands for: `unknown` when it takes any text. */
type Attributes<K> = K extends CustomTagName
  ? CustomAttributes<ElementFor<K>> & {
      readonly [
        N in keyof PlatformAttributes as N extends keyof CustomAttributes<ElementFor<K>> ? never : N
      ]: PlatformAttributes[N];
    }
  : NativeAttributes<ElementFor<K>>;
/** `unknown` for an unknown name, which is reported on its own. */
type AttributeValue<K, N> = N extends keyof Attributes<K> ? Attributes<K>[N] : unknown;
/** The value of an attribute binding, which lit turns into text. */
type BoundText<K, V, Name> = unknown extends V
  ? Text
  : K extends CustomTagName
    ? TextOf<V, Name> | (V extends number ? number : never) | (string extends V ? number : never)
    : V extends boolean
      ? number | string
      : Text;
/** `nothing` in a property binding writes `undefined`. */
type PropertyValue<T, N> = N extends keyof T
  ? T[N] | (undefined extends T[N] ? typeof nothing : never)
  : unknown;
/** The attributes that are on or off. */
type FlagName<A> = {
  [N in keyof A]: unknown extends A[N] ? N : true extends A[N] ? N : never;
}[keyof A];

// --- Events ---------------------------------------------------------------------------------------

type EventMaps = {
  [K in CustomTagName]: DeclaredEvents<HTMLElementTagNameMap[K]>;
}[CustomTagName];
type KeysOfUnion<U> = U extends unknown ? keyof U : never;
type ValuesOfUnion<U, N extends PropertyKey> = U extends { readonly [K in N]: infer E } ? E : never;
/** The type of the event `N` on the tag `K`. The events of the other elements come last: to read them,
 * TypeScript has to know every element, also one whose template it is checking. */
type EventFor<K, N extends string> = N extends keyof DeclaredEvents<ElementFor<K>>
  ? DeclaredEvents<ElementFor<K>>[N]
  : N extends keyof HTMLElementEventMap
    ? HTMLElementEventMap[N]
    : [ValuesOfUnion<EventMaps, N>] extends [never]
      ? Event
      : ValuesOfUnion<EventMaps, N>;

// --- Text -----------------------------------------------------------------------------------------

interface SignalNotCalled {
  readonly signalNotCalled: true;
}
interface TextValue {
  readonly signalNotCalled?: never;
}
/** Whether `T` can be a signal. `any` passes: nothing is known of it. The result is compared and never
 * the value, so that a value whose type is a type parameter passes too. */
type Read<T> = 0 extends 1 & T
  ? TextValue
  : T extends ReadonlySignal<unknown>
    ? SignalNotCalled
    : TextValue;

/** An object, because TypeScript then names the nearest member of the union in its message. */
interface OneOf<Names> {
  readonly name: Names;
}

/** The calls a rewritten template makes: `…Name` and `tag` for each name, `written` for static text, and
 * one around each value. Tags and names are type arguments, so that a call reads one element and not the
 * whole tag map. */
export interface TemplateChecks {
  /** `<tag name=${value}>`. A boolean attribute is written `?name=`. */
  attribute<K, N>(value: Handled | typeof nothing | BoundText<K, AttributeValue<K, N>, N>): unknown;
  attributeName<K>(attribute: OneOf<keyof Attributes<K>>): void;
  /** A value between the tags, given through `read`. A signal has to be called there. */
  child(value: TextValue): unknown;
  /** `<tag @name=${value}>` */
  event<K, N extends string>(listener: Listener<EventFor<K, N>>): unknown;
  eventName<K>(
    event: OneOf<
      KeysOfUnion<EventMaps> | keyof DeclaredEvents<ElementFor<K>> | keyof HTMLElementEventMap
    >
  ): void;
  /** `<tag ?name=${value}>` */
  flag(value: Handled | boolean | typeof nothing | null | undefined): unknown;
  flagName<K>(attribute: OneOf<FlagName<Attributes<K>>>): void;
  /** The `live()` of a binding, with the type of its value. */
  live<T>(value: T): T;
  /** `<tag .name=${value}>` */
  property<K, N>(value: Handled | PropertyValue<ElementFor<K>, N>): unknown;
  propertyName<K>(property: OneOf<keyof ElementFor<K>>): void;
  read<T>(value: T): Read<T>;
  tag(tag: OneOf<TagName>): void;
  /** A value inside the text of an attribute. */
  text(value: Handled | Text | typeof nothing | null | undefined): unknown;
  /** The `watch()` of a binding, with the type of the signal's value. */
  watch<T>(source: ReadonlySignal<T>): T;
  /** `<tag name="text">` */
  written<K, N>(
    text: K extends CustomTagName
      ? unknown extends AttributeValue<K, N>
        ? string
        : TextOf<AttributeValue<K, N>, N>
      : string
  ): void;
}
