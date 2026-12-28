// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// AC1: the callback-prop interception diagnostic is absent from a production bundle, shown rather
// than assumed. The method matches `define-unregistered-element-check.prod-bundle.node.test.ts`: bundle
// a tiny entry with a real bundler, once as production and once as development, and compare. The
// difference is the gate being folded: that test's entry carries the app-side
// `import.meta.env.DEV` guard, while this diagnostic is switched on from inside `defineView` by a
// bare `process.env.NODE_ENV` branch, so the define below is the same replacement every bundler
// (Vite's app build, its dev server, webpack's `optimization.nodeEnv`) performs.
//
// The entry imports nothing but `defineView`. If the branch folds, `"sideEffects": false` lets the
// bundler drop `define-view-callback-collision-check.ts` entirely, taking the warning text and the
// installer identifier with it. The development build is the positive control: the same two tokens
// must be present there, or their absence in production would prove nothing.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

// Kept in step with `callbackCollisionMessage`.
const WARN_FRAGMENT = 'so the callback will never fire';
const INSTALLER_IDENT = 'installCallbackCollisionCheck';

type EsbuildBuild = (options: Record<string, unknown>) => Promise<{
  outputFiles?: ReadonlyArray<{ text: string }>;
}>;

// esbuild through Vite (a guaranteed-present dependency under Vitest), as the sibling test does. No
// direct dependency is added to this package, so the specifier is only known once resolved at runtime.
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

// Maps a source module's `./foo.js` ESM specifier to the on-disk `foo.ts`, mirroring the root
// Vitest `extensionAlias`.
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

async function bundleDefineView(nodeEnv: 'development' | 'production'): Promise<string> {
  const build = await loadEsbuild();
  const result = await build({
    stdin: {
      contents: `export { defineView } from './define-view.js';`,
      resolveDir: here,
      sourcefile: 'entry.ts',
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    treeShaking: true,
    // `minifySyntax` is what performs esbuild's dead-branch elimination; identifiers stay readable
    // so an absent one proves removal rather than renaming.
    minifySyntax: true,
    minifyIdentifiers: false,
    minifyWhitespace: false,
    write: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
    plugins: [tsResolvePlugin],
  });
  const output = result.outputFiles?.[0]?.text;
  if (output === undefined) throw new Error('esbuild produced no output');
  return output;
}

describe('production bundle drops the callback-prop interception diagnostic', () => {
  it('NODE_ENV=production: the warning text and the installer are absent', async () => {
    const output = await bundleDefineView('production');
    expect(output).toContain('function defineView');
    expect(output).not.toContain(WARN_FRAGMENT);
    expect(output).not.toContain(INSTALLER_IDENT);
    // The diagnostic code and the test-only capture() of the channel are absent too.
    expect(output).not.toContain('SB301');
    expect(output).not.toContain('function capture(');
    // Nor is the check of `formAssociated`, which `defineView` calls the same way.
    expect(output).not.toContain('assertFormAssociation');
    expect(output).not.toContain('SB312');
    // Nor the check of children a host changes.
    expect(output).not.toContain('installCapturedChildrenCheck');
    expect(output).not.toContain('SB313');
    // Nor the count of renders between two frames.
    expect(output).not.toContain('noteViewRender');
    expect(output).not.toContain('SB214');
  });

  it('NODE_ENV=development (positive control): the same tokens are present', async () => {
    const output = await bundleDefineView('development');
    expect(output).toContain(WARN_FRAGMENT);
    expect(output).toContain(INSTALLER_IDENT);
    expect(output).toContain('SB301');
    expect(output).toContain('assertFormAssociation');
    expect(output).toContain('SB312');
    expect(output).toContain('installCapturedChildrenCheck');
    expect(output).toContain('SB313');
    expect(output).toContain('noteViewRender');
    expect(output).toContain('SB214');
  });
});
