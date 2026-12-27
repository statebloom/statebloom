// @vitest-environment node
// Node only: bundles the entry points with esbuild.
//
// Which heavy third-party packages each `exports` subpath loads. A no-build page (an import map, a
// CDN) fetches exactly the static import graph of the entry it imports, with no tree-shaking, so an
// entry that reaches `animation-controller.ts` costs it the whole `motion` graph, and one that
// reaches `anchor-controller.ts` costs it `@floating-ui/dom`. Each subpath's source is bundled with
// every package left external, and the packages its static imports reach (dynamic `import()` is not
// followed: a page loads those only when they run) are compared with what that subpath needs. The
// root barrel is the control: it reaches both.
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
  exports: Record<string, { default: string }>;
};
const HEAVY: Record<string, true> = { motion: true, '@floating-ui/dom': true };

/** The source module a subpath's built `default` target is compiled from. */
function sourceOf(subpath: string): string {
  const target = manifest.exports[subpath]?.default;
  if (target === undefined) throw new Error(`package.json exports no "${subpath}"`);
  return join(packageDir, target.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'));
}

/** What `entry`'s static import graph reaches: this package's modules, and other packages. */
async function graphOf(entry: string): Promise<{ modules: string[]; packages: string[] }> {
  const { metafile } = await build({
    entryPoints: [entry],
    absWorkingDir: packageDir,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    metafile: true,
    write: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'packages-external',
        setup(pluginBuild) {
          pluginBuild.onResolve({ filter: /^[^./]/ }, (args) => ({
            path: args.path,
            external: true,
          }));
        },
      },
    ],
  });
  const reached = new Set<string>();
  const seen = new Set<string>();
  const queue = [relative(packageDir, entry)];
  for (let input = queue.pop(); input !== undefined; input = queue.pop()) {
    if (seen.has(input)) continue;
    seen.add(input);
    for (const record of metafile.inputs[input]?.imports ?? []) {
      if (record.kind !== 'import-statement') continue;
      if (!record.external) queue.push(record.path);
      else reached.add(record.path);
    }
  }
  return { modules: [...seen], packages: [...reached].sort() };
}

/** The heavy packages `entry` reaches, sorted. */
const heavyPackagesOf = async (entry: string): Promise<string[]> =>
  (await graphOf(entry)).packages.filter((name) => HEAVY[name] === true);

describe('the heavy packages each subpath loads', () => {
  it.each([
    ['./signals', []],
    ['./view', []],
    ['./element', []],
    ['./messages', []],
    ['./latency-budget', []],
    ['./forms', []],
    ['./virtual-list', []],
    ['./table', []],
    ['./context', []],
    ['./announcer', []],
    ['./anchor', ['@floating-ui/dom']],
    ['./overlays', ['@floating-ui/dom']],
    ['.', ['@floating-ui/dom', 'motion']],
  ])('%s reaches %j', async (subpath, expected) => {
    expect(await heavyPackagesOf(sourceOf(subpath))).toEqual(expected);
  });
});

// `defineView` takes `formAssociated` as a value from `./forms`, so that a page without a form control of
// its own does not load the code of one.
describe('the code behind formAssociated', () => {
  const FIELD_MODULES = ['src/forms/form-control.ts', 'src/forms/form-value.ts'];

  it('is not in the graph of ./view or ./signals', async () => {
    for (const subpath of ['./view', './signals']) {
      const { modules } = await graphOf(sourceOf(subpath));
      expect(
        modules.filter((module) => module.startsWith('src/forms/')),
        subpath
      ).toEqual([]);
    }
  });

  it('comes with ./forms, and the root barrel does not load formValue()', async () => {
    const forms = (await graphOf(sourceOf('./forms'))).modules;
    expect(forms).toEqual(expect.arrayContaining(FIELD_MODULES));
    expect((await graphOf(sourceOf('.'))).modules).not.toContain('src/forms/form-value.ts');
  });
});
