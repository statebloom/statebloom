// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// The reports of too many rendered cells (SB408), of an incomplete selection column (SB409), of a
// row height that is no length (SB410), of rows that cannot grow (SB411) and of a pinned column after others
// (SB413) are absent from a production bundle of the list, shown with esbuild (same method as `duplicate-runtime-check.prod-bundle.node.test.ts`).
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

async function bundleList(nodeEnv: 'development' | 'production'): Promise<string> {
  const build = await loadEsbuild();
  const result = await build({
    stdin: {
      contents: `export * from './virtual-list.js';`,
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

const TOKENS = [
  'reportCellCount',
  'give the grid a height',
  'SB408',
  'reportSetup',
  'has a selection column but',
  'SB409',
  'reportLength',
  'has the row height',
  'SB410',
  'reportGrowth',
  'call enableGrowingRows()',
  'SB411',
  'reportOrder',
  'has a pinned column after',
  'SB413',
];

describe('production bundle drops the development reports of the list', () => {
  it('NODE_ENV=production: the checks, their messages and their codes are absent', async () => {
    const output = await bundleList('production');
    expect(output).toContain('createVirtualList');
    expect(TOKENS.filter((token) => output.includes(token))).toEqual([]);
  });

  it('NODE_ENV=development (positive control): the same tokens are present', async () => {
    const output = await bundleList('development');
    expect(TOKENS.filter((token) => !output.includes(token))).toEqual([]);
  });
});
