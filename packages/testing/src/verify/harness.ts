// The boot harness `statebloom-verify` writes into the app (under `node_modules/.cache/`) and runs
// with the app's own Vitest: a config that reuses the app's `vite.config.*` (so its plugins and
// aliases apply, as under `npm run dev`) and one test that loads `index.html` into a DOM, imports
// its script files, records what the page logged, threw and left unregistered, scans it with
// axe-core, and writes a `BootReport` (report.ts) as JSON. The test never fails on what it finds;
// cli.ts reads the report and decides. The files sit inside the app because Vite serves and
// resolves modules from the project root: a test file outside it cannot be loaded, and its bare
// imports (`axe-core`, `@statebloom/testing/setup`) must resolve from the app's dependencies.

/** Directory under the app root that holds the harness, and the file names in it. */
export const HARNESS_DIR = ['node_modules', '.cache', 'statebloom-verify'] as const;
export const HARNESS_CONFIG = 'vitest.config.mjs';
export const HARNESS_TEST = 'boot.test.mjs';
export const HARNESS_REPORT = 'report.json';

/** Environment variables the harness reads. */
export const ENV_ROOT = 'STATEBLOOM_VERIFY_ROOT';
export const ENV_DIR = 'STATEBLOOM_VERIFY_DIR';
export const ENV_REPORT = 'STATEBLOOM_VERIFY_REPORT';
export const ENV_ENVIRONMENT = 'STATEBLOOM_VERIFY_ENVIRONMENT';

export const HARNESS_CONFIG_SOURCE = `// Written by statebloom-verify on every run; edits are overwritten.
const root = process.env.${ENV_ROOT};

// The app's own Vite config, loaded as the dev server loads it.
let base = {};
let vite;
try {
  vite = await import('vite');
} catch {
  vite = undefined;
}
if (vite !== undefined) {
  const loaded = await vite.loadConfigFromFile({ command: 'serve', mode: 'development' }, undefined, root, 'error');
  base = loaded?.config ?? {};
}

export default {
  ...base,
  root,
  clearScreen: false,
  test: {
    dir: process.env.${ENV_DIR},
    include: ['${HARNESS_TEST}'],
    exclude: [],
    environment: process.env.${ENV_ENVIRONMENT},
    globals: false,
    // The harness sits under node_modules, which Vitest otherwise hands to Node unprocessed; Node
    // would then load the app's modules too, without Vite's resolution and transforms.
    server: { deps: { inline: [/statebloom-verify/] } },
    setupFiles: [],
    watch: false,
  },
};
`;

export const HARNESS_TEST_SOURCE = `// Written by statebloom-verify on every run; edits are overwritten.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { test } from 'vitest';

const root = process.env.${ENV_ROOT};
// Long enough for microtask-scheduled renders and zero-delay timers queued at startup to run.
const SETTLE_MS = 50;

const text = (value) => (value instanceof Error ? (value.stack ?? String(value)) : String(value));

// Imports an optional dependency of the app; undefined when it is not installed.
async function importOptional(specifier) {
  try {
    return await import(/* @vite-ignore */ specifier);
  } catch (error) {
    if (String(error).includes(specifier)) return undefined;
    throw error;
  }
}

// An address with a scheme or a leading //, which names no file of the app.
const isElsewhere = (src) => /^(?:[a-z][a-z0-9+.-]*:|\\/\\/)/i.test(src);

// The app's file behind a classic script, where the dev server finds it: in public/, else beside
// index.html. Undefined for an inline script, data in a <script> and another origin's script.
function classicScriptFile(script) {
  const src = script.getAttribute('src');
  if (src === null || !['', 'text/javascript'].includes(script.type)) return undefined;
  if (isElsewhere(src)) return undefined;
  return ['public', '.'].map((dir) => join(root, dir, src.split('?')[0])).find((file) => existsSync(file));
}

test('statebloom-verify boot', async () => {
  const report = {
    axe: false,
    console: [],
    contrastUnchecked: false,
    loadErrors: [],
    runtimeErrors: [],
    skippedScripts: [],
    unregistered: [],
    violations: [],
  };
  const original = { error: console.error, warn: console.warn };
  console.error = (...args) => {
    report.console.push({ level: 'error', text: args.map(text).join(' ') });
  };
  console.warn = (...args) => {
    report.console.push({ level: 'warn', text: args.map(text).join(' ') });
  };
  const onError = (event) => {
    report.runtimeErrors.push(text(event.error ?? event.message));
  };
  const onRejection = (event) => {
    report.runtimeErrors.push(text(event.reason));
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  try {
    // DOM gaps of happy-dom and jsdom (ResizeObserver, <dialog>), filled as a browser has them.
    await importOptional('@statebloom/testing/setup');

    // html-sink-exempt: the boot rung must load the app's own index.html into a test DOM; it runs only in verify's test process, never in an app
    const page = new DOMParser().parseFromString(readFileSync(join(root, 'index.html'), 'utf8'), 'text/html');
    for (const { name, value } of page.documentElement.attributes) {
      document.documentElement.setAttribute(name, value);
    }
    // Detach the page's <script> elements before copying, so the DOM never runs them itself;
    // the loops below run each script once, under the harness's own error capture: the classic ones
    // first, since a browser defers a module script.
    const scripts = [...page.querySelectorAll('script')];
    for (const script of scripts) script.remove();
    for (const part of ['head', 'body']) {
      document[part].replaceChildren(...[...page[part].childNodes].map((n) => document.importNode(n, true)));
    }
    const modules = [];
    for (const script of scripts) {
      const src = script.getAttribute('src');
      if (script.type === 'module' && src !== null && !isElsewhere(src)) {
        modules.push(src);
        continue;
      }
      const file = classicScriptFile(script);
      if (file === undefined) {
        report.skippedScripts.push(src ?? 'an inline <script>');
        continue;
      }
      try {
        runInThisContext(readFileSync(file, 'utf8'), { filename: file });
      } catch (error) {
        report.loadErrors.push({ src, error: text(error) });
      }
    }
    for (const src of modules) {
      try {
        await import(/* @vite-ignore */ join(root, src.split('?')[0]));
      } catch (error) {
        report.loadErrors.push({ src, error: text(error) });
      }
    }
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

    const tags = new Set();
    const visit = (scope) => {
      for (const element of scope.querySelectorAll('*')) {
        const tag = element.localName;
        if (tag.includes('-') && customElements.get(tag) === undefined) tags.add(tag);
        if (element.shadowRoot) visit(element.shadowRoot);
      }
    };
    visit(document);
    report.unregistered = [...tags];

    const axeModule = await importOptional('axe-core');
    if (axeModule !== undefined) {
      const axe = axeModule.default ?? axeModule;
      const results = await axe.run(document, { resultTypes: ['violations'] });
      report.axe = true;
      report.violations = results.violations.map((violation) => ({
        id: violation.id,
        help: violation.help,
        helpUrl: violation.helpUrl,
        nodes: violation.nodes.map((node) => ({
          target: node.target.join(' '),
          failureSummary: node.failureSummary,
        })),
      }));
      report.contrastUnchecked = results.incomplete.some((result) => result.id === 'color-contrast');
    }
  } finally {
    console.error = original.error;
    console.warn = original.warn;
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    writeFileSync(process.env.${ENV_REPORT}, JSON.stringify(report));
  }
});
`;
