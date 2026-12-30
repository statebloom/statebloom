// Dev-only "unknown StateBloom element in the DOM" check.
//
// StateBloom registration is explicit and caller-driven (`defineView`/`defineElement`, ADR-0006),
// never a module side effect, so a bundler cannot tree-shake a registration away. The cost is a
// silent runtime failure: if an author forgets a component's `defineX()` (or forgets to pass a
// `tag`), `<sb-todo-view>` in the DOM is just an unknown element, an empty box with no error and no
// warning. Developers used to React/Vue (where `import` + use is enough) hit this early. This
// module detects such elements and emits one actionable `console.warn` per distinct unregistered
// tag.
//
// The installer seam (the same pattern as render-profiler.ts, define-view-instrumentation.ts and
// define-view-hmr.ts). `define-element.ts` and `define-view.ts` import nothing from this module.
// The application calls `installUnregisteredElementCheck()` once at bootstrap, behind its own
// `import.meta.env.DEV` guard (this package is embeddable by any host and does not read
// `import.meta.env` itself; see the note in `define-element.ts`). A production build never calls
// the installer, so rollup/esbuild tree-shake this whole file (the scan, the observer, the warn
// string) out of the graph. A prod-bundle test (`*.test.ts`) pins that.
//
// The registration-ordering race, and why the warning is deferred. Explicit registration runs
// synchronously at bootstrap, and an element can be in the static HTML before its `defineX()` runs.
// A synchronous scan would therefore warn about a tag that is registered microseconds later, a
// false positive. So the warn decision is always deferred and re-checked; nothing warns on first
// sight. For every candidate tag this (a) subscribes to `customElements.whenDefined(tag)` (which
// resolves if the tag is ever defined, at boot or later) to cancel the pending warn, and (b)
// schedules a deferred re-check (default: `requestAnimationFrame`, i.e. after boot + a paint,
// falling back to `setTimeout(0)` then `queueMicrotask` in non-DOM/headless hosts). The warn fires
// only if `customElements.get(tag)` is still undefined when the deferred check runs. Synchronous
// boot registration and a same-frame/async-defined element both cancel cleanly; only a tag that is
// never registered warns.
//
// Multi-root dedup. The "already warned" and "already observing" state is module-level, not
// per application root, matching `setTagPrefix`, which is itself process-/module-wide. Two
// application roots on one page both call the installer; the second install over an
// already-observed root is an idempotent no-op (one `MutationObserver` on `document` covers the
// whole page, both roots included), and the module-level `warnedTags` Set guarantees exactly one
// warn per distinct unregistered tag globally.
import { getTagPrefix } from './define-element.js';
import { UNREGISTERED_CUSTOM_ELEMENT } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

/** The module-level dedup ledger: a tag warned about once is never warned about again. */
const warnedTags = new Set<string>();
/** Tags with a deferred re-check already scheduled, so N instances of one tag schedule one check.
 * */
const pendingTags = new Set<string>();
/** Roots (documents / subtrees) already being observed, so a repeat install is an idempotent no-op. */
const observedRoots = new Set<Node>();

/** The exact, actionable message emitted once per distinct unregistered StateBloom tag. Exported so
 * tests assert on the real string and the prod-bundle test can grep the bundle for its absence. */
export function unregisteredElementMessage(tagName: string): string {
  return (
    `<${tagName}> is in the DOM but no custom element is registered for it — ` +
    `did you forget to call its defineX()/pass a tag? Fix: call defineView({ tag: "${tagName}", ... }) or ` +
    `defineElement("${tagName}", Class), and import the module that does. See: ${UNREGISTERED_CUSTOM_ELEMENT.url}.`
  );
}

/** Injectable deferral (tests drive it synchronously); default runs after boot + a paint. */
type Defer = (callback: () => void) => void;

function defaultDefer(): Defer {
  if (typeof requestAnimationFrame === 'function') {
    return (callback) => {
      requestAnimationFrame(() => callback());
    };
  }
  if (typeof setTimeout === 'function') {
    return (callback) => {
      setTimeout(callback, 0);
    };
  }
  return (callback) => {
    queueMicrotask(callback);
  };
}

/** Options for {@link installUnregisteredElementCheck}. All optional; an application's call passes none.
 * Tests inject `warn`, `defer`, `root`, and `prefix` for determinism. */
export interface UnregisteredElementCheckOptions {
  /** Where to defer the warn re-check to. Default: `requestAnimationFrame`, then `setTimeout(0)`,
   * then `queueMicrotask`. Tests pass a collector they flush manually to make the race
   * deterministic. */
  readonly defer?: Defer;
  /** The tag prefix to match. Default: {@link getTagPrefix}() read at call time, so a consumer that
   * called `setTagPrefix` is honored, never a hardcoded literal. */
  readonly prefix?: string;
  /** The DOM subtree to scan + observe. Default: `document`. */
  readonly root?: Document | Element;
  /** Sink for the warning. Default: the diagnostics channel's console output. Injectable so tests assert without spying globals. */
  readonly warn?: (message: string) => void;
}

/** `Node.ELEMENT_NODE` (1). Named to avoid depending on the `Node` global existing in every host. */
const ELEMENT_NODE = 1;

/** Narrow a `Node` to an `Element` by node type: duck-typed rather than `instanceof` (the repo's
 * `@nkzw/no-instanceof` rule; also robust across realms/iframes where `instanceof Element` breaks). */
function asElementNode(node: Node): Element | null {
  return node.nodeType === ELEMENT_NODE ? (node as Element) : null;
}

/** Does `tagName` look like a StateBloom tag under `prefixDash` (e.g. `sb-`) that is not
 * registered? */
function isUnregisteredStatebloomTag(tagName: string, prefixDash: string): boolean {
  return (
    tagName.startsWith(prefixDash) &&
    tagName.length > prefixDash.length &&
    customElements.get(tagName) === undefined
  );
}

/**
 * Install the dev-only unregistered-element check. Scans `root` for elements whose tag matches the
 * configured StateBloom prefix but has no custom-element definition, and observes the subtree for
 * such elements added later, emitting exactly one actionable `console.warn` per distinct
 * unregistered tag, deferred and re-checked so a boot-time registration race never produces a false
 * warning (see the module header). Idempotent per root and safe in non-DOM/SSR hosts (no
 * `document`/`customElements` means a no-op).
 *
 * Dev-only: call once at bootstrap behind `import.meta.env.DEV` (see the create-statebloom
 * scaffold's `src/app.ts`). Not calling it (the production path) leaves this
 * whole module tree-shakeable. Returns an uninstall function that disconnects the observer.
 */
export function installUnregisteredElementCheck(
  options?: UnregisteredElementCheckOptions
): () => void {
  // SSR / non-DOM guard: never throw where there is no DOM to scan.
  if (
    typeof document === 'undefined' ||
    typeof customElements === 'undefined' ||
    typeof MutationObserver === 'undefined'
  ) {
    return () => {};
  }

  const root: Document | Element = options?.root ?? document;
  // Idempotent per root: a second install over an already-observed root (e.g. a second application root
  // on the same page) does nothing, because one observer already covers it.
  if (observedRoots.has(root)) {
    return () => {};
  }

  const prefix = options?.prefix ?? getTagPrefix();
  const prefixDash = `${prefix}-`;
  const warn = options?.warn;
  const defer = options?.defer ?? defaultDefer();

  const scheduleCheck = (tagName: string): void => {
    if (warnedTags.has(tagName) || pendingTags.has(tagName)) return;
    if (!isUnregisteredStatebloomTag(tagName, prefixDash)) return;
    pendingTags.add(tagName);
    // Cancel the pending warn if the tag is ever registered (during the boot race or later).
    let becameDefined = false;
    void customElements.whenDefined(tagName).then(() => {
      becameDefined = true;
    });
    defer(() => {
      pendingTags.delete(tagName);
      if (becameDefined || warnedTags.has(tagName)) return;
      if (customElements.get(tagName) !== undefined) return; // registered during the deferral window
      warnedTags.add(tagName);
      emitDiagnostic(
        {
          code: UNREGISTERED_CUSTOM_ELEMENT.code,
          message: unregisteredElementMessage(tagName),
          nodeName: tagName,
          severity: 'warn',
        },
        warn
      );
    });
  };

  const scanElement = (element: Element): void => {
    scheduleCheck(element.localName);
    // A custom element's tag can appear nested anywhere; scan the whole subtree of the added node.
    for (const descendant of element.querySelectorAll('*')) {
      scheduleCheck(descendant.localName);
    }
  };

  // Initial scan of everything already in the DOM.
  const rootElement = asElementNode(root);
  if (rootElement !== null) scheduleCheck(rootElement.localName);
  for (const element of root.querySelectorAll('*')) {
    scheduleCheck(element.localName);
  }

  // Observe for elements added after boot.
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        const element = asElementNode(node);
        if (element !== null) scanElement(element);
      }
    }
  });
  observer.observe(root, { childList: true, subtree: true });
  observedRoots.add(root);

  return () => {
    observer.disconnect();
    observedRoots.delete(root);
  };
}

/**
 * Reset all module-level dev state (warned-tags ledger, pending re-checks, observed-roots registry).
 * For tests and teardown only, like `resetRenderStats`/`resetInspectables`. Not part of an application's
 * bootstrap path. Does not disconnect live observers (callers hold their uninstall functions).
 */
export function resetUnregisteredElementCheckState(): void {
  warnedTags.clear();
  pendingTags.clear();
  observedRoots.clear();
}
