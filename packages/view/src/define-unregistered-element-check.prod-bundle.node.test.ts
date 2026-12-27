// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// AC3: a production-bundle tree-shake assertion. The test bundles a tiny entry that installs the
// check only behind `import.meta.env.DEV`, runs a real bundler with DEV forced false (the
// production build), and asserts that the warn message string and the installer identifier are
// absent from the output, proving the whole module tree-shakes out. A positive-control build with
// DEV true asserts the same tokens are present, so the negative assertion cannot pass vacuously.
//
// Bundler: esbuild. It is the lightest real bundler available (fast, in-process) and is already in
// the workspace as a transitive dependency of Vite/Vitest; it is resolved through Vite's module path
// rather than added as a dependency of this package. A tiny onResolve plugin maps the source's
// `./foo.js` ESM specifiers to the on-disk `.ts` files (mirroring the root Vitest
// `extensionAlias`). esbuild honours `packages/view/package.json`'s `"sideEffects": false`, so an
// import left unused by dead-code elimination drops the whole module, as in a production build.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

// The distinctive fragment of the warn message and the public installer identifier. If
// tree-shaking works, neither survives a DEV-false production bundle.
const WARN_FRAGMENT = 'did you forget to call its defineX()';
const INSTALLER_IDENT = 'installUnregisteredElementCheck';

// Resolve esbuild's build API through Vite (a guaranteed-present dep under Vitest) without adding a
// direct dependency to this package.
type EsbuildBuild = (options: Record<string, unknown>) => Promise<{
  outputFiles?: ReadonlyArray<{ text: string }>;
}>;

async function loadEsbuild(): Promise<EsbuildBuild> {
  const req = createRequire(import.meta.url);
  const vitePath = req.resolve('vite');
  const esbuildPath = createRequire(vitePath).resolve('esbuild');
  const mod: Record<string, unknown> = await import(pathToFileURL(esbuildPath).href);
  const candidate = (typeof mod.build === 'function' ? mod : mod.default) as {
    build?: unknown;
  };
  if (typeof candidate.build !== 'function') {
    throw new Error('could not load esbuild.build from the workspace');
  }
  return candidate.build as EsbuildBuild;
}

// Map a source module's `./foo.js` ESM import to the on-disk `foo.ts` (root Vitest does the same via
// `extensionAlias`). Entry points and already-`.ts` paths pass through untouched.
const tsResolvePlugin = {
  name: 'js-to-ts-resolve',
  setup(build: {
    onResolve(
      filter: { filter: RegExp },
      cb: (args: { importer: string; kind: string; path: string }) => { path: string } | undefined
    ): void;
  }): void {
    build.onResolve({ filter: /^\.{1,2}\/.*\.js$/ }, (args) => {
      if (args.kind === 'entry-point' || args.importer === '') return undefined;
      const absolute = resolve(dirname(args.importer), args.path);
      const tsPath = absolute.replace(/\.js$/, '.ts');
      return existsSync(tsPath) ? { path: tsPath } : { path: absolute };
    });
  },
};

async function bundleWithDev(dev: boolean): Promise<string> {
  const build = await loadEsbuild();
  // Imported from the root entry and installed only behind `import.meta.env.DEV`, as the scaffold does.
  // esbuild statically replaces `import.meta.env.DEV`.
  const entry = [
    `import { installUnregisteredElementCheck } from './index.js';`,
    `if (import.meta.env.DEV) { installUnregisteredElementCheck(); }`,
  ].join('\n');

  const result = await build({
    stdin: { contents: entry, resolveDir: here, sourcefile: 'entry.ts', loader: 'ts' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    treeShaking: true,
    // A real production build minifies: `minifySyntax` performs the dead-code elimination that
    // collapses `if (false) { ... }` (esbuild does this only under syntax-minify, not plain
    // bundling). `minifyIdentifiers` stays off so retained symbols stay readable; an absent
    // identifier then proves tree-shaking rather than renaming.
    minifySyntax: true,
    minifyIdentifiers: false,
    minifyWhitespace: false,
    write: false,
    logLevel: 'silent',
    define: {
      'import.meta.env.DEV': dev ? 'true' : 'false',
      'import.meta.env.PROD': dev ? 'false' : 'true',
    },
    plugins: [tsResolvePlugin],
  });

  const output = result.outputFiles?.[0]?.text;
  if (output === undefined) throw new Error('esbuild produced no output');
  return output;
}

describe('production bundle tree-shakes the unregistered-element check (AC3)', () => {
  it('DEV=false: the warn message and installer identifier are absent from the bundle', async () => {
    const output = await bundleWithDev(false);
    expect(output).not.toContain(WARN_FRAGMENT);
    expect(output).not.toContain(INSTALLER_IDENT);
  });

  it('DEV=true (positive control): the same tokens ARE present, so the check is not vacuous', async () => {
    const output = await bundleWithDev(true);
    expect(output).toContain(WARN_FRAGMENT);
    expect(output).toContain(INSTALLER_IDENT);
  });
});
