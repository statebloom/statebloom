// Definition-time half of `defineView`: validates one `defineView(options)` call and resolves
// everything its instances share: the prop/attribute maps, the rich-property entries, the declared
// events and CSS states, the render scheduler and the instrumentation name. Every check here throws
// once per definition, never per instance: a bad declaration is a static contract violation, never
// environment-dependent.
import { camelToKebab, isViewPropDeclaration } from './define-view-attributes.js';
import type {
  DefineViewOptions,
  ViewCssStates,
  ViewEventDeclaration,
  ViewEvents,
  ViewProperties,
  ViewPropDeclaration,
  ViewPropEntry,
  ViewProps,
  ViewPropValue,
} from './define-view-types.js';
import type { UpdateScheduler } from './reactive-controller.js';

/** Runs a flush immediately: the default `defineView` render commit. A local equivalent of
 * `MountHost`'s own (private) `synchronousScheduler`, defined here rather than reaching into that
 * module's internals, since `UpdateScheduler` (the only piece actually shared) is already exported
 * for reuse. */
const synchronousSchedule: UpdateScheduler = (flush) => flush();

/** Per-definition counter feeding the synthetic name for tag-less `defineView`s, like
 * render-profiler.ts's `syntheticHostCounter` and MountHost's `unnamed-host-N`. */
let syntheticViewCounter = 0;

/** A CSS `<custom-ident>`, which is what `:state()` requires. A name failing this could never be
 * selected, so declaring one is a definition-time authoring error rather than a silent dead hook.
 * Permissive at the top end (any non-ASCII code point is ident-valid in CSS) and strict where
 * mistakes happen: a leading digit, whitespace, a dot/colon, or an empty name. */
const CSS_CUSTOM_IDENT = /^-{0,2}[A-Za-z_\P{ASCII}][\w\P{ASCII}-]*$/u;

/** Everything one `defineView` call's instances share, resolved once at definition time. A hot update
 * replaces the four members that are not `readonly`, so read those off the definition at each use. */
export interface ViewDefinition<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
> {
  /**
   * The mutable indirection the HMR seam swaps. In production this is only ever `options`: its one
   * writer is the HMR registration's `applyOptions` (`registerHotDefinition` in
   * `define-view-element.ts`), which a production build compiles out with the rest of the HMR steps
   * (see `viewHotReload`), so `activeOptions.state`/`.template` reads are equivalent to reading
   * `options` directly.
   */
  activeOptions: DefineViewOptions<S, P, R, E, C>;
  readonly attrToKey: ReadonlyMap<string, keyof P & string>;
  readonly cssStateEntries: readonly [string, boolean][];
  /** Each prop key's declaration; a bare-default entry is normalized to `{ default }`. */
  readonly declarationOf: ReadonlyMap<keyof P & string, ViewPropDeclaration>;
  /** Each prop key's resolved default value, whichever entry shape declared it. */
  readonly defaultOf: ReadonlyMap<keyof P & string, ViewPropValue>;
  /** `emit`'s only source of truth. */
  readonly eventDeclarationOf: ReadonlyMap<string, ViewEventDeclaration<unknown>>;
  readonly eventEntries: readonly [string, ViewEventDeclaration<unknown>][];
  readonly keyToAttr: ReadonlyMap<keyof P & string, string>;
  readonly observedAttributes: readonly string[];
  /** The declared `props` entries, in declaration order. */
  readonly propEntries: readonly [keyof P & string, ViewPropEntry][];
  /** The declared rich, property-only inputs, in declaration order. A hot update changes only the
   * defaults, which seed new elements. */
  propertyEntries: readonly [string, unknown][];
  /** Input/state names whose values the inspector's peek must redact. */
  redactSet: ReadonlySet<string>;
  /** Prop keys whose declaration opted into property→attribute reflection. */
  readonly reflectSet: ReadonlySet<keyof P & string>;
  schedule: UpdateScheduler;
  /** Keys the shared render-metrics registry and names the element in diagnostics. */
  readonly viewName: string;
}

/** The parts of a definition that do not depend on its type parameters beyond the prop keys:
 * everything except `activeOptions`. What the input, inspection and event helpers read. */
export type ViewInputDefinition<P extends ViewProps> = Omit<
  ViewDefinition<unknown, P, ViewProperties, ViewEvents, ViewCssStates>,
  'activeOptions'
>;

type PropMaps<P extends ViewProps> = Pick<
  ViewDefinition<unknown, P, ViewProperties, ViewEvents, ViewCssStates>,
  | 'attrToKey'
  | 'declarationOf'
  | 'defaultOf'
  | 'keyToAttr'
  | 'observedAttributes'
  | 'propEntries'
  | 'reflectSet'
>;

/** Validate `options` and resolve the per-definition data every instance of the view shares. */
export function resolveViewDefinition<
  S,
  P extends ViewProps,
  R extends ViewProperties,
  E extends ViewEvents,
  C extends ViewCssStates,
>(options: DefineViewOptions<S, P, R, E, C>): ViewDefinition<S, P, R, E, C> {
  const propMaps = resolvePropMaps(options.props);
  // Rich, property-only inputs, captured like the prop maps above.
  const propertyEntries = Object.entries(options.properties ?? {}) as [string, unknown][];
  assertInputChannels(propMaps.propEntries, propertyEntries);
  // Declared custom events, captured once per definition like the prop maps above. This map is
  // `emit`'s only source of truth: an event it does not hold cannot be dispatched through `emit`,
  // which keeps the declaration and the component's actual behavior from drifting apart.
  //
  // Captured from `options`, not `activeOptions`, matching the prop maps above: this definition's
  // original declarations are what `emit` reads until a full reload swaps them in.
  // `define-view-hmr.ts`'s compatibility gate forces that reload for both declaration channels
  // below: an added/removed `events` key, or an altered `bubbles`/`cancelable`/`composed` init on
  // an unchanged event name (compared by resolved value, applying `emit`'s own defaults, so `{}` vs
  // `{ bubbles: true }` is not a change); and an added/removed `cssStates` key. The one case that
  // hot-swaps: a `cssStates` initial-presence value changed on an unchanged name. Presence is
  // applied once in the constructor (an initial value), and the HMR seam carries live per-instance
  // values across an edit to their initializers, the same way it carries state signal values.
  // Dev-only, and a reload clears it.
  const eventEntries = Object.entries(options.events ?? {}) as [
    string,
    ViewEventDeclaration<unknown>,
  ][];
  assertEventNames(eventEntries);
  // Declared CSS `:state()` hooks (name → initial presence). Validated at definition time, once per
  // `defineView` call, for the same reason as every other check here: an unmatchable state name is
  // a static contract violation, never environment-dependent.
  const cssStateEntries = Object.entries(options.cssStates ?? {}) as [string, boolean][];
  assertCssStateNames(cssStateEntries);
  return {
    ...propMaps,
    propertyEntries,
    eventEntries,
    eventDeclarationOf: new Map<string, ViewEventDeclaration<unknown>>(eventEntries),
    cssStateEntries,
    // Shared across instances, like the prop maps above, so every instance's render
    // commit goes through the same scheduler (or the synchronous default when the option is
    // omitted).
    schedule: options.schedule ?? synchronousSchedule,
    // Captured once per definition. The name keys the shared render-metrics registry (so all
    // instances of one definition aggregate under one HUD row); redactSet gates the inspector's peek.
    viewName: options.tag ?? `unnamed-view-${(syntheticViewCounter += 1)}`,
    redactSet: new Set(options.devtools?.redact ?? []),
    activeOptions: options,
  };
}

/** The prop keys, their default values, and the attribute ⇄ property-name mapping used by
 * `observedAttributes`/`attributeChangedCallback`. */
function resolvePropMaps<P extends ViewProps>(props: P | undefined): PropMaps<P> {
  const propEntries = Object.entries(props ?? {}) as [keyof P & string, ViewPropEntry][];
  // A `props` entry is either a bare `ViewPropValue` default (shorthand for `{ default }`) or a
  // richer `ViewPropDeclaration`. `declarationOf` holds the normalized declaration for every key, so
  // attribute coercion has exactly one path (`coerceDeclaredAttr`); `defaultOf` holds every key's
  // resolved default value.
  const declarationOf = new Map<keyof P & string, ViewPropDeclaration>(
    propEntries.map(([key, entry]) => [
      key,
      isViewPropDeclaration(entry) ? entry : { default: entry },
    ])
  );
  const defaultOf = new Map<keyof P & string, ViewPropValue>(
    propEntries.map(([key, entry]) => [key, isViewPropDeclaration(entry) ? entry.default : entry])
  );
  // Attribute name resolution: a declaration's `attribute` override, or the auto kebab-case
  // default, built with an explicit duplicate check. Two keys resolving to the same attribute name,
  // whether by
  // coincidence or a colliding custom override, is a definition-time authoring error, not a silent
  // last-key-wins overwrite.
  const attrToKey = new Map<string, keyof P & string>();
  const keyToAttr = new Map<keyof P & string, string>();
  for (const [key, entry] of propEntries) {
    const declaration = isViewPropDeclaration(entry) ? entry : undefined;
    const attrName = declaration?.attribute ?? camelToKebab(key);
    const existingKey = attrToKey.get(attrName);
    if (existingKey !== undefined && existingKey !== key) {
      throw duplicateAttributeError('defineView', existingKey, key, attrName);
    }
    attrToKey.set(attrName, key);
    keyToAttr.set(key, attrName);
  }
  // Keys opting into property→attribute reflection (`declaration.reflect === true`). Empty (and
  // therefore a no-op everywhere it is consulted) unless a declaration opts in; no reflection is
  // the default for every other prop.
  const reflectSet = new Set<keyof P & string>(
    propEntries
      .filter(([, entry]) => isViewPropDeclaration(entry) && entry.reflect === true)
      .map(([key]) => key)
  );
  return {
    attrToKey,
    declarationOf,
    defaultOf,
    keyToAttr,
    observedAttributes: [...attrToKey.keys()],
    propEntries,
    reflectSet,
  };
}

/** Two `props` of one `owner` call (`defineView`, `declareElement`) with one attribute name. */
export function duplicateAttributeError(
  owner: string,
  first: string,
  second: string,
  attrName: string
): Error {
  return new Error(
    `[SB304] ${owner}: props "${first}" and "${second}" both resolve to the ` +
      `attribute name "${attrName}" (one of them customized via a declared \`attribute\` name). ` +
      `Attribute names must be unique within a single ${owner} call. ` +
      'See: https://docs.statebloom.dev/diagnostics/#duplicate-attribute-name.'
  );
}

/** One name in both `props` and `properties` of one `owner` call. */
export function twoChannelsError(owner: string, key: string): Error {
  return new Error(
    `[SB305] ${owner}: "${key}" is declared in both props and properties. A name may belong to only ` +
      `one channel — props (reflected attribute) or properties (rich, property-only). ` +
      'See: https://docs.statebloom.dev/diagnostics/#input-in-two-channels.'
  );
}

/** Reject a name declared in both input channels, and the reserved `content` input name. */
function assertInputChannels(
  propEntries: readonly [string, ViewPropEntry][],
  propertyEntries: readonly [string, unknown][]
): void {
  // A name in both channels is an authoring error: one property cannot be both a reflected
  // attribute and a property-only rich input. Throw at definition time (once per defineView call),
  // not per instance: it is a static contract violation, never environment-dependent.
  const propKeySet = new Set(propEntries.map(([key]) => key));
  for (const [key] of propertyEntries) {
    if (propKeySet.has(key)) {
      throw twoChannelsError('defineView', key);
    }
  }
  // "content" is reserved on the `inputs` object every `state()`/`template()` receives: it always
  // carries the element's captured light-DOM children (`InputAccessors.content`). This is a
  // different namespace from `RESERVED_VIEW_FIELDS`/`reservedViewInputNames` in
  // `define-view-element.ts` (which guard the element instance's own members, i.e. `this.foo`); a
  // `props`/`properties` entry named "content" would instead be shadowed by this fixed
  // `inputs.content` field. Reject it at definition time, in the same style as the reserved-member
  // check but for this namespace.
  for (const [key] of [...propEntries, ...propertyEntries]) {
    if (key === 'content') {
      throw new Error(
        `[SB306] defineView: "content" is a reserved input name — every state()/template() call receives a ` +
          `fixed inputs.content field carrying the element's captured light-DOM children. ` +
          `Rename this props/properties entry. ` +
          'See: https://docs.statebloom.dev/diagnostics/#reserved-content-input.'
      );
    }
  }
}

function assertEventNames(eventEntries: readonly [string, ViewEventDeclaration<unknown>][]): void {
  for (const [name] of eventEntries) {
    if (name.trim() === '') {
      throw new Error(
        `[SB307] defineView: an \`events\` entry has an empty (or whitespace-only) event name. A dispatched ` +
          `event's type is what a consumer passes to addEventListener — it must be a real name. ` +
          'See: https://docs.statebloom.dev/diagnostics/#empty-event-name.'
      );
    }
  }
}

function assertCssStateNames(cssStateEntries: readonly [string, boolean][]): void {
  for (const [name] of cssStateEntries) {
    if (!CSS_CUSTOM_IDENT.test(name)) {
      throw new Error(
        `[SB308] defineView: \`cssStates\` name ${JSON.stringify(name)} is not a CSS <custom-ident>, so no ` +
          `\`:state(${name})\` selector could ever match it. Use a name starting with a letter, ` +
          `underscore or dash and containing only letters, digits, underscores and dashes. ` +
          'See: https://docs.statebloom.dev/diagnostics/#invalid-css-state-name.'
      );
    }
  }
}
