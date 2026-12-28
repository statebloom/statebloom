// `declareElement()`: the one declaration a published element is made from (ADR-0041 §1). It lists the
// element's options, events and form behavior as plain data. The accessors and `observedAttributes`
// (`declared-element.ts`), the option types (below), the factory (`element-factory.ts`) and the
// manifests (`scripts/gen-element-manifests.mjs`) are all read from it.
//
// Rules:
//   - An option with an attribute is an entry of `props`, written as in `defineView`; one without is an
//     entry of `properties`. `ElementPropDeclaration` adds what `defineView` has no use for.
//   - The manifest generator reads the call from the source text, so the entries have to be literals:
//     a default, an object, or `enumProp([...], value)`. A list of choices may be a constant of the
//     same module. The comment on an entry becomes its description in the manifest.
//   - Write `/* @__PURE__ */` before the call, so a bundler can drop an element nobody uses.
import type { TemplateResult } from 'lit-html';
import {
  builtinParseAttr,
  camelToKebab,
  type AttributeConversion,
} from './define-view-attributes.js';
import { duplicateAttributeError, twoChannelsError } from './define-view-definition.js';
import type {
  ViewEventDeclaration,
  ViewProperties,
  ViewPropDeclaration,
  ViewPropValue,
  WidenPropLiteral,
} from './define-view-types.js';
import type { MessageSource } from './messages.js';
import type { AttributeName, TemplateSurface } from './template-checks.js';

/**
 * Rich content for an option: text, a DOM element the host built (which the host keeps updating
 * itself), or a lit-html template. Pass an element instance in one place only: a DOM node has one
 * parent, so using it twice moves it.
 */
export type ElementContent = Element | TemplateResult | string;

/**
 * One option with an attribute: a `defineView` prop declaration, plus what only a published element
 * needs. Give it a `default`, a `type`, or both.
 */
export interface ElementPropDeclaration<T extends ViewPropValue = ViewPropValue> extends Partial<
  ViewPropDeclaration<T>
> {
  /**
   * Makes the option the current value of a control, and names the property that holds its default
   * (`defaultValue`, `defaultChecked`). The attribute then sets that default, as on `<input>`.
   */
  readonly defaultProperty?: string;
  /** The option is `null` while it is empty, as the value of a number field is. Without a `default` it
   * is `null` until it is set, and writing `null` empties it where the default would show otherwise. */
  readonly nullable?: true;
  /** Two attributes that set the default of a range, lower first. The value is then a pair. A pair
   * with one attribute missing is ignored. */
  readonly pairAttributes?: readonly [lower: string, upper: string];
  /** The name is a member of `HTMLElement` with this same meaning (`inputMode`). Any other name
   * that `HTMLElement` has is refused. */
  readonly platform?: true;
  /** The property also accepts {@link ElementContent}. The attribute takes text. */
  readonly rich?: true;
  /** What the option holds: text, a number, a CSS length, or one of a list of choices. Needed without a
   * `default`; the option is then `undefined` until it is set. A `'length'` is a number of pixels or
   * text, and needs a `parse` that tells them apart, as `rowHeight` has in grid-view.ts. */
  readonly type?: 'length' | 'number' | 'string' | readonly [string, ...string[]];
}

declare const textType: unique symbol;
/**
 * A `{ type: 'string' }` option whose text has a narrower type than `string`, too large a set to list
 * as choices: `{ type: 'string' } as TextOption<AutocompleteToken>`. Only the type checker sees it.
 */
export interface TextOption<T extends string> extends ElementPropDeclaration<string> {
  readonly [textType]: T;
  readonly type: 'string';
}

/** The `props` of an element declaration: an option name mapped to its default or its declaration. */
export type ElementProps = Record<string, ElementPropDeclaration | ViewPropValue>;

/** One event: `'native'` for a platform event of that name (`input`, `change`, `click`), or
 * `eventType<Detail>()` for a `CustomEvent`. */
export type ElementEvents = Record<string, ViewEventDeclaration<unknown> | 'native'>;

/** The control inside an element. */
export interface ElementControl {
  /** Selector of the native control an author may write inside the tag. Without it the element only
   * has its attribute form. */
  readonly authored?: string;
  /** `'focus'` when a click on an outside `<label>` only moves focus to the control, because a click
   * would do more: open a dialog, or check every box of a group. */
  readonly labelClick?: 'focus';
  /** What an author writes inside the tag, for the message about children that cannot be used. `…`
   * stands for the text that was found there. */
  readonly markup?: string;
  /** Options that belong to an authored control. Their properties read and write it, and their
   * attributes on the tag have no effect then. */
  readonly native?: readonly string[];
  /** Selector of the control the element renders itself. */
  readonly rendered: string;
}

/** Everything public about one element. Create it with {@link declareElement}. */
export interface ElementDeclaration<
  P extends ElementProps = ElementProps,
  R extends ViewProperties = ViewProperties,
  E extends ElementEvents = ElementEvents,
  Q extends string = string,
  M extends object = object,
  F extends string = string,
  C extends boolean = boolean,
  T extends string = string,
> {
  /** `'content'` when the children are the element's content, as in a card. Otherwise children the
   * element cannot use are reported in development. */
  readonly children?: 'content';
  /** The control that takes focus, label clicks and, when an author wrote it, the element's styles. */
  readonly control?: ElementControl;
  /** Options besides {@link formValue} that the user changes too, such as `indeterminate`. The factory
   * writes them on every render, as it does the value. */
  readonly current?: readonly string[];
  /** The utility class that gives the tag its `display`. It is left out while the tag is `hidden`. */
  readonly display?: string;
  readonly events?: E;
  /** The option a form submits. The factory's `onInput` and `onChange` receive it. */
  readonly formValue?: F;
  /** The built-in text. The element gets a `messages` property that overrides it for one instance. */
  readonly messages?: MessageSource<M>;
  /** Selector of the rendered controls that need an accessible name, where that is not
   * `control.rendered`. Development reports one without a name (SB405). */
  readonly names?: string;
  /** Options without an attribute, mapped to their default, as in `defineView`. A `value` that is the
   * {@link formValue} and has a `defaultValue` beside it shows that default until it is written. */
  readonly properties?: R;
  readonly props?: P;
  /** Options without which the attribute form renders nothing. */
  readonly required?: readonly Q[];
  /** Adds `rootClass` (`root-class`), for an element that renders a root of its own. */
  readonly rootClass?: C;
  /** Attributes of the tag that the template reads itself and that are no options, such as `form`. */
  readonly tagAttributes?: readonly T[];
}

/** The option and event names of a declaration, whatever they are. */
export type AnyElementDeclaration = ElementDeclaration;

type HasDefault<E> = E extends { readonly type: unknown }
  ? E extends { readonly default: ViewPropValue }
    ? true
    : false
  : true;
type BaseValue<E> = E extends { readonly [textType]: infer T }
  ? T
  : E extends { readonly type: readonly (infer V)[] }
    ? V
    : E extends { readonly type: 'string' }
      ? string
      : E extends { readonly type: 'number' }
        ? number
        : E extends { readonly type: 'length' }
          ? number | string
          : E extends { readonly default: infer T }
            ? WidenPropLiteral<T>
            : WidenPropLiteral<E>;
/** The value one `props` entry holds. */
type OptionValue<E> =
  | BaseValue<E>
  | (E extends { readonly rich: true } ? ElementContent : never)
  | (E extends { readonly pairAttributes: unknown } ? readonly [BaseValue<E>, BaseValue<E>] : never)
  | (E extends { readonly nullable: true } ? null : HasDefault<E> extends true ? never : undefined);

type DefaultOptions<P> = {
  -readonly [
    K in keyof P as P[K] extends { readonly defaultProperty: infer N extends string } ? N : never
  ]: OptionValue<P[K]>;
};
type MessageOptions<M> = keyof M extends never ? unknown : { messages: Partial<M> | undefined };
type RootOptions<C> = [C] extends [true] ? { rootClass: string | undefined } : unknown;

/** The properties a declaration gives its element. */
export type ElementOptions<D> =
  D extends ElementDeclaration<infer P, infer R, infer _E, infer _Q, infer M, infer _F, infer C>
    ? { -readonly [K in keyof P]: OptionValue<P[K]> } & { -readonly [K in keyof R]: R[K] } & {
        /** The `data-testid` of the element's root. */
        testId: string | undefined; // parse-once-exempt: the text of a DOM attribute
      } & DefaultOptions<P> &
        MessageOptions<M> &
        RootOptions<C>
    : never;

/** The events of a declaration. */
export type EventsOf<D> = D extends { readonly events?: infer E } ? NonNullable<E> : never;

type PascalCase<S extends string> = S extends `${infer Head}-${infer Tail}`
  ? `${Capitalize<Head>}${PascalCase<Tail>}`
  : Capitalize<S>;
/** The type of the event a declaration entry describes. */
export type DeclaredEvent<K, E> =
  E extends ViewEventDeclaration<infer Detail>
    ? CustomEvent<[Detail] extends [void] ? null : Detail>
    : K extends keyof HTMLElementEventMap
      ? HTMLElementEventMap[K]
      : Event;
type EventCallbacks<E, Value> = {
  [K in keyof E & string as `on${PascalCase<K>}`]?:
    | (K extends 'change' | 'input'
        ? (value: Value, event: Event) => void
        : E[K] extends ViewEventDeclaration<infer Detail>
          ? (detail: Detail, event: DeclaredEvent<K, E[K]>) => void
          : (event: DeclaredEvent<K, E[K]>) => void)
    | undefined;
};

type PairName<K, E> = K extends string
  ? E extends { readonly pairAttributes: readonly (infer Name extends string)[] }
    ? Name
    : never
  : never;
type PropAttributes<P> = {
  readonly [K in keyof P as AttributeName<K, P[K]> | PairName<K, P[K]>]: BaseValue<P[K]>;
};
/** What a template may write on the tag of a declaration. */
export type DeclaredSurface<D> =
  D extends ElementDeclaration<
    infer P,
    infer _R,
    infer _E,
    infer _Q,
    infer _M,
    infer _F,
    infer C,
    infer T
  >
    ? TemplateSurface<
        PropAttributes<P> &
          Readonly<Record<T | 'test-id', string>> &
          ([C] extends [true] ? { readonly 'root-class': string } : unknown),
        { readonly [K in keyof EventsOf<D>]: DeclaredEvent<K, EventsOf<D>[K]> }
      >
    : never;

type Values<D> = Omit<ElementOptions<D>, 'rootClass'>;
/** Required options that have no default a host could give instead. */
type RequiredNames<D> =
  D extends ElementDeclaration<infer P, infer _R, infer _E, infer Q>
    ? Exclude<
        Q,
        { [K in keyof P]: P[K] extends { readonly defaultProperty: string } ? K : never }[keyof P]
      >
    : never;
type FormValue<D> = D extends { readonly formValue?: infer F }
  ? NonNullable<F> extends keyof ElementOptions<D>
    ? ElementOptions<D>[NonNullable<F>]
    : never
  : never;

/** A required current value is given as itself or as its default, such as `value` or `defaultValue`.
 * As parameters of a union of functions, the choices for several names are intersected. */
type ValueOrDefault<D> =
  D extends ElementDeclaration<infer P, infer _R, infer _E, infer Q>
    ? {
        [K in Q & keyof P]: P[K] extends { readonly defaultProperty: infer N extends string }
          ? (
              options:
                | Record<K, NonNullable<OptionValue<P[K]>>>
                | Record<N, NonNullable<OptionValue<P[K]>>>
            ) => void
          : never;
      }[Q & keyof P] extends infer Choices
      ? [Choices] extends [never]
        ? unknown
        : [Choices] extends [(options: infer All) => void]
          ? All
          : never
      : never
    : never;

/**
 * The options object of a component's factory: its properties, with `rootClass` spelled `class`, and a
 * callback for each event (`onChange`, `onPageChange`). Required options are required here too; a
 * required current value can be given as its default instead.
 */
export type FactoryOptions<D> = ValueOrDefault<D> & {
  [K in keyof Values<D> as K extends RequiredNames<D> ? never : K]?: Values<D>[K] | undefined;
} & {
  [K in keyof Values<D> as K extends RequiredNames<D> ? K : never]: NonNullable<Values<D>[K]>;
} & ('rootClass' extends keyof ElementOptions<D> ? { class?: string | undefined } : unknown) &
  EventCallbacks<EventsOf<D>, FormValue<D>>;

/**
 * Declare an element's options, events and form behavior. `declaredElement()` builds its class from the
 * result and `elementFactory()` its lit factory.
 *
 * ```ts
 * export const meterDeclaration = declareElement({
 *   display: 'contents',
 *   props: {
 *     label: { type: 'string' },
 *     value: 0,
 *     size: { type: ['sm', 'md'], default: 'md' },
 *   },
 *   required: ['label'],
 *   rootClass: true,
 * });
 * ```
 */
export function declareElement<
  const P extends ElementProps = Record<never, never>,
  const R extends ViewProperties = Record<never, never>,
  const E extends ElementEvents = Record<never, never>,
  const Q extends (keyof P & string) | (keyof R & string) = never,
  M extends object = Record<never, never>,
  const F extends (keyof P & string) | (keyof R & string) = never,
  const C extends boolean = false,
  const T extends string = never,
>(
  declaration: ElementDeclaration<P, R, E, Q, M, F, C, T>
): ElementDeclaration<P, R, E, Q, M, F, C, T> {
  return declaration;
}

/** One option after {@link resolveDeclaration}: how its property and its attribute behave. */
export interface ResolvedOption {
  readonly attribute: string | undefined;
  /** The choices, for the message about an invalid value. */
  readonly choices: readonly string[] | undefined;
  /** How text becomes a value; `undefined` for an option without an attribute. */
  readonly conversion: AttributeConversion<ViewPropValue | undefined> | undefined;
  /** The value when nothing was set. */
  readonly default: unknown;
  /** The option whose value shows until this one is written: the default of a current value. */
  readonly fallback: string | undefined;
  readonly kind: 'boolean' | 'length' | 'number' | 'property' | 'string';
  readonly name: string;
  /** Belongs to an authored control: read from and written to it when it has a member of this name. */
  readonly native: boolean;
  /** `null` is a value of its own, the empty one. */
  readonly nullable: boolean;
  readonly pair: readonly [string, string] | undefined;
  readonly reflect: boolean;
  readonly rich: boolean;
  /** Part of a control's value: the default and the current one. */
  readonly stateful: boolean;
}

/** A declaration, looked up by name. Built once per element class. */
export interface ResolvedDeclaration {
  readonly byAttribute: ReadonlyMap<string, ResolvedOption>;
  readonly byName: ReadonlyMap<string, ResolvedOption>;
  /** Factory callback name to event name. */
  readonly callbacks: ReadonlyMap<string, string>;
  readonly declaration: AnyElementDeclaration;
  readonly observedAttributes: readonly string[];
}

const property = (name: string, initial: unknown, native = false): ResolvedOption => ({
  attribute: undefined,
  choices: undefined,
  conversion: undefined,
  default: initial,
  fallback: undefined,
  kind: 'property',
  name,
  native,
  nullable: false,
  pair: undefined,
  reflect: false,
  rich: false,
  stateful: false,
});

/** The options one `props` entry stands for: itself, and the default it names if it is a value. */
function resolveProp(
  name: string,
  entry: ElementPropDeclaration | ViewPropValue,
  native = false
): readonly ResolvedOption[] {
  const prop: ElementPropDeclaration = typeof entry === 'object' ? entry : { default: entry };
  const { defaultProperty, nullable = false, type } = prop;
  const choices = typeof type === 'object' ? type : undefined;
  if (prop.default === undefined && type === undefined) {
    throw new Error(`declareElement: "${name}" needs a \`default\` or a \`type\`.`);
  }
  const kind = (choices ? 'string' : (type ?? typeof prop.default)) as
    | 'boolean'
    | 'length'
    | 'number'
    | 'string';
  const sample = kind === 'boolean' ? false : kind === 'number' ? 0 : '';
  const validate = choices
    ? (value: ViewPropValue) => choices.includes(value as string)
    : prop.validate;
  const option: ResolvedOption = {
    attribute: prop.attribute ?? camelToKebab(name),
    choices,
    conversion: {
      default: undefined,
      parse:
        prop.parse ??
        ((raw) => (nullable && raw.trim() === '' ? undefined : builtinParseAttr(raw, sample))),
      ...(validate && { validate: validate as (value: ViewPropValue | undefined) => boolean }),
    },
    default: prop.default ?? (nullable ? null : undefined),
    fallback: undefined,
    kind,
    name,
    native: native || defaultProperty !== undefined,
    nullable,
    pair: prop.pairAttributes,
    reflect: prop.reflect === true,
    rich: prop.rich === true,
    stateful: defaultProperty !== undefined,
  };
  return defaultProperty === undefined
    ? [option]
    : [
        { ...option, name: defaultProperty },
        { ...option, attribute: undefined, fallback: defaultProperty, pair: undefined },
      ];
}

/** Check a declaration and index it. Throws for a mistake in it, once per element class. */
export function resolveDeclaration(declaration: AnyElementDeclaration): ResolvedDeclaration {
  const { events = {}, properties = {}, props = {} } = declaration;
  const byName = new Map<string, ResolvedOption>();
  const byAttribute = new Map<string, ResolvedOption>();
  const add = (option: ResolvedOption): void => {
    if (byName.has(option.name)) throw twoChannelsError('declareElement', option.name);
    byName.set(option.name, option);
    for (const attribute of [option.attribute, ...(option.pair ?? [])]) {
      if (attribute === undefined) continue;
      const other = byAttribute.get(attribute);
      if (other !== undefined) {
        throw duplicateAttributeError('declareElement', other.name, option.name, attribute);
      }
      byAttribute.set(attribute, option);
    }
  };
  const native = declaration.control?.native ?? [];
  for (const [name, entry] of Object.entries(props)) {
    resolveProp(name, entry, native.includes(name)).forEach(add);
  }
  for (const [name, initial] of Object.entries(properties)) {
    const option = property(name, initial, native.includes(name));
    // The value of a control that no attribute can hold, such as a list.
    const isValue =
      name === 'value' && declaration.formValue === name && 'defaultValue' in properties;
    add(isValue ? { ...option, fallback: 'defaultValue' } : option);
  }
  if (declaration.messages !== undefined) add(property('messages', undefined));
  if (declaration.rootClass === true) resolveProp('rootClass', { type: 'string' }).forEach(add);
  resolveProp('testId', { type: 'string' }).forEach(add);
  return {
    byAttribute,
    byName,
    callbacks: new Map(
      Object.keys(events).map((event) => [
        `on-${event}`.replaceAll(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
        event,
      ])
    ),
    declaration,
    observedAttributes: [
      ...byAttribute.keys(),
      ...(declaration.tagAttributes ?? []),
      'class',
      'defer-hydration',
      'hidden',
    ],
  };
}
