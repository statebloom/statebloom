// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// The checks of a declared element, their messages and their codes are absent from a production bundle
// of `@statebloom/view/element`, shown with esbuild (same method as
// `duplicate-runtime-check.prod-bundle.node.test.ts`). So are two texts of modules it shares: the error of a
// registration collision, and SB302, which `defineView` reports in production too.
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

async function bundleElement(
  nodeEnv: 'development' | 'production',
  entry = './element.js'
): Promise<string> {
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

const CHECKS = [
  'checkDeclaredElement',
  'reportInvalidOption',
  'renders nothing',
  'SB309',
  'SB310',
  'SB311',
  'SB406',
];

describe('production bundle drops the checks of a declared element', () => {
  it('NODE_ENV=production: the module, its messages and its codes are absent', async () => {
    const output = await bundleElement('production');
    expect(output).toContain('declaredElement');
    expect(CHECKS.filter((token) => output.includes(token))).toEqual([]);
  });

  it('NODE_ENV=development (positive control): the same tokens are present', async () => {
    const output = await bundleElement('development');
    expect(CHECKS.filter((token) => !output.includes(token))).toEqual([]);
  });
});

describe('production bundle drops the invalid-value report of a compound element', () => {
  const tokens = ['reportOnce', 'emitInvalidValue', 'It uses the default'];

  it('NODE_ENV=production: the report and its message are absent', async () => {
    const output = await bundleElement('production', './resizable.js');
    expect(output).toContain('choiceValue');
    expect(tokens.filter((token) => output.includes(token))).toEqual([]);
  });

  it('NODE_ENV=development (positive control): the same tokens are present', async () => {
    const output = await bundleElement('development', './resizable.js');
    expect(tokens.filter((token) => !output.includes(token))).toEqual([]);
  });
});

describe('production bundle of a declared element drops text it cannot show', () => {
  const collision = ['CUSTOM_ELEMENT_REGISTRATION_SAFETY', 'This is a registration collision'];
  const viewAttribute = ['INVALID_ATTRIBUTE_VALUE', 'pass a value the prop declaration accepts'];

  it('NODE_ENV=production: neither text is there, and the warning of a collision is', async () => {
    const output = await bundleElement('production', './element.js');
    expect(output).toContain('keeping the existing registration');
    expect([...collision, ...viewAttribute].filter((token) => output.includes(token))).toEqual([]);
  });

  it('NODE_ENV=development (positive control): the text of a collision is there', async () => {
    const output = await bundleElement('development', './element.js');
    expect(collision.filter((token) => !output.includes(token))).toEqual([]);
  });

  it('defineView keeps its report of an invalid attribute in production', async () => {
    const output = await bundleElement('production', './define-view.js');
    expect(viewAttribute.filter((token) => !output.includes(token))).toEqual([]);
  });
});
