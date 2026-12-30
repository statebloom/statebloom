// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// The top-level read check is absent from a production bundle of the root
// entry, shown with esbuild (method of `bare-signal-read-check.prod-bundle.node.test.ts`).
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

const WARN_FRAGMENT = 'was read at the top level of state()';
const INSTALLER_IDENT = 'openTopLevelReadWindow';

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

async function bundleView(nodeEnv: 'development' | 'production'): Promise<string> {
  const build = await loadEsbuild();
  const result = await build({
    stdin: {
      contents: `export * from './index.js';`,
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

describe('production bundle drops the top-level read check', () => {
  it('NODE_ENV=production: the message, the code, the window and the guard are absent', async () => {
    const output = await bundleView('production');
    expect(output).toContain('function defineView');
    expect(output).not.toContain(WARN_FRAGMENT);
    expect(output).not.toContain(INSTALLER_IDENT);
    expect(output).not.toContain('SB203');
    expect(output).not.toContain('createTopLevelReadGuard');
  });

  it('NODE_ENV=production: the check for effects that outlive their element is absent', async () => {
    const output = await bundleView('production');
    for (const token of ['SB215', 'runStateChecked', 'collectEffects']) {
      expect(output).not.toContain(token);
    }
  });

  it('NODE_ENV=production: the signal read path is the bare subscribe-and-return', async () => {
    const output = await bundleView('production');
    // The accessor is returned as built: no wrapper, no top-level read branch on the read path.
    expect(output).toMatch(/read = \(\(\) => \(subscribe\(producer\), value\)\)/);
    // `guardAccessor` (the creation-time hook, which also carries the top-level read wrapper) stays an
    // unassigned `let`: checked once per signal creation, never on a read.
  });

  it('NODE_ENV=development (positive control): the same tokens are present', async () => {
    const output = await bundleView('development');
    expect(output).toContain(WARN_FRAGMENT);
    expect(output).toContain(INSTALLER_IDENT);
    expect(output).toContain('SB203');
    expect(output).toContain('SB215');
  });
});
