// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// The `defineView` dev-only seams, the HMR machinery and the instrumentation target with the
// inspection helpers behind it, are absent from an application's production bundle, shown with both
// bundlers this repository ships through (esbuild, and Vite's production build), and present in a
// development bundle of the same entry, so the absence cannot pass vacuously.
//
// The entry is application-shaped: it imports `defineView` from `@statebloom/view` the way an app does
// (aliased here to its source module), defines one element and never touches HMR. Both bundles are minified, as an app's production
// build is, so the markers are text a minifier keeps: the property names of the registration
// `defineView` hands the HMR hook (`applyOptions`, `stableClass`, `propertyKeys`) and of the
// per-instance controls a swap drives (`snapshotState`, `restoreState`, `rederive`), and the
// `hot-reload teardown` phase a failed swap reports. Only the HMR code builds those objects and
// that text, and neither bundler renames a property name or a string literal, so a marker is gone
// only when the code that needs it is gone. Minifying also strips the comments, which name the
// same things. The reserved-input error text proves `defineView` itself is in every bundle.
//
// The instrumentation seam is checked by name: those bundles are minified with identifiers kept,
// so a module-level function keeps its declared name and the markers are the seam's functions
// (`createInstrumentationTarget` and the inspection helpers) and the members of the target it
// builds (`describeInputs`, `peekState`, ...).
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as viteBuild } from 'vite';
import { describe, expect, it } from 'vitest';
import { scaledTimeout } from './timeout-scale.test.support.js';

const here = dirname(fileURLToPath(import.meta.url));

/** The source module of the entry an application imports. */
const ROOT_ENTRY = resolve(here, 'index.ts');

type NodeEnv = 'development' | 'production';

const HMR_MARKERS = [
  'applyOptions',
  'stableClass',
  'propertyKeys',
  'snapshotState',
  'restoreState',
  'rederive',
  'hot-reload teardown',
] as const;

const INSTRUMENTATION_MARKERS = [
  'createInstrumentationTarget',
  'snapshotStateSignals',
  'stateSignalKeys',
  'restoreStateSignals',
  'describeInputs',
  'describeState',
  'peekInput',
  'peekState',
] as const;

const DEFINE_VIEW_TEXT = 'collides with a reserved element member';

/** The `markers` present in `code` as whole names (so `snapshotStateSignals` is not
 * `snapshotState`). */
function markersIn(code: string, markers: readonly string[]): string[] {
  return markers.filter((marker) => new RegExp(`(?<![\\w$])${marker}(?![\\w$])`).test(code));
}

/** Whether a minified bundle renames identifiers (`mangle`) or keeps their declared names. */
type Identifiers = 'keep' | 'mangle';

/** One application module: an element defined with `defineView`, and nothing that touches HMR. */
const APP_SOURCE = [
  `import { defineView, html, signal } from '@statebloom/view';`,
  `defineView({`,
  `  tag: 'app-counter',`,
  `  state: () => ({ count: signal(0) }),`,
  '  template: ({ count }) =>',
  '    html`<button @click=${() => count.set(count() + 1)}>${count()}</button>`,',
  `});`,
].join('\n');

type EsbuildBuild = (options: Record<string, unknown>) => Promise<{
  outputFiles?: ReadonlyArray<{ text: string }>;
}>;

// esbuild through Vite (a guaranteed-present dependency under Vitest), as the sibling tests do.
// This package has no direct esbuild dependency, so its path is only known once resolved at
// runtime.
async function loadEsbuild(): Promise<EsbuildBuild> {
  const req = createRequire(import.meta.url);
  const esbuildPath = createRequire(req.resolve('vite')).resolve('esbuild');
  const mod: Record<string, unknown> = await import(pathToFileURL(esbuildPath).href);
  const candidate = (typeof mod.build === 'function' ? mod : mod.default) as { build?: unknown };
  if (typeof candidate.build !== 'function') {
    throw new Error('could not load esbuild.build from the workspace');
  }
  return candidate.build as EsbuildBuild;
}

// Resolves the package entry to its source module, and a source module's `./foo.js` ESM
// specifier to the on-disk `foo.ts` (the root Vitest `extensionAlias`). Vite does both itself
// through `resolve.alias` and its own TypeScript resolution.
const sourceResolvePlugin = {
  name: 'statebloom-view-source',
  setup(build: {
    onResolve(
      filter: { filter: RegExp },
      cb: (args: { importer: string; kind: string; path: string }) => { path: string } | undefined
    ): void;
  }): void {
    build.onResolve({ filter: /^@statebloom\/view$/ }, () => ({ path: ROOT_ENTRY }));
    build.onResolve({ filter: /^\.{1,2}\/.*\.js$/ }, (args) => {
      if (args.kind === 'entry-point' || args.importer === '') return undefined;
      const absolute = resolve(dirname(args.importer), args.path);
      const tsPath = absolute.replace(/\.js$/, '.ts');
      return existsSync(tsPath) ? { path: tsPath } : { path: absolute };
    });
  },
};

async function bundleWithEsbuild(nodeEnv: NodeEnv, identifiers: Identifiers): Promise<string> {
  const build = await loadEsbuild();
  const result = await build({
    stdin: { contents: APP_SOURCE, resolveDir: here, sourcefile: 'app.ts', loader: 'ts' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    treeShaking: true,
    minifySyntax: true,
    minifyWhitespace: true,
    minifyIdentifiers: identifiers === 'mangle',
    write: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
    plugins: [sourceResolvePlugin],
  });
  const output = result.outputFiles?.[0]?.text;
  if (output === undefined) throw new Error('esbuild produced no output');
  return output;
}

// `vite build --mode <nodeEnv>` with `NODE_ENV` set to match, as `environment.prod-bundle.node.test.ts`
// builds; Vite replaces `process.env.NODE_ENV` from it. Keeping identifiers turns off only the
// minifier's renaming; dead-code removal and whitespace removal still run.
async function bundleWithVite(nodeEnv: NodeEnv, identifiers: Identifiers): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'sb-hmr-prod-'));
  const input = join(root, 'app.ts');
  writeFileSync(input, APP_SOURCE);
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = nodeEnv;
  try {
    const result = await viteBuild({
      configFile: false,
      envFile: false,
      mode: nodeEnv,
      logLevel: 'silent',
      root,
      resolve: {
        alias: [{ find: /^@statebloom\/view$/, replacement: ROOT_ENTRY }],
      },
      build: {
        write: false,
        target: 'esnext',
        minify: true,
        rollupOptions: {
          input,
          output:
            identifiers === 'keep'
              ? { minify: { mangle: false, compress: true, codegen: { removeWhitespace: true } } }
              : {},
        },
      },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
      'output' in r ? r.output : []
    );
    return outputs.map((o) => (o.type === 'chunk' ? o.code : '')).join('\n');
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    rmSync(root, { force: true, recursive: true });
  }
}

describe.each([
  ['esbuild', bundleWithEsbuild],
  ['Vite', bundleWithVite],
] as const)('defineView HMR machinery in an app bundle built with %s', (_bundler, bundle) => {
  it(
    'production: no HMR marker survives',
    async () => {
      const code = await bundle('production', 'mangle');
      expect(code).toContain(DEFINE_VIEW_TEXT);
      expect(markersIn(code, HMR_MARKERS)).toEqual([]);
    },
    scaledTimeout(30_000)
  );

  it(
    'development (positive control): every HMR marker is present',
    async () => {
      const code = await bundle('development', 'mangle');
      expect(code).toContain(DEFINE_VIEW_TEXT);
      expect(markersIn(code, HMR_MARKERS)).toEqual([...HMR_MARKERS]);
    },
    scaledTimeout(30_000)
  );
});

describe.each([
  ['esbuild', bundleWithEsbuild],
  ['Vite', bundleWithVite],
] as const)(
  'defineView instrumentation seam in an app bundle built with %s',
  (_bundler, bundle) => {
    it(
      'production: neither the instrumentation target nor the inspection helpers survive',
      async () => {
        const code = await bundle('production', 'keep');
        expect(code).toContain(DEFINE_VIEW_TEXT);
        expect(markersIn(code, INSTRUMENTATION_MARKERS)).toEqual([]);
      },
      scaledTimeout(30_000)
    );

    it(
      'development (positive control): every instrumentation marker is present',
      async () => {
        const code = await bundle('development', 'keep');
        expect(code).toContain(DEFINE_VIEW_TEXT);
        expect(markersIn(code, INSTRUMENTATION_MARKERS)).toEqual([...INSTRUMENTATION_MARKERS]);
      },
      scaledTimeout(30_000)
    );
  }
);
