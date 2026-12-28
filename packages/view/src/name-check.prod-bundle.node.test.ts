// @vitest-environment node
// Node only: builds production bundles and reads them.
//
// The name check (SB405), its messages and its code are absent from a production bundle of every entry
// that holds an element it looks at, shown with esbuild (same method as
// `declared-element.prod-bundle.node.test.ts`).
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

async function bundle(entry: string, nodeEnv: 'development' | 'production'): Promise<string> {
  const build = await loadEsbuild();
  const result = await build({
    stdin: {
      contents: `export * from '${entry}';`,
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

const ENTRIES = [
  './element.js',
  './primitives.js',
  './table-entry.js',
  './virtual-list-entry.js',
  './overlays/index.js',
  './forms/index.js',
];
const CHECK = ['checkName', 'has no accessible name', 'SB405', 'unnamed-control'];

const NOVALIDATE_CHECK = [
  'checkNoValidate',
  'has no novalidate',
  'SB412',
  'form-without-novalidate',
];

it('a production bundle of the forms drops the novalidate check, a development one has it', async () => {
  const [production, development] = await Promise.all([
    bundle('./forms/index.js', 'production'),
    bundle('./forms/index.js', 'development'),
  ]);
  expect(NOVALIDATE_CHECK.filter((token) => production.includes(token))).toEqual([]);
  expect(NOVALIDATE_CHECK.filter((token) => !development.includes(token))).toEqual([]);
});

describe.each(ENTRIES)('a production bundle of %s drops the name check', (entry) => {
  it('NODE_ENV=production: the module, its messages and its code are absent', async () => {
    const output = await bundle(entry, 'production');
    expect(CHECK.filter((token) => output.includes(token))).toEqual([]);
  });

  it('NODE_ENV=development (positive control): the same tokens are present', async () => {
    const output = await bundle(entry, 'development');
    expect(CHECK.filter((token) => !output.includes(token))).toEqual([]);
  });
});
