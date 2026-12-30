// Dev-only instrumentation for `defineView`, the counterpart of the MountHost render profiler: one
// ReactiveController, attached via `define-view.ts`'s dev seam, that (a) times each committed flush
// and reports it to the shared render-metrics registry the HUD subscribes to, and (b)
// registers/deregisters the instance in a per-instance inspection registry across
// connect/disconnect. `define-view.ts` imports nothing from this module (it only reads a nullable
// hook), so a production build that never calls `installDefineViewProfiler` tree-shakes this whole
// file (controller, registry, and installers), as MountHost tree-shakes render-profiler.
import type { Dispose } from './signals.js';
import { installMountHostProfiler, recordRender } from './render-profiler.js';
import { setDefineViewInstrumentationHook } from './define-view.js';
import type {
  DefineViewInstrumentationTarget,
  InputDescriptor,
  InspectionValue,
  StateFieldDescriptor,
} from './define-view.js';
import type { ReactiveController } from './reactive-controller.js';

// --- Per-instance inspection registry (the <sb-inspector> Components data source) ------------------

/** One live `defineView` instance, as the inspector sees it: metadata accessors + an opt-in,
 * redaction-aware value peek. Read-only: never exposes a live signal or the raw element. */
export interface InspectableComponent {
  readonly describeInputs: () => readonly InputDescriptor[];
  readonly describeState: () => readonly StateFieldDescriptor[];
  readonly instanceId: number;
  readonly name: string;
  readonly peekInput: (name: string) => InspectionValue;
  readonly peekState: (name: string) => InspectionValue;
}

const inspectables = new Map<number, InspectableComponent>();
const inspectListeners = new Set<(components: readonly InspectableComponent[]) => void>();
let instanceCounter = 0;
let inspectNotifyQueued = false;

// One notification per microtask turn: mounting N views connects N instances in a row, and a
// per-connect copy of the registry would cost O(N²) while every listener re-rendered N times.
function notifyInspectables(): void {
  if (inspectNotifyQueued || inspectListeners.size === 0) return;
  inspectNotifyQueued = true;
  queueMicrotask(() => {
    inspectNotifyQueued = false;
    if (inspectListeners.size === 0) return;
    const list = [...inspectables.values()];
    for (const fn of inspectListeners) fn(list);
  });
}

/** Current live inspectable `defineView` instances, one per connected element. */
export function getInspectableComponents(): readonly InspectableComponent[] {
  return [...inspectables.values()];
}

/** Subscribe to inspectable-registry changes (register/deregister), at most once per microtask turn.
 * Returns an unsubscribe. Does not fire immediately; read {@link getInspectableComponents} for the initial state. */
export function subscribeInspectable(
  fn: (components: readonly InspectableComponent[]) => void
): Dispose {
  inspectListeners.add(fn);
  return () => {
    inspectListeners.delete(fn);
  };
}

/** Clear the inspectable registry and instance counter (keeps subscribers). For tests. */
export function resetInspectables(): void {
  inspectables.clear();
  instanceCounter = 0;
}

// --- The controller -------------------------------------------------------------------------------

/** Options for {@link DefineViewInstrumentationController}. */
export interface DefineViewProfilerOptions {
  /** Injectable monotonic clock (ms). Defaults to `performance.now()`. Tests inject a fake clock. */
  now?: () => number;
}

/**
 * A {@link ReactiveController} attached to a `defineView` element via the dev seam. Times each
 * committed flush (start in `hostUpdate`, elapsed in `hostUpdated`) and reports it to the shared
 * render-metrics registry keyed by the element's name; registers the instance as inspectable on
 * `hostConnected` and deregisters on `hostDisconnected`. Under a coalescing scheduler, `hostUpdated`
 * fires once per DOM commit, so N rapid writes record exactly one render.
 */
export class DefineViewInstrumentationController implements ReactiveController {
  readonly #instanceId: number;
  readonly #now: () => number;
  readonly #target: DefineViewInstrumentationTarget;
  #start = 0;

  constructor(target: DefineViewInstrumentationTarget, options?: DefineViewProfilerOptions) {
    this.#now = options?.now ?? (() => performance.now());
    this.#target = target;
    this.#instanceId = instanceCounter += 1;
  }

  hostUpdate(): void {
    this.#start = this.#now();
  }

  hostUpdated(): void {
    recordRender(this.#target.name, this.#now() - this.#start, this.#target.renderCauses());
  }

  hostConnected(): void {
    const target = this.#target;
    inspectables.set(this.#instanceId, {
      describeInputs: () => target.describeInputs(),
      describeState: () => target.describeState(),
      instanceId: this.#instanceId,
      name: target.name,
      peekInput: (name) => target.peekInput(name),
      peekState: (name) => target.peekState(name),
    });
    notifyInspectables();
  }

  hostDisconnected(): void {
    inspectables.delete(this.#instanceId);
    notifyInspectables();
  }
}

// --- Install seams --------------------------------------------------------------------------------

/** A factory the install seam calls per newly constructed `defineView` target (or `null` to attach
 * none). Counterpart of `MountHostProfilerFactory`. */
export type DefineViewProfilerFactory = (
  target: DefineViewInstrumentationTarget
) => ReactiveController | null;

/**
 * Opt every subsequently constructed `defineView` element into dev instrumentation. Dev-only: call
 * once at bootstrap behind `import.meta.env.DEV`. Counterpart of `installMountHostProfiler`.
 *  - `installDefineViewProfiler()` / `(true)`: attach the default instrumentation controller.
 *  - `installDefineViewProfiler(factory)`: attach a custom controller (inject a clock, or return
 *    null).
 *  - `installDefineViewProfiler(false)`: uninstall.
 */
export function installDefineViewProfiler(
  install: boolean | DefineViewProfilerFactory = true
): void {
  if (install === false) {
    setDefineViewInstrumentationHook(null);
    return;
  }
  const factory: DefineViewProfilerFactory =
    typeof install === 'function'
      ? install
      : (target) => new DefineViewInstrumentationController(target);
  setDefineViewInstrumentationHook((target) => {
    const controller = factory(target);
    if (controller) target.addController(controller);
  });
}

/**
 * Unified dev profiler installer: wires both the MountHost render profiler and the `defineView`
 * instrumentation, so one call behind `import.meta.env.DEV` covers both hosts. Lives here (not
 * render-profiler.ts) to keep the dependency edge one-directional and avoid an import cycle.
 */
export function installRuntimeProfiler(): void {
  installMountHostProfiler();
  installDefineViewProfiler();
}
