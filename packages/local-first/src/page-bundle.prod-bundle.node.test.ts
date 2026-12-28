// Node only: bundles the sources as a production build would and reads esbuild's metafile.
//
// A page that uses `createStore`, `createOptimisticStore`, `createLocalStore` or `wipeUser` ships no Zod.
// `protocol.ts` builds its schemas when it loads, so one value imported from it brings all of Zod along.
import { fileURLToPath } from 'node:url';
import { build, type Metafile } from 'esbuild';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('.', import.meta.url));
const isZod = (path: string): boolean => path.includes('/zod/');

/** The import statements that lead from the entry to the first Zod module the bundle holds. */
function chainToZod(inputs: Metafile['inputs'], bundled: Set<string>): string {
  const queue: [string, string[]][] = [['<stdin>', []]];
  const seen = new Set<string>();
  for (const [file, chain] of queue) {
    for (const { path, original } of inputs[file]?.imports ?? []) {
      // A barrel holds no bytes of its own; any other empty module was shaken out.
      if (seen.has(path) || !(bundled.has(path) || isZod(path) || /(^|\/)index\.ts$/.test(path))) {
        continue;
      }
      seen.add(path);
      const next = [...chain, `${file} imports '${original ?? path}'`];
      if (isZod(path)) return next.join('\n');
      queue.push([path, next]);
    }
  }
  return 'no chain found';
}

/** The modules a page that imports only `name` ships. */
async function bundle(name: string) {
  const { metafile } = await build({
    stdin: { contents: `export { ${name} } from './index.ts';`, resolveDir: src },
    absWorkingDir: src,
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'browser',
    define: { 'import.meta.env.DEV': 'false', 'import.meta.env.PROD': 'true' },
    metafile: true,
    write: false,
    logLevel: 'silent',
  });
  const bundled = new Set(
    Object.values(metafile.outputs).flatMap((output) =>
      Object.entries(output.inputs)
        .filter(([, input]) => input.bytesInOutput > 0)
        .map(([path]) => path)
    )
  );
  return { bundled, inputs: metafile.inputs };
}

describe('a page bundle of one store', () => {
  it.each(['createStore', 'createOptimisticStore', 'createLocalStore', 'wipeUser'])(
    '%s brings no Zod',
    async (name) => {
      const { bundled, inputs } = await bundle(name);
      expect(bundled.size).toBeGreaterThan(0);
      const zod = [...bundled].some(isZod) ? chainToZod(inputs, bundled) : '';
      expect(zod, `Zod is in the bundle of ${name}:\n${zod}`).toBe('');
    }
  );

  it('holds the removal of every store only when it asks for it', async () => {
    const own = ['multitab/marked-store.ts', 'store-registry.ts', 'user-stores.ts'];
    const partOf = async (name: string) => {
      const { bundled } = await bundle(name);
      return own.filter((path) => bundled.has(path));
    };
    expect(await partOf('wipeUser')).toEqual(own);
    expect(await partOf('createStore')).toEqual([]);
  });

  it('holds the optimistic rows only when it asks for them', async () => {
    const own = ['optimistic-store.ts', 'intent/json-change.ts'];
    const partOf = async (name: string) => {
      const { bundled } = await bundle(name);
      return own.filter((path) => bundled.has(path));
    };
    expect(await partOf('createOptimisticStore')).toEqual(own);
    expect(await partOf('createStore')).toEqual([]);
  });
});
