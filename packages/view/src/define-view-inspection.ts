// Read-only views of a `defineView` instance for the two dev-only seams: the instrumentation
// target, and the HMR state snapshot/restore helpers. `define-view-element.ts` reaches them only
// through `viewInstrumentation` and `viewHotReload`, which a production build leaves `undefined`,
// so a production bundle holds none of this module (`define-view-hmr.prod-bundle.node.test.ts`).
import type { ViewInputDefinition } from './define-view-definition.js';
import type { DefineViewInstrumentationTarget, ViewProps } from './define-view-types.js';
import type { ReactiveController } from './reactive-controller.js';
import { RenderCauseController } from './render-cause.js';
import type { Dispose, ReadonlySignal, Signal } from './signals.js';

/** True when a value is a signal accessor (callable with `.peek` and `.set`). Same check as
 * context.ts's `isSignalLike`; used to describe state fields without handing out the live signal.
 * */
function isSignalLike(value: unknown): value is Signal<unknown> {
  return (
    typeof value === 'function' &&
    typeof (value as Partial<Signal<unknown>>).peek === 'function' &&
    typeof (value as Partial<Signal<unknown>>).set === 'function'
  );
}

/** Snapshot the signal-valued fields of a state object, by key. Dev-only HMR helper. */
export function snapshotStateSignals(state: unknown): ReadonlyMap<string, unknown> {
  const out = new Map<string, unknown>();
  if (state === null || typeof state !== 'object') return out;
  for (const [key, field] of Object.entries(state as Record<string, unknown>)) {
    if (isSignalLike(field)) out.set(key, field.peek());
  }
  return out;
}

/** The signal-valued keys of a state object. Dev-only HMR helper. */
export function stateSignalKeys(state: unknown): ReadonlySet<string> {
  const out = new Set<string>();
  if (state === null || typeof state !== 'object') return out;
  for (const [key, field] of Object.entries(state as Record<string, unknown>)) {
    if (isSignalLike(field)) out.add(key);
  }
  return out;
}

/** Restore snapshotted values into whatever matching signals the freshly-derived state exposes. A key
 * with no matching signal in the new state is dropped (its field was removed by the edit). Dev-only. */
export function restoreStateSignals(state: unknown, values: ReadonlyMap<string, unknown>): void {
  if (state === null || typeof state !== 'object') return;
  const record = state as Record<string, unknown>;
  for (const [key, value] of values) {
    const field = record[key];
    if (isSignalLike(field)) field.set(value);
  }
}

/** The element members the instrumentation target reads: always the live element itself. */
export interface InspectableView {
  addController(controller: ReactiveController): void;
  readonly inputAccessors: object;
  readonly propSignals: ReadonlyMap<string, Signal<unknown>>;
  readonly renderTick: Signal<number>;
  readonly viewState: unknown;
}

/** Build the narrow read-only instrumentation target for one instance. Called only when the dev
 * hook is set (`instrumentViewElement` in `define-view-element.ts`). */
export function createInstrumentationTarget<P extends ViewProps>(
  el: InspectableView,
  def: ViewInputDefinition<P>,
  commitTracker: () => Dispose | undefined
): DefineViewInstrumentationTarget {
  // First, so that the causes are known when a profiler records the render.
  const causes = new RenderCauseController({
    commitTracker,
    propSignals: el.propSignals,
    renderTick: el.renderTick,
  });
  el.addController(causes);
  return {
    addController: (controller) => el.addController(controller),
    describeInputs: () => [
      ...def.propEntries.map(([name]) => {
        // `type` is always `typeof` the resolved default (`defaultOf`), never `typeof` the raw
        // props entry: for a rich `ViewPropDeclaration` that entry is an object, which would
        // misreport every declared prop's type as `'object'`.
        const type = typeof def.defaultOf.get(name);
        const declaration = def.declarationOf.get(name)!;
        const hasParse = declaration.parse !== undefined;
        const hasValidate = declaration.validate !== undefined;
        const constraint =
          hasParse && hasValidate
            ? ('parse+validate' as const)
            : hasParse
              ? ('parse' as const)
              : hasValidate
                ? ('validate' as const)
                : ('none' as const);
        return {
          channel: 'attribute' as const,
          name,
          type,
          attribute: {
            constraint,
            name: def.keyToAttr.get(name)!,
            reflect: def.reflectSet.has(name),
          },
        };
      }),
      ...def.propertyEntries.map(([name, defaultValue]) => ({
        channel: 'property' as const,
        name,
        type: typeof defaultValue,
      })),
    ],
    describeState: () => {
      const st = el.viewState;
      if (st === null || typeof st !== 'object') return [];
      return Object.keys(st).map((name) => {
        const field = (st as Record<string, unknown>)[name];
        return {
          isSignal: isSignalLike(field),
          name,
          type: isSignalLike(field) ? typeof field.peek() : typeof field,
        };
      });
    },
    name: def.viewName,
    renderCauses: () => causes.causes,
    peekInput: (name) => {
      if (def.redactSet.has(name)) return { kind: 'redacted' };
      const accessor = (el.inputAccessors as Record<string, ReadonlySignal<unknown>>)[name];
      if (accessor === undefined) return { kind: 'unavailable' };
      return { kind: 'value', value: accessor.peek() };
    },
    peekState: (name) => {
      const st = el.viewState;
      if (st === null || typeof st !== 'object') return { kind: 'unavailable' };
      if (def.redactSet.has(name)) return { kind: 'redacted' };
      if (!Object.prototype.hasOwnProperty.call(st, name)) return { kind: 'unavailable' };
      const field = (st as Record<string, unknown>)[name];
      return { kind: 'value', value: isSignalLike(field) ? field.peek() : field };
    },
  };
}
