import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import rootConfig from '../../vitest.config.ts';

// Spike (#223): the package's jsdom/happy-dom test files in Vitest Browser Mode, in one engine per
// run (`SB_ENGINE`: chromium, firefox or webkit).
const here = fileURLToPath(new URL('.', import.meta.url));
const domFiles = readdirSync(join(here, 'src'), { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.test.ts') && !file.endsWith('.browser.test.ts'))
  .map((file) => join(here, 'src', file))
  .filter((file) => /@vitest-environment (jsdom|happy-dom)/.test(readFileSync(file, 'utf8')))
  .map((file) => relative(here, file));

const config = mergeConfig(
  rootConfig,
  defineConfig({
    cacheDir: fileURLToPath(new URL('./node_modules/.vite-browser', import.meta.url)),
    test: {
      maxWorkers: 2,
      browser: {
        enabled: true,
        headless: true,
        provider: playwright(),
        instances: [{ browser: (process.env.SB_ENGINE ?? 'chromium') as 'chromium' }],
      },
    },
  })
);
// `mergeConfig` concatenates arrays: replace the root `include` rather than adding to it.
config.test!.include = domFiles;
export default config;
