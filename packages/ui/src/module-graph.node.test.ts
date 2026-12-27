// @vitest-environment node
//
// No `@statebloom/ui` module loads `motion`. A no-build page (an import map, a CDN) fetches exactly
// the static import graph of what it imports, with no tree-shaking, so one ui module reaching
// `@statebloom/view/animation`, the entry of `AnimationController`, would cost every such
// page the whole `motion` graph. The drawer, the one ui module that animates, slides through native
// `Element.animate` instead (`drawer.ts`'s file header). The ui source is bundled with
// `@statebloom/view` resolved to its source through its `exports` map, every other package left
// external; dynamic `import()` is not followed, since a page loads those only when they run.
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(here, '..');
const viewDir = realpathSync(join(packageDir, 'node_modules/@statebloom/view'));
// The workspace's own manifest, whose `exports` targets are all `{ types, default }` objects.
const viewManifest = JSON.parse(readFileSync(join(viewDir, 'package.json'), 'utf8')) as {
  exports: Record<string, { default: string }>;
};
const viewExports = viewManifest.exports;

/** The `@statebloom/view` source module `specifier` resolves to through its `exports` map. */
function viewSourceOf(specifier: string): string {
  const subpath = `.${specifier.slice('@statebloom/view'.length)}`;
  const target = viewExports[subpath]?.default;
  if (target === undefined) throw new Error(`@statebloom/view exports no "${subpath}"`);
  return join(viewDir, target.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'));
}

/** Whether `entry`'s static import graph reaches `motion`, and through which module first. */
async function motionImporterOf(entry: string): Promise<string | undefined> {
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
        name: 'view-source',
        setup(pluginBuild) {
          pluginBuild.onResolve({ filter: /^@statebloom\/view(\/|$)/ }, (args) => ({
            path: viewSourceOf(args.path),
          }));
          pluginBuild.onResolve({ filter: /^[^./]/ }, (args) => ({
            path: args.path,
            external: true,
          }));
        },
      },
    ],
  });
  const seen = new Set<string>();
  const queue = [relative(packageDir, entry)];
  for (let input = queue.pop(); input !== undefined; input = queue.pop()) {
    if (seen.has(input)) continue;
    seen.add(input);
    for (const record of metafile.inputs[input]?.imports ?? []) {
      if (record.kind !== 'import-statement') continue;
      if (!record.external) queue.push(record.path);
      else if (record.path === 'motion' || record.path.startsWith('motion/')) return input;
    }
  }
  return undefined;
}

describe('@statebloom/ui and motion', () => {
  it.each(['drawer.ts', 'date-picker.ts', 'index.ts'])('%s does not reach motion', async (file) => {
    expect(await motionImporterOf(join(here, file))).toBeUndefined();
  });
});
