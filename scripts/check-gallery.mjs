#!/usr/bin/env node
// Real-browser check of the component gallery (examples/gallery): it builds the gallery, serves its
// `dist/` from a local server and checks it in each engine. This file has the command line and the order of the
// checks. Each check is a module in scripts/lib/gallery/, whose header says what it proves:
//   - theme.mjs, once per theme, and for the light theme a second time at 320 by 256 CSS px: the theme itself, the
//     sections, axe, the contrast of marks and the reflow;
//   - forced-colors.mjs (forced-colors-focus, forced-colors-state, forced-colors-shape), reduced-motion.mjs, layout.mjs
//     (target-size, touch-target, text-spacing), text-size.mjs, keyboard.mjs and rtl.mjs, once per run, when the light theme
//     is checked, each on a fresh page.
// scripts/gallery-axe-exceptions.json and scripts/gallery-check-exceptions.json list what is accepted for now.
// scripts/lib/gallery/exceptions.mjs says what an entry covers.
//
// Every check runs once per engine, in Chromium, Firefox and WebKit by default. Playwright's
// WebKit is the GTK/WPE port on Linux and the Cocoa port, the one Safari uses, on macOS; the two
// differ (macOS WebKit does not focus a clicked button or link, for one), so CI runs WebKit on both.
// On macOS, WebKit's Tab also follows the system's "Keyboard navigation" setting
// (`defaults read -g AppleKeyboardUIMode`, 2 or 3 when on). With it off, the macOS default, Tab
// reaches only text fields and lists and Option+Tab reaches every control, so the keyboard check
// reaches a tooltip's trigger with Option+Tab and the `macos-default-tab` exceptions apply. CI runs
// the macOS WebKit checks once with the setting on and once with it off.
//
// Usage: pnpm check:gallery [--browser <name>[,<name>...]] [--theme <id>[,<id>...]]
//                           [--section <id>[,<id>...]] [--jobs <n>] [--skip-build] [--report <file>]
//   --browser     engines to check in: chromium, firefox, webkit; default all three
//   --theme       themes to check; default all nine
//   --section     sections to check and to scope axe to; default all
//   --jobs        how many checks and themes run at once, each in a browser process of its own;
//                 default 1. The lines then come in the order the checks finish
//   --skip-build  serve the existing examples/gallery/dist without rebuilding it
//   --report      write what the run covered and each exception's match count to this JSON file;
//                 scripts/check-gallery-stale.mjs merges the files of per-engine runs and judges
//                 the exception lists for all of them (scripts/lib/gallery-stale.mjs)
// To check one section quickly: pnpm check:gallery --browser chromium --section <id> --theme light
// Exit code: 0 pass, 1 check failures, 2 usage or setup error (for example an engine is not
// installed: `pnpm exec playwright install chromium firefox webkit`).
//
// Runs in CI (`.github/workflows/ci.yml`): job `gallery`, one runner per engine on Linux, with
// `--report`; job `gallery-exceptions` then judges the three reports together. Jobs
// `macos-webkit-keyboard-on` and `macos-webkit-keyboard-off` run `--browser webkit` on macOS.
// Nothing is written to disk but the `--report` file.
// The server and browser closed on every exit path (pass, fail, interrupt) are the exact handles
// this script started, never a `pkill` pattern match.
import { chromium, firefox, webkit } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { constants as osConstants } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from './lib/cli-args.mjs';
import { isEntryPoint } from './lib/entry-point.mjs';
import { staleFailures } from './lib/gallery-stale.mjs';
import { runPool } from './lib/pool.mjs';
import { startStaticServer, stopStaticServer } from './lib/static-server.mjs';
import { SetupError, THEMES } from './lib/gallery/config.mjs';
import {
  applyCheckExceptions,
  readAxeExceptions,
  readCheckExceptions,
} from './lib/gallery/exceptions.mjs';
import {
  checkForcedColorsFocus,
  checkForcedColorsRendering,
} from './lib/gallery/forced-colors.mjs';
import { checkKeyboard, loadKeyboardHelpers } from './lib/gallery/keyboard.mjs';
import { checkLayout } from './lib/gallery/layout.mjs';
import { checkReducedMotion } from './lib/gallery/reduced-motion.mjs';
import { checkRtl } from './lib/gallery/rtl.mjs';
import { checkTextSize } from './lib/gallery/text-size.mjs';
import { checkTheme, readLightBackground } from './lib/gallery/theme.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const GALLERY_DIR = join(repoRoot, 'examples/gallery');
const DIST_DIR = join(GALLERY_DIR, 'dist');
const SECTIONS_DIR = join(GALLERY_DIR, 'src/sections');
const EXCEPTIONS_FILE = join(repoRoot, 'scripts/gallery-axe-exceptions.json');
const CHECK_EXCEPTIONS_FILE = join(repoRoot, 'scripts/gallery-check-exceptions.json');

/** The engines the checks run in, by the name `--browser` takes. */
const ENGINES = { chromium, firefox, webkit };

/**
 * `macos-default-tab` when `engine` is WebKit on macOS with the system's keyboard navigation off
 * (`AppleKeyboardUIMode` unset, or without its full-keyboard-access bit 2), else null.
 */
function runCondition(engine) {
  if (engine !== 'webkit' || process.platform !== 'darwin') return null;
  const read = spawnSync('defaults', ['read', '-g', 'AppleKeyboardUIMode'], { encoding: 'utf8' });
  const mode = read.status === 0 ? Number.parseInt(read.stdout.trim(), 10) : 0;
  return (mode & 2) === 0 ? 'macos-default-tab' : null;
}

const USAGE = `Usage: pnpm check:gallery [--browser <name>[,<name>...]] [--theme <id>[,<id>...]] [--section <id>[,<id>...]] [--jobs <n>] [--skip-build] [--report <file>]
  browsers: ${Object.keys(ENGINES).join(', ')}
  themes: ${THEMES.join(', ')}`;

function splitList(value) {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

function sectionFileIds() {
  return readdirSync(SECTIONS_DIR)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => name.slice(0, -'.ts'.length))
    .toSorted();
}

/**
 * Every check in one engine, spread over `browsers`; prints a line per check and returns false when
 * any failed.
 */
async function checkEngine(browsers, engine, baseUrl, options) {
  const { themes, sections, allSections, exceptions, checkExceptions, keyboard } = options;
  const condition = runCondition(engine);
  if (condition === 'macos-default-tab') {
    console.log(
      `note ${engine}: macOS keyboard navigation is off, so Tab skips buttons and links; a tooltip is reached with Option+Tab, and the "${condition}" exceptions apply`
    );
  }
  let passed = true;
  const full = sections.length === allSections.length;
  const checked = (section) => (section === null ? full : sections.includes(section));
  /** Runs one module's checks, `{ <check>: result }`, and prints a line for each. */
  const runOnce = async (browser, run) => {
    for (const [check, result] of Object.entries(await run(browser))) {
      const { failing, excepted } = applyCheckExceptions(
        check,
        result.problems,
        checkExceptions,
        condition
      );
      const lines = [...result.errors, ...failing];
      const tail = excepted > 0 ? `, ${excepted} excepted` : '';
      if (lines.length === 0) {
        console.log(`ok   ${engine} ${check}: ${result.summary}${tail}`);
        continue;
      }
      passed = false;
      console.error(`FAIL ${engine} ${check}: ${lines.length} problem(s)${tail}`);
      for (const line of lines) console.error(`    ${line}`);
    }
  };

  const lightBg = await readLightBackground(browsers[0], baseUrl);
  // The light theme once more on a narrow, short screen: themes change colours, not layout.
  const runs = themes.flatMap((theme) => [
    { theme, narrow: false, label: theme },
    ...(theme === 'light' ? [{ theme, narrow: true, label: 'light at 320px' }] : []),
  ]);
  const runTheme = async (browser, { theme, narrow, label }) => {
    const result = await checkTheme(browser, baseUrl, theme, {
      sections,
      allSections,
      lightBg,
      exceptions,
      narrow,
    });
    const problems = result.failures.length + result.violations.length;
    if (problems === 0) {
      console.log(
        `ok   ${engine} ${label}: ${sections.length} section(s), ${result.overlays} overlay(s), axe clean` +
          (narrow ? '' : `, ${result.marks} mark(s) at 3:1 or more`) +
          (result.excepted > 0 ? `, ${result.excepted} excepted` : '')
      );
      return;
    }
    passed = false;
    console.error(
      `FAIL ${engine} ${label}: ${result.failures.length} check(s), ${result.violations.length} axe violation(s)`
    );
    for (const failure of result.failures) console.error(`    ${failure}`);
    printViolations(`${engine} ${label}`, result.violations);
  };

  // The checks that do not depend on the theme run once, with the light theme.
  const once = [
    async (browser) => ({
      'forced-colors-focus': await checkForcedColorsFocus(browser, baseUrl, checked, keyboard),
    }),
    (browser) => checkForcedColorsRendering(browser, engine, baseUrl, checked),
    async (browser) => ({ 'reduced-motion': await checkReducedMotion(browser, baseUrl, checked) }),
    (browser) => checkLayout(browser, baseUrl, checked),
    async (browser) => ({ 'text-size': await checkTextSize(browser, baseUrl, checked) }),
    async (browser) => ({
      keyboard: await checkKeyboard(browser, baseUrl, checked, keyboard, condition),
    }),
    async (browser) => ({ rtl: await checkRtl(browser, baseUrl, checked) }),
  ];
  const tasks = [
    ...(themes.includes('light') ? once : []).map((run) => (browser) => runOnce(browser, run)),
    ...runs.map((run) => (browser) => runTheme(browser, run)),
  ];
  await runPool(browsers, tasks, (browser, task) => task(browser));
  return { passed, condition };
}

function printViolations(label, violations) {
  const bySection = Map.groupBy(violations, (violation) => violation.section);
  for (const [section, inSection] of bySection) {
    for (const [rule, byRule] of Map.groupBy(inSection, (violation) => violation.rule)) {
      const first = byRule[0];
      console.error(`    [${label}] ${section}: ${rule} (${first.impact}) ${first.description}`);
      for (const violation of byRule) {
        console.error(`        ${violation.target}`);
        if (violation.contrast) console.error(`          ${violation.contrast}`);
      }
      console.error(`        ${first.helpUrl}`);
    }
  }
}

async function main() {
  const { values } = parseCliArgsOrExit(
    {
      browser: { type: 'string' },
      theme: { type: 'string' },
      section: { type: 'string' },
      jobs: { type: 'string', default: '1' },
      'skip-build': { type: 'boolean' },
      report: { type: 'string' },
    },
    { usage: USAGE }
  );
  const jobs = Number(values.jobs);
  if (!Number.isInteger(jobs) || jobs < 1) {
    console.error(`--jobs must be a whole number from 1, not "${values.jobs}".\n${USAGE}`);
    process.exit(2);
  }
  const allSections = sectionFileIds();
  const themes = values.theme === undefined ? THEMES : splitList(values.theme);
  const sections = values.section === undefined ? allSections : splitList(values.section);
  const engines = values.browser === undefined ? Object.keys(ENGINES) : splitList(values.browser);
  const unknown = [
    ...engines.filter((name) => !Object.hasOwn(ENGINES, name)).map((name) => `browser "${name}"`),
    ...themes.filter((id) => !THEMES.includes(id)).map((id) => `theme "${id}"`),
    ...sections.filter((id) => !allSections.includes(id)).map((id) => `section "${id}"`),
  ];
  if (unknown.length > 0 || engines.length === 0 || themes.length === 0 || sections.length === 0) {
    console.error(
      `${unknown.length > 0 ? `Unknown ${unknown.join(', ')}.` : 'Empty list.'}\n${USAGE}\n  sections: ${allSections.join(', ')}`
    );
    process.exit(2);
  }

  if (!values['skip-build']) {
    const filters = ['--filter', 'gallery...', '--filter', '@statebloom/testing'];
    const build = spawnSync('pnpm', [...filters, 'run', 'build'], {
      cwd: repoRoot,
      stdio: 'inherit',
    });
    if (build.error || build.status !== 0) {
      throw new SetupError(
        'the build failed (pnpm --filter gallery... --filter @statebloom/testing run build).'
      );
    }
  }
  if (!existsSync(join(DIST_DIR, 'index.html'))) {
    throw new SetupError(
      'examples/gallery/dist/index.html does not exist. Run without --skip-build, or: pnpm --filter gallery... run build'
    );
  }
  const exceptions = readAxeExceptions(await readJson(EXCEPTIONS_FILE), EXCEPTIONS_FILE);
  const checkExceptions = readCheckExceptions(
    await readJson(CHECK_EXCEPTIONS_FILE),
    CHECK_EXCEPTIONS_FILE
  );
  const keyboard = await loadKeyboardHelpers();

  /** @type {import('node:http').Server | null} */
  let server = null;
  /** @type {import('@playwright/test').Browser[]} */
  let browsers = [];
  const closeAll = async () => {
    await Promise.all(browsers.map((browser) => browser.close().catch(() => {})));
    if (server) await stopStaticServer(server);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => {
      void closeAll().finally(() => process.exit(128 + osConstants.signals[signal]));
    });
  }

  let failed = false;
  /** The run conditions (CONDITIONS) some engine ran under. */
  const conditions = new Set();
  try {
    server = await startStaticServer(DIST_DIR);
    const baseUrl = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
    for (const engine of engines) {
      try {
        while (browsers.length < jobs) browsers.push(await ENGINES[engine].launch());
      } catch (error) {
        throw new SetupError(
          `could not start ${engine}: ${error instanceof Error ? error.message.split('\n')[0] : error}\n  Install it with: pnpm exec playwright install ${engine}`
        );
      }
      const options = { themes, sections, allSections, exceptions, checkExceptions, keyboard };
      const result = await checkEngine(browsers, engine, baseUrl, options);
      if (!result.passed) failed = true;
      if (result.condition !== null) conditions.add(result.condition);
      await Promise.all(browsers.map((browser) => browser.close()));
      browsers = [];
    }

    // An exception may match in one engine only, so an entry is judged stale only on a run that
    // covers every engine (lib/gallery-stale.mjs has the rules). A sharded CI run judges the
    // reports of its engines together instead (scripts/check-gallery-stale.mjs).
    const report = {
      universe: { engines: Object.keys(ENGINES), themes: THEMES },
      engines,
      themes,
      everySection: values.section === undefined,
      conditions: [...conditions],
      exceptions,
      checkExceptions,
    };
    for (const line of staleFailures(report)) {
      failed = true;
      console.error(line);
    }
    if (values.report !== undefined) {
      await mkdir(dirname(values.report), { recursive: true });
      await writeFile(values.report, `${JSON.stringify(report)}\n`);
    }
  } finally {
    await closeAll();
  }
  console.log(failed ? 'check:gallery FAILED' : 'check:gallery passed');
  process.exitCode = failed ? 1 : 0;
}
if (isEntryPoint(import.meta.url)) {
  main().catch((error) => {
    if (error instanceof SetupError) {
      console.error(`check:gallery: ${error.message}`);
      process.exitCode = 2;
    } else {
      console.error('check:gallery: unhandled error:', error);
      process.exitCode = 1;
    }
  });
}
