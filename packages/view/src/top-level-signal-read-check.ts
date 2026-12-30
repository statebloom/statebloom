// Dev-only diagnostic: a signal or prop-accessor read at the top level of a
// `defineView` `state()` body.
//
// The failure it names. `state(props, host)` runs exactly once per element, and nothing tracks its
// reads, so `const v = props.value()` there captures the value once and never updates. Solid 2.0
// reports the same bug class as `STRICT_READ_UNTRACKED`.
//
// Mechanism (Solid's model: a window opened around the body, closed by any nested scope).
//   - `openTopLevelReadWindow` runs `state()` inside a window. It records the tracking scope current
//     at that moment: the enclosing observer, or (when none) a disposed sentinel reaction, which
//     `subscribe()` ignores exactly as it ignores `null`, so tracking is unchanged.
//   - In development every signal/computed accessor is wrapped (`createTopLevelReadGuard`); the
//     wrapper reports a read only while a window is open and the current tracking scope is still the
//     window's own. A `computed`/`effect` body, or a plain `untrack()`, replaces the scope, so reads
//     there are silent; `.peek()` and a read after `state()` returned (closures, handlers,
//     `template()`) never reach the check.
//   - One warning per (view tag, call site).
//
// Dev-only and absent from production. `signals.ts` and `define-view-element.ts` reach this
// module only inside bare `process.env.NODE_ENV !== 'production'` branches, so a production bundle
// folds them away and `"sideEffects": false` drops the module; the production read path has no
// extra branch (`top-level-signal-read-check.prod-bundle.node.test.ts`). Nothing here is exported from any package
// entry point: no public surface.
import { TOP_LEVEL_SIGNAL_READ } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

/** The tracking-scope seam `signals.ts` hands over: read/replace its `currentObserver`. */
export interface ObserverProbe {
  get(): object | null;
  /** A disposed reaction: never linked into the graph, distinct from `null` and from any real scope. */
  readonly sentinel: object;
  set(observer: object | null): void;
}

interface StrictWindow {
  readonly scope: object | null;
  readonly tag: string;
}

let probe: ObserverProbe | undefined;
let current: StrictWindow | undefined;
/** True while a guarded accessor is itself running: a wrapped accessor reading another (a readonly
 * view over a signal) is one read, reported once, at the outer call site. */
let inside = false;
const warnedSites = new Set<string>();

/** The top-level read warning text for element `tag`, naming the signal or prop when it has a debug name. */
export function topLevelReadMessage(tag: string, nodeName: string | undefined): string {
  const subject = nodeName === undefined ? 'A signal or prop' : `The signal or prop "${nodeName}"`;
  return (
    `<${tag}>: ${subject} was read at the top level of state(), which runs once per element — ` +
    `the value is captured once and never updates. Read it inside computed()/effect()/template() ` +
    `or a returned closure, or wrap a deliberate snapshot in untrack() / .peek(). See: ${TOP_LEVEL_SIGNAL_READ.url}.`
  );
}

/** Runs `fn` (the `state()` call) inside a top-level read window for the element `tag`. */
export function openTopLevelReadWindow<T>(tag: string, fn: () => T): T {
  if (probe === undefined) return fn();
  const enclosing = probe.get();
  const scope = enclosing ?? probe.sentinel;
  const previous = current;
  current = { scope, tag };
  if (enclosing === null) probe.set(probe.sentinel);
  try {
    return fn();
  } finally {
    if (enclosing === null) probe.set(null);
    current = previous;
  }
}

function noteRead(nodeName: string | undefined): void {
  if (current === undefined || probe === undefined || probe.get() !== current.scope) return;
  // The call site: the first stack frames (this module's, then the caller's). The same site in the
  // same view warns once; a different site, or the same site in another view, warns again.
  const site = `${current.tag}\n${(new Error().stack ?? nodeName ?? '').split('\n').slice(0, 6).join('\n')}`;
  if (warnedSites.has(site)) return;
  warnedSites.add(site);
  emitDiagnostic({
    code: TOP_LEVEL_SIGNAL_READ.code,
    message: topLevelReadMessage(current.tag, nodeName),
    ...(nodeName === undefined ? {} : { nodeName }),
    severity: 'warn',
  });
}

/** Returns the installer `signals.ts` calls on each accessor in development builds: a wrapper with
 * the accessor's own `get`/`set`/`peek`/`dispose` that checks the read first. `nameHandle` is the
 * accessor whose debug name to report (for `readonly(sig)`, the underlying `sig`); omitted, the
 * wrapper itself. */
export function createTopLevelReadGuard(
  nameOf: (handle: object) => string | undefined,
  observerProbe: ObserverProbe
): <A extends object>(accessor: A, nameHandle?: object) => A {
  probe = observerProbe;
  return <A extends object>(accessor: A, nameHandle?: object): A => {
    const inner = accessor as unknown as () => unknown;
    const wrapper = (): unknown => {
      if (inside) return inner();
      inside = true;
      try {
        noteRead(nameOf(nameHandle ?? wrapper));
        return inner();
      } finally {
        inside = false;
      }
    };
    Object.assign(wrapper, accessor);
    (wrapper as { get?: unknown }).get = wrapper;
    return wrapper as unknown as A;
  };
}

/** Test-only: forget which sites already warned. */
export function resetTopLevelReadState(): void {
  warnedSites.clear();
}
