// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// The scheduled-render spans (`flush-trace.ts`) and the `@statebloom/observe` code behind them are
// absent from a production bundle of the render hosts, shown with esbuild (method of
// `top-level-signal-read-check.prod-bundle.node.test.ts`). A development bundle has them (positive control).
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

type EsbuildBuild = (options: Record<string, unknown>) => Promise<{
  outputFiles?: ReadonlyArray<{ text: string }>;
}>;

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

const OBSERVE_IDENTS = ['activeTrace', 'startSpan', 'FlushTracer', 'defaultNewId'];

async function bundleHosts(nodeEnv: 'development' | 'production'): Promise<string> {
  const build = await loadEsbuild();
  const result = await build({
    stdin: {
      contents: `export { MountHost } from './reactive-controller.js'; export { defineView } from './define-view.js';`,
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

describe('production bundle drops the scheduled-render spans', () => {
  it('NODE_ENV=production: no observe code is reachable from the render hosts', async () => {
    const output = await bundleHosts('production');
    expect(output).toContain('var MountHost = class');
    expect(output).toContain('defineView');
    for (const ident of OBSERVE_IDENTS) expect(output).not.toContain(ident);
    // The hosts keep only the null-checked tracer reference, which nothing ever assigns.
    expect(output).toMatch(/var flushTracer;/);
  });

  it('NODE_ENV=development (positive control): the tracer and observe are bundled', async () => {
    const output = await bundleHosts('development');
    for (const ident of ['activeTrace', 'startSpan']) expect(output).toContain(ident);
  });
});
