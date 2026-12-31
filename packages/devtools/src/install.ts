// The one-call enable API. A consumer turns the whole devtools surface on with a single documented
// call — an application from its `import.meta.env.DEV` block in `main.ts`, a scaffolded adopter from
// their own dev gate. In a production build (`NODE_ENV === 'production'`) the call warns once and
// installs nothing unless `allowInProduction` is set; so does a page where `NODE_ENV` cannot be read. Importing this module registers nothing: each
// owned element is registered by the call itself, under `@statebloom/view`'s `tag()` resolver
// evaluated at that moment, so a prefix configured after the import still names a registered tag.
// The call creates fresh host element instances, wires the consumer's store/intent-log seams
// directly onto them, and appends them.
//
// Each host's `storeSource`/`source`/`label` property is set before the host is
// appended to `target`, so `connectedCallback` reads an already-populated per-instance value rather
// than a module-level singleton getter. Two `installStatebloomDevtools()` calls therefore each own a
// completely separate element instance with its own property value — there is no shared mutable state
// for one installation to overwrite, and no global for one installation's teardown to null out
// from under a still-active other installation. Multiple installations (including onto different
// `target`s, or repeatedly onto the same one) can coexist and be torn down independently, in any order.
//
// Production cost is zero when the consumer imports this behind their dev gate (a dynamic
// `import('@statebloom/devtools')` inside `if (import.meta.env.DEV)`): a production build tree-shakes
// the entire package out. There is no mutable global registration that survives into prod. The
// runtime check in `installStatebloomDevtools` is a second line for a build that imports it anyway;
// it does not remove the code from the bundle.
import { defineElement, tag } from '@statebloom/view';
import { installRuntimeProfiler } from '@statebloom/view/dev';
import { isDevelopmentEnvironment } from './environment.js';
import { addSnapshotSources } from './snapshot-source.js';
import type { StoreSource } from './store-source.js';
import type { IntentLogSource } from './intent-log-source.js';
import { InspectorElement } from './inspector.js';
import { RenderHudElement } from './render-hud.js';
import { TimeTravelPanelElement } from './time-travel-panel.js';
import { SignalGraphPanelElement } from './signal-graph-panel.js';

export interface InstallStatebloomDevtoolsOptions {
  /**
   * Install in a production build (`process.env.NODE_ENV === 'production'`) too, and on a page where
   * `NODE_ENV` cannot be read. Without it, the call logs one warning there and installs nothing.
   * Defaults to `false`.
   */
  allowInProduction?: boolean;
  /**
   * Distinguishes this installation's panels when more than one is mounted on the page at once,
   * surfaced in each panel's accessible name (`aria-label`) and, where the panel has one, its
   * visible heading. The ⌥⇧I/⌥⇧P/⌥⇧T/⌥⇧G hotkeys are `window`-level, so one keypress toggles that tool
   * in every installation; `label` lets a user tell two simultaneously-open panels apart without
   * assigning per-installation keybindings. Omit for a single-root page — multiple concurrent installations
   * without a label remain functionally correct, just visually/accessibly indistinguishable.
   */
  label?: string;
  /** Reactive access to the active `StoreHandle` for the inspector (⌥⇧I). Omit to enable only the
   *  store-less tools (the render HUD). */
  store?: StoreSource;
  /** Where the host elements are appended. Defaults to `document.body`. */
  target?: HTMLElement;
  /** The intent-log source for the time-travel scrubber. A full-fidelity `createLocalStore` source
   *  gives projection-at-step; a synced source gives step-nav (see intent-log-source.ts). */
  timeTravel?: IntentLogSource;
  /** Per-tool enablement. Inspector, render HUD and signal graph default on; the time-travel panel
   *  defaults on iff a `timeTravel` source was supplied. Each is independently toggleable. */
  tools?: {
    inspector?: boolean;
    renderHud?: boolean;
    signalGraph?: boolean;
    timeTravel?: boolean;
  };
}

/**
 * Enable the StateBloom devtools overlays and return a teardown that removes exactly this installation's
 * hosts. Dev-only. In a production build (`process.env.NODE_ENV === 'production'`), and on a page
 * with no bundler and no `process`, which cannot say what it is, it logs one `console.warn`,
 * installs nothing and returns a teardown that does nothing, unless `allowInProduction` is `true`.
 * The check does not remove the package from a bundle: import it behind your own dev
 * gate (`import.meta.env.DEV`) to keep it out of production builds. Safe to call more than once
 * (including with different `target`s) — each call owns its own store/intent-log wiring and host
 * elements, independently of any other installation. Also turns on the runtime render/inspection
 * profilers (`installRuntimeProfiler()`), which only instrument views constructed after this call, and
 * puts the intent logs of its stores into `devSnapshot()` of `@statebloom/view/dev`.
 */
export function installStatebloomDevtools(
  options: InstallStatebloomDevtoolsOptions = {}
): () => void {
  if (!options.allowInProduction && !isDevelopmentEnvironment()) {
    console.warn(
      'installStatebloomDevtools() did nothing: this is a production build, or a page where `process.env.NODE_ENV` cannot be read. Pass `allowInProduction: true` to install the devtools anyway.'
    );
    return () => {};
  }
  const target = options.target ?? document.body;
  const tools = options.tools ?? {};
  const enableInspector = tools.inspector ?? true;
  const enableRenderHud = tools.renderHud ?? true;
  const enableTimeTravel = tools.timeTravel ?? options.timeTravel !== undefined;
  const enableSignalGraph = tools.signalGraph ?? true;

  // The HUD and the inspector's Components tab are fed by runtime hooks that `defineView` reads only at
  // element construction, so the one-call setup must install them itself. Idempotent; views
  // constructed before this call stay uninstrumented — see README "Ordering".
  if (enableInspector || enableRenderHud) installRuntimeProfiler();

  const hosts: HTMLElement[] = [];

  /** Register `ctor` under `tagName` (idempotent through `defineElement`), create it, `configure` it
   *  (assign per-instance properties) before appending, so `connectedCallback` sees them already set,
   *  then append to `target` and track for teardown. Registering here, under the same `tag()` value
   *  that is then created, keeps the mounted tag registered whatever prefix the host configured
   *  between importing this package and calling the install. */
  const mount = <T extends HTMLElement>(
    tagName: `${string}-${string}`,
    ctor: CustomElementConstructor,
    testid: string,
    configure?: (host: T) => void
  ): T => {
    defineElement(tagName, ctor);
    const host = document.createElement(tagName) as T;
    host.setAttribute('data-testid', testid);
    configure?.(host);
    target.append(host);
    hosts.push(host);
    return host;
  };

  if (enableInspector) {
    mount<InspectorElement>(tag('inspector'), InspectorElement, 'dev.inspectorHost', (host) => {
      if (options.store) host.storeSource = options.store;
      if (options.label !== undefined) host.label = options.label;
    });
  }
  if (enableRenderHud) {
    mount<RenderHudElement>(tag('render-hud'), RenderHudElement, 'dev.renderHudHost', (host) => {
      if (options.label !== undefined) host.label = options.label;
    });
  }
  if (enableTimeTravel) {
    mount<TimeTravelPanelElement>(
      tag('time-travel-panel'),
      TimeTravelPanelElement,
      'dev.timeTravelHost',
      (host) => {
        if (options.timeTravel) host.source = options.timeTravel;
        if (options.label !== undefined) host.label = options.label;
      }
    );
  }
  if (enableSignalGraph) {
    mount<SignalGraphPanelElement>(
      tag('signal-graph-panel'),
      SignalGraphPanelElement,
      'dev.signalGraphHost',
      (host) => {
        if (options.label !== undefined) host.label = options.label;
      }
    );
  }

  const removeSources = addSnapshotSources(options);
  return () => {
    removeSources();
    for (const host of hosts) host.remove();
    hosts.length = 0;
  };
}
