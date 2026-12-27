// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// The latency-budget gate's default posture inside a real bundle that has no `process`
// global, shown rather than assumed. Same method as `signal-stringify-check.prod-bundle.node.test.ts`:
// bundle a tiny entry with esbuild and the exact `process.env.NODE_ENV` define every bundler
// performs, then evaluate it in a `vm` context with no `process`, as in a browser or worker. A
// production bundle must default to lenient (an over-budget keypress returns its result instead of
// throwing out of the grid's keydown listener); a development bundle, and an unbundled import-map
// page (no define at all), stay strict.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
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

interface Probe {
  getBudgetMode(): string;
  measureBudget<T>(name: string, budgetMs: number, fn: () => T, o: { now: () => number }): T;
}

/** Bundle the gate (with the given NODE_ENV define, or none) and evaluate it with no `process`. */
async function loadBundled(nodeEnv: 'development' | 'production' | null): Promise<Probe> {
  const build = await loadEsbuild();
  const result = await build({
    stdin: {
      contents: `export { getBudgetMode, measureBudget } from './latency-budget.js';`,
      resolveDir: here,
      sourcefile: 'entry.ts',
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    globalName: 'probe',
    platform: 'browser',
    write: false,
    logLevel: 'silent',
    define: nodeEnv === null ? {} : { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
    plugins: [tsResolvePlugin],
  });
  const code = result.outputFiles?.[0]?.text ?? '';
  const sandbox: Record<string, unknown> = { performance };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox);
  return sandbox.probe as Probe;
}

/** A 40 ms keypress against the grid's 16 ms budget, on an injected clock. */
function slowKeypress(probe: Probe): string {
  let t = 0;
  try {
    return probe.measureBudget('grid-key-handler', 16, () => 'result', {
      now: () => (t += 40),
    });
  } catch (error) {
    return `threw: ${(error as Error).name}`;
  }
}

describe('latency-budget default mode in a bundle without a process global', () => {
  it('production bundle: lenient, and an over-budget measureBudget returns its value', async () => {
    const probe = await loadBundled('production');
    expect(probe.getBudgetMode()).toBe('lenient');
    expect(slowKeypress(probe)).toBe('result');
  }, 30_000);

  it('development bundle: still strict, the overrun throws', async () => {
    const probe = await loadBundled('development');
    expect(probe.getBudgetMode()).toBe('strict');
    expect(slowKeypress(probe)).toBe('threw: LatencyBudgetError');
  }, 30_000);

  it('unbundled import-map page (no define, no process): development posture', async () => {
    const probe = await loadBundled(null);
    expect(probe.getBudgetMode()).toBe('strict');
  }, 30_000);
});
