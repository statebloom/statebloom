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

// Vitest's Playwright provider turns this preference on, and Vitest's page adds an import map each
// time it opens, to learn whether the browser takes a late one. Firefox 159 (Playwright 1.65) then
// resets the modules it still holds as preloaded, and a release assertion ends the page's process
// when one of them is already linked, which depends on the order in which the page's files arrive.
// The run fails with "The firefox page crashed while running tests" although no test failed (#1077).
// Off is Firefox's own default; `vi.mock` then goes through Playwright's request interception.
// Remove this once Playwright's Firefox is 162 or later, where that reset is rewritten.
const FIREFOX_PREFS = { 'dom.multiple_import_maps.enabled': false };

/** `playwright` of `@vitest/browser-playwright`, as far as this file calls it. */
type PlaywrightProvider = (options: {
  launchOptions: { firefoxUserPrefs: typeof FIREFOX_PREFS };
}) => BrowserProviderOption;

/**
 * The `node` and `browser` projects of the package whose config is `configUrl`. The package passes
 * its own `playwright`, since the root declares no `@vitest/browser-playwright`.
 */
export function browserModeConfig(configUrl: string, playwright: PlaywrightProvider) {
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
                // Playwright reads `firefoxUserPrefs` only when it launches Firefox.
                provider: playwright({ launchOptions: { firefoxUserPrefs: FIREFOX_PREFS } }),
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
