// Dev-only, state-preserving HMR for `defineView`. No runtime module imports this one (the package
// entry only re-exports it, and the element reads the hook it installs from
// `define-view-hooks.ts`), so a production build that never installs HMR (the create-statebloom
// Vite plugin's install runs only in dev, behind `apply: 'serve'` / `import.meta.env.DEV`) drops
// this whole file: the registry, the swap algorithm, the compatibility gate, and the Vite glue. The
// element-side steps the hook drives are a separate matter: they sit behind
// `define-view-hot-steps.ts`'s `viewHotReload`, which a production build compiles out whether or not
// this file is bundled.
//
// See ADR-0006 §2, "Hot reload does not trip the collision error", for the mechanism and the
// "compatible edit" contract this implements.
import { camelToKebab, isViewPropDeclaration } from './define-view-attributes.js';
import type { ViewPropEntry } from './define-view-types.js';
import { setDefineViewHotReloadHook } from './define-view.js';
import type {
  DefineViewHotReloadDecision,
  DefineViewHotReloadHook,
  DefineViewHotReloadRegistration,
  DefineViewOptions,
  HotReloadInstanceControls,
  ViewCssStates,
  ViewEventDeclaration,
  ViewEvents,
  ViewProperties,
  ViewProps,
} from './define-view.js';

// --- The dev registry: one entry per registered tag ----------------------------------------------

interface RegistryEntry {
  applyOptions(
    next: DefineViewOptions<unknown, ViewProps, ViewProperties, ViewEvents, ViewCssStates>
  ): void;
  /** Declared `cssStates` key set only, captured at first registration. Only the key set takes part
   * in the gate: an unchanged name's initial-presence boolean is an initial value applied once in
   * the constructor, and the HMR seam already carries live per-instance CSS-state values across an
   * edit to their initializers, so a value change hot-swaps. The values are not stored, so no
   * reader assumes they are compared. */
  readonly cssStateKeys: readonly string[];
  /** Declared `events` names mapped to their resolved `CustomEvent` init (`emit`'s own defaults
   * `bubbles ?? true`, `cancelable ?? false`, `composed ?? true` already applied), captured at
   * first registration. Normalized once here, rather than diffing raw declarations at compare time,
   * so `{}` and `{ bubbles: true }` (the same emitted event, spelled two ways) are never read as a
   * change, and so the gate's comparison is a flat map-equality check instead of re-deriving
   * defaults on every `applyDefineViewHotUpdate` call. */
  readonly eventInits: ReadonlyMap<string, ResolvedEventInit>;
  /** Whether the class is form-associated, which the platform reads once, when the tag is defined. What
   * `formValue()` was given is read from the active options, so an edit to that swaps. */
  readonly formAssociated: boolean;
  readonly instances: ReadonlySet<HotReloadInstanceControls>;
  /** Each declared prop's resolved default, attribute name and reflect flag, captured at first
   * registration: the per-definition prop maps are resolved once from the original options, so an edit
   * to any of these on an unchanged key is not applied by a swap. */
  readonly propDeclarations: ReadonlyMap<string, ResolvedPropDeclaration>;
  readonly propertyKeys: readonly string[];
  readonly propKeys: readonly string[];
  /** `delegatesFocus` of the shadow root, or `undefined` without one: an element attaches its root once.
   * The styles are read from the active options, so an edit to them swaps. */
  readonly shadow: boolean | undefined;
  readonly stableClass: CustomElementConstructor;
}

/** The `CustomEvent` init fields a declared event resolves to once `emit`'s own optional defaults
 * are applied (see `emit()` in define-view.ts: `bubbles ?? true`, `cancelable ?? false`,
 * `composed ?? true`). Duplicated here rather than imported: the three literals are small, stable
 * public-API defaults (changing them would be a breaking change to `events` on its own), and
 * sharing three booleans does not justify a new package export. */
interface ResolvedEventInit {
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly composed: boolean;
}

/** Resolve a raw `events` declaration map to {@link ResolvedEventInit}s, name by name. */
function resolveEventInits(events: ViewEvents): ReadonlyMap<string, ResolvedEventInit> {
  const resolved = new Map<string, ResolvedEventInit>();
  for (const [name, declaration] of Object.entries(events) as [
    string,
    ViewEventDeclaration<unknown>,
  ][]) {
    resolved.set(name, {
      bubbles: declaration.bubbles ?? true,
      cancelable: declaration.cancelable ?? false,
      composed: declaration.composed ?? true,
    });
  }
  return resolved;
}

/** Resolved-event-init map equality: same event names and, for every name, the same resolved
 * bubbles/cancelable/composed. Comparing sizes plus a one-directional lookup is sufficient for set
 * equality here (as in {@link sameKeySet}): with equal sizes, every name in `a` matching one in `b`
 * means neither map holds a name absent from the other. */
function sameEventInits(
  a: ReadonlyMap<string, ResolvedEventInit>,
  b: ReadonlyMap<string, ResolvedEventInit>
): boolean {
  if (a.size !== b.size) return false;
  for (const [name, initA] of a) {
    const initB = b.get(name);
    if (
      initB === undefined ||
      initA.bubbles !== initB.bubbles ||
      initA.cancelable !== initB.cancelable ||
      initA.composed !== initB.composed
    ) {
      return false;
    }
  }
  return true;
}

/** The data fields of a `props` entry that `resolveViewDefinition` freezes per definition. `parse` and
 * `validate` are functions, recreated on every module re-execution, so they cannot be compared. */
interface ResolvedPropDeclaration {
  readonly attribute: string;
  readonly default: unknown;
  readonly reflect: boolean;
}

/** Resolve a raw `props` map the way `resolvePropMaps` does (bare default ≡ `{ default }`). */
function resolvePropDeclarations(
  props: Readonly<Record<string, ViewPropEntry>> | undefined
): ReadonlyMap<string, ResolvedPropDeclaration> {
  const resolved = new Map<string, ResolvedPropDeclaration>();
  for (const [key, entry] of Object.entries(props ?? {})) {
    const declaration = isViewPropDeclaration(entry) ? entry : undefined;
    resolved.set(key, {
      attribute: declaration?.attribute ?? camelToKebab(key),
      default: declaration === undefined ? entry : declaration.default,
      reflect: declaration?.reflect === true,
    });
  }
  return resolved;
}

function samePropDeclarations(
  a: ReadonlyMap<string, ResolvedPropDeclaration>,
  b: ReadonlyMap<string, ResolvedPropDeclaration>
): boolean {
  if (a.size !== b.size) return false;
  for (const [key, declA] of a) {
    const declB = b.get(key);
    if (
      declB === undefined ||
      !Object.is(declA.default, declB.default) ||
      declA.attribute !== declB.attribute ||
      declA.reflect !== declB.reflect
    ) {
      return false;
    }
  }
  return true;
}

const registry = new Map<string, RegistryEntry>();

/** Outcome of a hot update driven through {@link applyDefineViewHotUpdate}. */
export type DefineViewHotUpdateResult =
  | {
      /** How many live instances were refreshed. */
      readonly instances: number;
      /** The live implementation was swapped in place. */
      readonly kind: 'swapped';
      /** State-field keys that were added or removed by the edit (their values are reset). */
      readonly resetStateKeys: readonly string[];
    }
  | {
      /** The edit is not swappable in place; the consumer must fall back to a full page reload. */
      readonly kind: 'reload';
      readonly reason: string;
    }
  | {
      /** No definition is registered under this tag (nothing to update). */
      readonly kind: 'unregistered';
    };

/** Set equality over declared-input key arrays (order-independent). */
function sameKeySet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((key) => setB.has(key));
}

/**
 * Swap one live instance in place: snapshot its state, tear down controllers + the render effect,
 * re-derive state under the new options, carry compatible values back, and rebuild. Returns the
 * state-field keys that changed (added/removed).
 *
 * Throws what a step throws (a teardown stage, the new `state()`, the new template's first render);
 * the caller records the error, swaps the remaining instances, and falls back to a full reload. A
 * throw from the teardown or the new `state()` leaves the instance torn down: its render effect
 * disposed, its controllers released and its disposers run, its last render left on screen with
 * nothing live behind it, and its state still recorded as derived from the old options. It stays
 * tracked as live, so the next compatible swap retries it, and if it is removed and connected
 * again first, that connect re-derives it under the active options (`refreshStaleGeneration` in
 * `define-view-hot-steps.ts`). A throw from the first render leaves it rebuilt on the new
 * generation, its render effect alive, as for any first render that throws.
 */
function hotReplaceInstance(controls: HotReloadInstanceControls): readonly string[] {
  const beforeValues = controls.snapshotState();
  const beforeKeys = controls.stateKeys();
  controls.teardown();
  controls.rederive();
  const afterKeys = controls.stateKeys();
  controls.restoreState(beforeValues); // restores the intersection; dropped keys are simply absent
  controls.rebuild();
  const reset: string[] = [];
  for (const key of beforeKeys) if (!afterKeys.has(key)) reset.push(key);
  for (const key of afterKeys) if (!beforeKeys.has(key)) reset.push(key);
  return reset;
}

/**
 * Apply a hot update to the definition registered under `tag`, using `newOptions` (the edited
 * component's options). The dev-only apply seam the create-statebloom Vite plugin's injected code
 * drives on a re-execution, and the seam tests call directly to simulate an HMR update
 * deterministically.
 *
 * The compatibility contract: a change to the declared `props`/`properties` key
 * sets is incompatible (property accessors + observed attributes are fixed at construction), so the
 * result is `reload`. Two more declaration channels gate the same way: an added/removed `events`
 * key, or an altered `bubbles`/`cancelable`/`composed` init on an unchanged event name (compared by
 * resolved value, with `emit`'s own defaults applied, so re-spelling a default is not a change);
 * an added/removed `cssStates` key; an added/removed `formAssociated`; and an added/removed `shadow`, or
 * another `delegatesFocus` in it. A `cssStates`
 * initial-presence value changed on an unchanged name is not gated (see
 * {@link RegistryEntry.cssStateKeys}) and still swaps. When
 * nothing incompatible changed, every live instance is swapped in place, preserving prop values and
 * every state signal whose key survives; added/removed state keys reset and are reported in
 * `resetStateKeys`. A throw in the new `state()`/`template()` recovers to `reload` rather than
 * crashing.
 *
 * A changed `schedule`, `properties` default or `devtools.redact` is applied by the swap
 * (`applyOptions` in `define-view-hot-steps.ts`): the next commit goes through the new
 * scheduler, a new element starts with the new default while a live one keeps its value, and the
 * inspector redacts the new names.
 *
 * An instance that is detached when a compatible update runs is not touched here (running its
 * `state()` on a detached node would have side effects with nothing to render); it catches up on
 * its next connect, which re-derives it under the repointed options (`refreshStaleGeneration` in
 * `define-view-hot-steps.ts`). An incompatible update repoints nothing, so a detached instance
 * reconnects as a live one stayed: untouched.
 */
export function applyDefineViewHotUpdate<
  S,
  P extends ViewProps = Record<never, never>,
  R extends ViewProperties = Record<never, never>,
  E extends ViewEvents = Record<never, never>,
  C extends ViewCssStates = Record<never, never>,
  T = never,
>(tag: string, newOptions: DefineViewOptions<S, P, R, E, C, T>): DefineViewHotUpdateResult {
  const entry = registry.get(tag);
  if (entry === undefined) return { kind: 'unregistered' };

  const newPropKeys = Object.keys(newOptions.props ?? {});
  const newPropertyKeys = Object.keys(newOptions.properties ?? {});
  if (
    !sameKeySet(newPropKeys, entry.propKeys) ||
    !sameKeySet(newPropertyKeys, entry.propertyKeys)
  ) {
    return {
      kind: 'reload',
      reason:
        `defineView("${tag}"): declared inputs changed (props/properties keys) — a full reload is ` +
        `required because a live element's property accessors and observed attributes are fixed at ` +
        `construction and cannot change in place.`,
    };
  }

  // A prop's default, attribute name or reflect flag changed on an unchanged key: the prop maps are
  // resolved once from the original options, so every element would keep the old declaration.
  if (!samePropDeclarations(resolvePropDeclarations(newOptions.props), entry.propDeclarations)) {
    return {
      kind: 'reload',
      reason:
        `defineView("${tag}"): a declared prop's default, attribute name or reflect flag changed — a ` +
        `full reload is required because the prop maps are resolved once per definition and cannot ` +
        `be re-derived in place.`,
    };
  }

  // The same applies to the `events` declaration channel: a key added/removed, or an existing
  // name's resolved bubbles/cancelable/composed changed, is incompatible for the same reason as
  // props: `emit`'s dispatch contract (`eventDeclarationOf` in define-view.ts) is captured once per
  // definition and cannot be re-derived in place without reconstructing it.
  const newEventInits = resolveEventInits(newOptions.events ?? {});
  if (!sameEventInits(newEventInits, entry.eventInits)) {
    return {
      kind: 'reload',
      reason:
        `defineView("${tag}"): declared events changed (event names, or bubbles/cancelable/composed ` +
        `on an existing name) — a full reload is required because \`emit\`'s dispatch contract is ` +
        `captured once per definition, the same way declared props/properties are, and cannot be ` +
        `re-derived in place.`,
    };
  }

  // And to `cssStates`, but by key set only: an initial-presence value change on an unchanged name
  // is excluded (see RegistryEntry.cssStateKeys) and falls through to the swap below.
  const newCssStateKeys = Object.keys(newOptions.cssStates ?? {});
  if (!sameKeySet(newCssStateKeys, entry.cssStateKeys)) {
    return {
      kind: 'reload',
      reason:
        `defineView("${tag}"): declared cssStates changed (state names) — a full reload is required ` +
        `because \`:state()\` hooks are validated and attached once per definition, the same way ` +
        `declared props/properties are, and cannot be re-derived in place.`,
    };
  }

  // The platform reads whether a class is form-associated once, when its tag is defined, and an element
  // attaches its shadow root once and cannot drop it.
  if (
    (newOptions.formAssociated !== undefined) !== entry.formAssociated ||
    newOptions.shadow?.delegatesFocus !== entry.shadow
  ) {
    return {
      kind: 'reload',
      reason:
        `defineView("${tag}"): formAssociated or shadow was added or removed, or delegatesFocus ` +
        `changed — a full reload is required because the platform fixes them once.`,
    };
  }

  // Repoint the stable class at the new options, then refresh every live instance. Each instance
  // swaps on its own, so one whose swap throws (see `hotReplaceInstance` for the state it is left
  // in) does not keep the instances after it on the old generation. Any throw recovers to a
  // full-reload fallback that carries the error, never an uncaught crash.
  entry.applyOptions(
    newOptions as unknown as DefineViewOptions<
      unknown,
      ViewProps,
      ViewProperties,
      ViewEvents,
      ViewCssStates
    >
  );
  const resetKeys = new Set<string>();
  const failures: string[] = [];
  for (const controls of entry.instances) {
    try {
      for (const key of hotReplaceInstance(controls)) resetKeys.add(key);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (failures.length > 0) {
    // The lone error's message as-is; several messages behind a count.
    const count =
      failures.length > 1
        ? `defineView("${tag}"): ${failures.length} live instances failed to swap: `
        : '';
    return { kind: 'reload', reason: count + failures.join('; ') };
  }
  return { kind: 'swapped', instances: entry.instances.size, resetStateKeys: [...resetKeys] };
}

// --- The hook `defineView` calls ------------------------------------------------------------------

/** Reason queued for the next Vite `accept` handler to trigger a full reload (an incompatible edit
 * reached through the module-re-execution path; a direct seam call does not queue one). */
let pendingReloadReason: string | null = null;

const hook: DefineViewHotReloadHook = (
  registration: DefineViewHotReloadRegistration,
  options: DefineViewOptions<unknown, ViewProps, ViewProperties, ViewEvents, ViewCssStates>
): DefineViewHotReloadDecision => {
  const existing = registry.get(registration.tag);
  if (existing === undefined) {
    registry.set(registration.tag, {
      propKeys: registration.propKeys,
      propertyKeys: registration.propertyKeys,
      propDeclarations: resolvePropDeclarations(options.props),
      // Normalized once at first registration and never refreshed after a swap. That cannot go
      // stale: any edit that would make either field disagree with the live definition is exactly
      // the edit the gate above turns into a `reload` instead of a `swapped` outcome, so on every
      // `swapped` outcome these still equal what the new options resolve to.
      eventInits: resolveEventInits(registration.events),
      cssStateKeys: Object.keys(registration.cssStates),
      formAssociated: options.formAssociated !== undefined,
      shadow: options.shadow?.delegatesFocus,
      stableClass: registration.stableClass,
      applyOptions: registration.applyOptions,
      instances: registration.instances,
    });
    return { kind: 'register' };
  }
  // An already-registered tag re-defining itself is a hot update: swap through the existing
  // (stable,
  // registered) definition, never the throwaway new class the re-execution just built.
  const result = applyDefineViewHotUpdate(registration.tag, options);
  if (result.kind === 'reload') {
    pendingReloadReason = result.reason;
    return { kind: 'reload', reason: result.reason, stableClass: existing.stableClass };
  }
  return { kind: 'swapped', stableClass: existing.stableClass };
};

/** Install the dev HMR hook so `defineView` hot-swaps a re-defined tag instead of throwing the
 * registration-collision error. Idempotent. The create-statebloom Vite plugin injects a call to
 * this (dev only) before a component module's `defineView` calls run. In a production build it
 * changes nothing, since `defineView` and the element never consult the hook there (see
 * `viewHotReload` in `define-view-hot-steps.ts`), but a call still keeps this module in the bundle:
 * call it only in development. */
export function installDefineViewHotReload(): void {
  setDefineViewHotReloadHook(hook);
}

/** Remove the dev HMR hook (restoring `defineView`'s registration-collision throw) and clear the
 * registry. Primarily for tests and teardown. */
export function uninstallDefineViewHotReload(): void {
  setDefineViewHotReloadHook(null);
  registry.clear();
  pendingReloadReason = null;
}

// --- Vite glue the create-statebloom plugin's injected accept handler calls ---------------------------

/** The subset of Vite's `import.meta.hot` the accept glue needs, declared locally so this package
 * takes no Vite type dependency (it is embeddable by any host, not just Vite apps). */
export interface ViteHotContext {
  accept(callback: (updatedModule: unknown) => void): void;
  invalidate(message?: string): void;
}

/** Drain any queued incompatible-edit reload reason (set when a module re-execution produced a
 * `reload` decision). Returns `null` when the last update swapped cleanly. */
export function drainDefineViewHotReloadReload(): string | null {
  const reason = pendingReloadReason;
  pendingReloadReason = null;
  return reason;
}

/**
 * Wire a consumer module's `import.meta.hot` to the `defineView` HMR path. The create-statebloom Vite
 * plugin appends a call to this at the end of every module that calls `defineView`. Vite re-evaluates
 * the module on edit (re-running `defineView`, which applies the swap through the hook); this handler
 * then drains any incompatible-edit reason and triggers the documented full-reload fallback.
 */
export function acceptDefineViewHotReload(hot: ViteHotContext): void {
  hot.accept((_updatedModule) => {
    const reason = drainDefineViewHotReloadReload();
    if (reason !== null) hot.invalidate(reason);
  });
}
