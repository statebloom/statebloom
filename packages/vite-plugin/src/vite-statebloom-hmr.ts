// Dev-only Vite plugin enabling state-preserving, custom-element-aware HMR for `defineView`
// components. `import.meta.hot.accept` is per-module and must live in the consumer module (the one
// calling `defineView`), never inside `@statebloom/view` — so this plugin injects that wiring into
// every `src/**` module that calls `defineView`.
//
// This is a versioned, `tsc`-built package, part of this package's own typecheck/build, and is
// consumed by both `create-statebloom`'s scaffold (`vite.config.ts` imports
// `statebloom` from `@statebloom/vite-plugin`) and any existing Vite app that installs it
// directly (see the package README's "Installing in an existing Vite app" section).
//
// `apply: 'serve'` means the plugin runs only in the dev server. A production `vite build` never
// injects anything, so the built bundle contains no HMR/`import.meta.hot`/install-hook code — the
// state-preserving path is a dev convenience with zero production footprint (matching the runtime's
// own tree-shaking guarantee for the hook it installs). The proof is twofold: this file's `apply`
// field (asserted directly in `vite-statebloom-hmr.test.ts`) and a production-build grep for the marker
// string in `scripts/check-create-statebloom-smoke.mjs`'s scaffolded-project build step.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseSync, transformWithOxc, type EnvironmentModuleNode, type Plugin } from 'vite';
import {
  RESOLVED_SNAPSHOT_MODULE,
  serveDevSnapshot,
  SNAPSHOT_MODULE,
  SNAPSHOT_MODULE_SOURCE,
} from './dev-snapshot-endpoint.js';
import { definesView, exportedState } from './exported-state.js';
import { assertRuntimeCompatibility, isRuntimeLinked } from './runtime-compatibility.js';
import { stripTableWhitespace } from './table-whitespace.js';

// Two named runtime helpers the injected code references — imported under reserved `__statebloom*` aliases
// so they never collide with anything the authored module already imports from `@statebloom/view`.
const INSTALL_MARKER = '__statebloomInstallHmr';
// It is one line without a newline, so every line of the module keeps its number in stack traces and
// breakpoints.
const HEADER =
  `import { installDefineViewHmr as ${INSTALL_MARKER}, ` +
  `acceptDefineViewHmr as __statebloomAcceptHmr } from '@statebloom/view/dev'; ` +
  // Runs before the module body's `defineView(...)` calls (ESM imports hoist above it), so the runtime
  // hook is installed in time for the first definition to register and its instances to track.
  `${INSTALL_MARKER}(); `;
const FOOTER =
  // Self-accepting handler: Vite re-evaluates this module on edit (re-running `defineView`, which
  // applies the in-place swap through the installed hook); `__statebloomAcceptHmr` then triggers the
  // documented full-reload fallback for an incompatible edit. The literal `import.meta.hot.accept()`
  // is load-bearing: Vite's import analysis only marks a module as an HMR boundary when it
  // statically sees a direct `import.meta.hot.accept(` call — passing `import.meta.hot` to a helper
  // alone leaves the module non-accepting and every edit degrades to a full page reload.
  `\nif (import.meta.hot) { import.meta.hot.accept(); __statebloomAcceptHmr(import.meta.hot); }\n`;

// A `defineView(` call, with or without explicit type arguments (`defineView<State>(…)`).
const DEFINE_VIEW_CALL = /\bdefineView\s*[<(]/;

const withForwardSlashes = (file: string): string => file.replaceAll('\\', '/');

/** A JS/TS module id (query stripped) that Vite would run through this transform: a source module
 * under a `src/` directory, never `node_modules` or a workspace package's built `dist/`. A `src`
 * directory above `projectDir`, as in `~/src/my-app`, does not count. */
function isTransformableModule(id: string, projectDir: string | undefined): boolean {
  const file = withForwardSlashes(id.split('?')[0] ?? id);
  const inProject =
    projectDir === undefined ? file : path.posix.relative(withForwardSlashes(projectDir), file);
  return (
    /\.[cm]?[jt]sx?$/.test(file) &&
    /(?:^|\/)src\//.test(inProject) &&
    !file.includes('/node_modules/')
  );
}

/** The directory of the nearest `package.json` at or above the Vite root, which may be the project's
 * `src/` or a directory in it. Without one, the root. */
function findProjectDir(root: string): string {
  for (let dir = root; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
    if (dir === path.dirname(dir)) return root;
  }
}

/** `injectDefineViewHmr` plus the names of the module-scope state that keeps the module from being its
 * own HMR boundary (empty when none does). */
function wrapModule(
  code: string,
  id: string,
  projectDir: string | undefined
): { code: string; state: string[] } | null {
  if (!isTransformableModule(id, projectDir)) return null;
  if (!DEFINE_VIEW_CALL.test(code)) return null;
  if (code.includes(INSTALL_MARKER)) return null; // already injected — do not double-wrap
  // A `defineView(` call at top level runs when the module is evaluated, so re-evaluating the module is
  // the hot swap and the module can be its own HMR boundary. A call inside a factory function (`export
  // function defineX() { return defineView(…) }`) does not: re-evaluating the module only redefines the
  // factory, never calls it, so a self-accepting boundary there would silently keep the old template.
  // Such modules get no footer; the update propagates to the importer that calls the factory, which must
  // accept it. The scaffold avoids factories for that reason.
  const { program } = parseSync('module.ts', code);
  const isTopLevel = definesView(program);
  const state = isTopLevel ? exportedState(program) : [];
  return { code: `${HEADER}${code}${isTopLevel && state.length === 0 ? FOOTER : ''}`, state };
}

/**
 * The pure transform (string → string) at the plugin's heart, factored out so it is unit-testable
 * without booting Vite. Returns the wrapped source for a module that calls `defineView`, or `null` to
 * leave the module untouched (not a JS/TS module under a `src/` directory, in `node_modules`, does not call `defineView`, or is
 * already wrapped — the marker guard keeps the transform idempotent). The accept footer is added only
 * when `defineView(` is called at module top level (see `definesView`) and the module exports
 * no module-scope state (see `exportedState`): its importers would keep the old instances. Stateless per call — safe to
 * invoke repeatedly across many distinct modules within the same plugin instance/build (see the
 * "multiple component modules" coverage in `vite-statebloom-hmr.test.ts`).
 *
 * Pass the absolute path of the project's directory as `projectDir`, so that a `src` directory above it
 * does not count, as in `~/src/my-app/dist/x.js`. Without it, a `src/` anywhere in `id` does.
 */
export function injectDefineViewHmr(code: string, id: string, projectDir?: string): string | null {
  return wrapModule(code, id, projectDir)?.code ?? null;
}

/** The options of `statebloom()`. */
export interface StatebloomOptions {
  /**
   * Removes the whitespace between the parts of an HTML table, such as rows and cells, from the `html` templates
   * under `src/`, in the dev server and in a build. It never shows, and without it each row has fewer nodes.
   * Leave it off when your CSS gives a part of a table another `display`. Default: `false`.
   */
  readonly stripTableWhitespace?: boolean;
}

/** Runs in the dev server too, so that development and production have the same nodes. */
function tableWhitespacePlugin(): Plugin {
  let projectDir: string | undefined;
  return {
    name: 'statebloom:table-whitespace',
    // The source as its author wrote it, which the source map then leads back to.
    enforce: 'pre',
    configResolved(config) {
      projectDir = findProjectDir(config.root);
    },
    transform: {
      filter: { code: '@statebloom/view' },
      handler: (code, id) =>
        isTransformableModule(id, projectDir)
          ? stripTableWhitespace(code, id.split('?')[0] ?? id)
          : null,
    },
  };
}

/**
 * Enable state-preserving `defineView` HMR in the dev server. Wired into `vite.config.ts`'s
 * `plugins: [...]` — by default in the `create-statebloom` scaffold, or directly in an existing Vite
 * app (see the package README). Supported edits (template, event handlers, controllers,
 * state-derivation) update in place with component-local state preserved; a change to a component's
 * declared `props`/`properties` keys falls back to a full page reload, and so does any edit that
 * re-evaluates a component module which also exports module-scope state. See `@statebloom/view`'s
 * `define-view-hmr.ts` and the package README for the exact contract.
 *
 * On dev-server startup, `configResolved` resolves the consuming project's actually-installed
 * `@statebloom/view` and throws an actionable diagnostic if it is missing or version-incompatible
 * before any module transform runs, so detection does not wait for the first hot edit.
 *
 * Hot reload runs in the dev server only. `stripTableWhitespace` adds a second plugin, which also runs in a build.
 */
export function statebloom(options: StatebloomOptions = {}): Plugin[] {
  return options.stripTableWhitespace === true
    ? [hmrPlugin(), tableWhitespacePlugin()]
    : [hmrPlugin()];
}

function hmrPlugin(): Plugin {
  /** Component modules that export module-scope state, by module id, with the exported names. */
  const stateful = new Map<string, readonly string[]>();
  let projectDir: string | undefined;

  /** The stateful module an update to `module` would re-evaluate: itself, or one of the importers the
   * update passes through on its way to the modules that accept it. */
  const findStateful = (
    module: EnvironmentModuleNode,
    seen = new Set<EnvironmentModuleNode>()
  ): EnvironmentModuleNode | undefined => {
    if (seen.has(module)) return undefined;
    seen.add(module);
    if (module.id !== null && stateful.has(module.id)) return module;
    if (module.isSelfAccepting) return undefined;
    for (const importer of module.importers) {
      if (importer.acceptedHmrDeps.has(module)) continue;
      const found = findStateful(importer, seen);
      if (found !== undefined) return found;
    }
    return undefined;
  };

  return {
    name: 'statebloom:define-view-hmr',
    apply: 'serve',
    enforce: 'post',
    // Vite looks for dependencies in the source as it is written, where this import does not show. It
    // would find it at the first request, bundle again and reload the page, and a chunk the page was
    // still loading would be gone. A linked `@statebloom/view` is served from its own files: a bundle of this
    // entry would be a second runtime beside them, and the snapshot and the hot swap would act on that one.
    config: ({ resolve, root = '.' }) =>
      resolve?.preserveSymlinks !== true && isRuntimeLinked(path.resolve(root))
        ? undefined
        : { optimizeDeps: { include: ['@statebloom/view/dev'] } },
    configResolved(config) {
      assertRuntimeCompatibility(config.root);
      projectDir = findProjectDir(config.root);
    },
    // Returned, so that it runs after Vite's own middlewares.
    configureServer: (server) => () => serveDevSnapshot(server),
    resolveId: (id) => (id === SNAPSHOT_MODULE ? RESOLVED_SNAPSHOT_MODULE : undefined),
    load: (id) => (id === RESOLVED_SNAPSHOT_MODULE ? SNAPSHOT_MODULE_SOURCE : undefined),
    transform(code, id) {
      const wrapped = wrapModule(code, id, projectDir);
      if (wrapped !== null && wrapped.state.length > 0) stateful.set(id, wrapped.state);
      else stateful.delete(id);
      if (wrapped === null) return null;
      // `null` keeps the source map so far, which holds because no line moved; only the columns of the
      // first line do.
      const snapshot = this.environment.name === 'client' ? `import '${SNAPSHOT_MODULE}'; ` : '';
      return { code: `${snapshot}${wrapped.code}`, map: null };
    },
    // Leaving the accept footer out is not enough: when every importer accepts its own updates, Vite
    // would re-evaluate them and never reload, and whatever they handed on keeps the old instances.
    async hotUpdate({ file, modules, read, type }) {
      if (this.environment.name !== 'client' || modules.length === 0) return;
      // `stateful` describes the source last served. Judge the edit too, or the one that adds state
      // would still be accepted by the module it replaces. A deleted file has no edit to judge; the
      // modules served from it are still checked below.
      if (type !== 'delete' && isTransformableModule(file, projectDir)) {
        // Types are removed first, as `transform` sees it. A syntax error is Vite's to report.
        const next = await transformWithOxc(await read(), file).catch(() => null);
        const state = next === null ? [] : (wrapModule(next.code, file, projectDir)?.state ?? []);
        if (state.length > 0)
          for (const { id } of modules) if (id !== null) stateful.set(id, state);
      }
      for (const changed of modules) {
        const found = findStateful(changed);
        if (found === undefined) continue;
        const names = stateful.get(found.id!)!.join(', ');
        this.environment.logger.info(
          `page reload: ${found.url} defines a component and exports module-scope state (${names}). ` +
            'Keep shared state in its own module to update the component in place.',
          { timestamp: true }
        );
        this.environment.hot.send({ type: 'full-reload' });
        return [];
      }
    },
  };
}
