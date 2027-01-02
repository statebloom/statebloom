// @vitest-environment node
// Node only: bundles the entry points with esbuild.
//
// Which heavy third-party packages each `exports` subpath loads. A no-build page (an import map, a
// CDN) fetches exactly the static import graph of the entry it imports, with no tree-shaking, so an
// entry that reaches `anchor-controller.ts` costs it `@floating-ui/dom`. Each subpath's source is bundled with
// every package left external, and the packages its static imports reach (dynamic `import()` is not
// followed: a page loads those only when they run) are compared with what that subpath needs. `/anchor`
// is the control: it reaches its own. An entry without a row here fails.
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as {
  exports: Record<string, { default: string }>;
};
const HEAVY: Record<string, true> = { '@floating-ui/dom': true };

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

const HEAVY_PACKAGES: ReadonlyArray<readonly [subpath: string, packages: readonly string[]]> = [
  ['.', []],
  ['./signals', []],
  ['./element', []],
  ['./messages', []],
  ['./async', []],
  ['./controllers', []],
  ['./primitives', []],
  ['./latency-budget', []],
  ['./forms', []],
  ['./virtual-list', []],
  ['./table', []],
  ['./growing-rows', []],
  ['./reorderable-rows', ['@floating-ui/dom']],
  ['./reorder-list', ['@floating-ui/dom']],
  ['./shadow', []],
  ['./shortcuts', []],
  ['./context', []],
  ['./announcer', []],
  ['./anchor', ['@floating-ui/dom']],
  ['./overlays', ['@floating-ui/dom']],
  ['./dev', []],
  ['./pre-upgrade', []],
  ['./content-security-policy', []],
];

describe('the heavy packages each subpath loads', () => {
  it.each(HEAVY_PACKAGES)('%s reaches %j', async (subpath, expected) => {
    expect(await heavyPackagesOf(sourceOf(subpath))).toEqual(expected);
  });

  it('covers every module entry of the package', () => {
    // Modules only: a stylesheet and the JSX types load nothing.
    const entries = Object.keys(manifest.exports).filter(
      (subpath) => !subpath.endsWith('.css') && !subpath.startsWith('./jsx/')
    );
    expect(HEAVY_PACKAGES.map(([subpath]) => subpath).sort()).toEqual(entries.sort());
  });
});

// The root entry is what every application and every no-build page loads, so nothing that has a subpath
// of its own may come with it, beside the leaf modules both share.
describe('the graph of the root entry', () => {
  it('has the core and none of the modules behind the subpaths', async () => {
    const { modules } = await graphOf(sourceOf('.'));
    expect(modules).toContain('src/define-view.ts');
    const advanced = new Set([
      'src/accordion.ts',
      'src/anchor-controller.ts',
      'src/async-resource.ts',
      'src/compound-host-element.ts',
      'src/context.ts',
      'src/declared-element.ts',
      'src/declared-options.ts',
      'src/define-view-hmr.ts',
      'src/define-view-instrumentation.ts',
      'src/grid-view.ts',
      'src/keyed-map.ts',
      'src/latency-budget.ts',
      'src/lazy-component.ts',
      'src/messages.ts',
      'src/radio-group.ts',
      'src/reactive-controller.ts',
      'src/render-profiler.ts',
      'src/reorder-list.ts',
      'src/resizable.ts',
      'src/roving-tabindex-controller.ts',
      'src/shadow.ts',
      'src/shortcuts.ts',
      'src/table.ts',
      'src/toggle-group.ts',
      'src/virtual-list.ts',
    ]);
    expect(
      modules.filter((module) => advanced.has(module) || /^src\/(forms|overlays)\//.test(module))
    ).toEqual([]);
  });
});

// Few grids have rows that the user moves, and the menu of a handle brings `@floating-ui/dom`.
describe('the code of rows that the user moves', () => {
  const isReorder = (module: string): boolean => /^src\/(reorder|overlays\/)/.test(module);

  it.each(['./virtual-list', './table'])('is not in the graph of %s', async (subpath) => {
    const { modules } = await graphOf(sourceOf(subpath));
    expect(modules).toContain('src/virtual-list-reorder.ts');
    expect(modules.filter(isReorder)).toEqual([]);
  });
});

// Few grids have rows that grow, so a page loads the code that measures them only when it asks for it.
describe('the code of rows that grow', () => {
  const GROWTH_MODULES = ['src/growing-rows.ts', 'src/virtual-list-growing-model.ts'];

  it.each(['./virtual-list', './table'])('is not in the graph of %s', async (subpath) => {
    const { modules } = await graphOf(sourceOf(subpath));
    expect(modules).toContain('src/virtual-list-row-height.ts');
    expect(modules.filter((module) => GROWTH_MODULES.includes(module))).toEqual([]);
  });

  it('is in the graph of ./growing-rows', async () => {
    const { modules } = await graphOf(sourceOf('./growing-rows'));
    expect(modules).toEqual(expect.arrayContaining(GROWTH_MODULES));
  });
});

// `defineView` takes `formAssociated` as a value from `./forms`, so that a page without a form control of
// its own does not load the code of one.
describe('the code behind formAssociated', () => {
  const FIELD_MODULES = ['src/forms/form-control.ts', 'src/forms/form-value.ts'];

  it('is not in the graph of the root entry or ./signals', async () => {
    for (const subpath of ['.', './signals']) {
      const { modules } = await graphOf(sourceOf(subpath));
      expect(
        modules.filter((module) => module.startsWith('src/forms/')),
        subpath
      ).toEqual([]);
    }
  });

  it('comes with ./forms', async () => {
    const forms = (await graphOf(sourceOf('./forms'))).modules;
    expect(forms).toEqual(expect.arrayContaining(FIELD_MODULES));
  });
});
