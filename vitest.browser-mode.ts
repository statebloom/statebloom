import { fileURLToPath } from 'node:url';
import type { BrowserProviderOption } from 'vitest/node';
import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig, { scaledTimeout } from './vitest.config.ts';

// The config of a package whose component tests run in Vitest Browser Mode. The file name decides
// where a test runs:
//   *.node.test.ts     Node: needs `process`, `node:*` or a production bundle.
//   *.jsdom.test.ts    Node with a simulated DOM: a test of the simulation itself.
//   *.browser.test.ts  Node, driving its own Playwright pages.
//   *.test.ts          Vitest Browser Mode, in each engine of STATEBLOOM_ENGINES.
const NODE_TESTS = ['src/**/*.{node,jsdom,browser}.test.ts', '*.{node,jsdom,browser}.test.ts'];

const ENGINES = ['chromium', 'firefox', 'webkit'] as const;
type Engine = (typeof ENGINES)[number];

/** `STATEBLOOM_ENGINES`: a comma-separated subset of the engines; all three when unset. */
function parseEngines(raw: string | undefined): Engine[] {
  if (!raw) return [...ENGINES];
  return raw.split(',').map((name) => {
    const engine = ENGINES.find((candidate) => candidate === name.trim());
    if (!engine) throw new Error(`STATEBLOOM_ENGINES: unknown engine "${name}"`);
    return engine;
  });
}

// `mergeConfig` concatenates arrays, so each project takes the root `test` options and replaces
// `include` and `exclude` instead of extending the root config.
const shared = rootConfig.test!;

/**
 * The `node` and `browser` projects of the package whose config is `configUrl`. The package passes
 * its own `playwright()` provider, since the root declares no `@vitest/browser-playwright`.
 */
export function browserModeConfig(configUrl: string, provider: BrowserProviderOption) {
  // The cache is pinned to the package's own node_modules so a run whose root is `src/` (vitest's
  // default `cacheDir` is `<root>/node_modules/.vite`) cannot leave `src/node_modules/.vite` behind.
  return mergeConfig(
    { ...rootConfig, test: { coverage: shared.coverage, maxWorkers: shared.maxWorkers } },
    defineConfig({
      cacheDir: fileURLToPath(new URL('./node_modules/.vite', configUrl)),
      test: {
        projects: [
          {
            extends: false,
            test: { ...shared, name: 'node', include: NODE_TESTS },
          },
          {
            extends: false,
            cacheDir: fileURLToPath(new URL('./node_modules/.vite-browser', configUrl)),
            test: {
              ...shared,
              name: 'browser',
              include: ['src/**/*.test.ts', '*.test.ts'],
              exclude: [...shared.exclude!, ...NODE_TESTS],
              // Vitest's own limits, for a test file's frame and for the browser to start. Without a
              // value each is 60s at any scale.
              env: { VITEST_BROWSER_IFRAME_TIMEOUT: String(scaledTimeout(60_000)) },
              browser: {
                connectTimeout: scaledTimeout(60_000),
                enabled: true,
                headless: true,
                provider,
                instances: parseEngines(process.env.STATEBLOOM_ENGINES).map((browser) => ({
                  browser,
                })),
              },
            },
          },
        ],
      },
    })
  );
}
