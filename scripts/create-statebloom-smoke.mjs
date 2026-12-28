#!/usr/bin/env node
// Local-pack smoke test for create-statebloom: packs every StateBloom package the scaffold reaches
// (`PACKAGES` in scripts/lib/create-local.mjs), scaffolds both projects, the application and the
// `--minimal` one, with the real `create-statebloom` code path, installs the tarballs into them the way
// an external consumer would, and checks that each builds, lints, tests and runs. It is the only place
// the shipped templates' own tests are executed. The pack, scaffold and pin steps are
// `createLocalProject`, the function behind
// `pnpm create:local`, the command Getting Started's "Today, from a checkout" block prints
// (scripts/lib/checkout-steps.mjs); getting-started-install.test.ts keeps the two in step.
//
// Usage: `pnpm smoke:create-statebloom` (or `node scripts/create-statebloom-smoke.mjs`). `app` or
// `minimal` as an argument checks that project alone. CI runs it
// in the smoke job on `.node-version` and in the smoke-minimum-node job on the oldest
// supported Node (.github/workflows/ci.yml); `pnpm check` leaves it out because it installs packages
// and drives a browser. Needs pnpm, curl and the root devDependency `@playwright/test` with Chromium,
// Firefox and WebKit installed (this script does not install browsers). `STATEBLOOM_ENGINES=chromium`
// runs the preview step, and the dev step of the application, in that engine alone; the other browser
// steps use Chromium only.
// Exit: 0 when every step passes and the scratch directory is removed; 1 on the first failing step,
// which is named, with the scratch directory kept. Both end with a greppable `{"verdict": ...}` line.
//
// Steps: build -> pack, then for each project: scaffold -> pin-tarballs -> install -> strict-layout ->
// typecheck -> lint -> test -> verify -> build-template -> verify-no-hmr -> preview -> boot. The minimal
// project also has template-diagnostics, planted mistakes in verify, and hmr-browser: they check the
// tools both projects share, on the smaller one. The application then follows the docs page "From a
// brand to an app" with the files that page prints (site/brand-guide/): guide-theme -> guide-edits ->
// guide-verify -> guide-build -> guide-preview.
//
// Rules:
//   - `pnpm pack`, not `npm pack`: only pnpm rewrites the `workspace:*` internal deps of
//     `@statebloom/local-first` and `@statebloom/observe` to installable pinned versions.
//   - Lint runs against `statebloom-lint-preset`'s compiled `dist/oxlint/preset.js`. Node refuses to
//     strip types under a `node_modules` path, so a raw `.ts` preset works only inside this monorepo.
//   - Strict install: pnpm's isolated layout, the scaffold's package.json exactly as shipped, and the
//     tarballs reached only through `overrides` in a scratch pnpm-workspace.yaml
//     (pinTarballsViaOverrides), which redirect names and never add one. An undeclared import in the
//     template must fail here.
//   - Release-age cooldown: the install applies the `minimumReleaseAge` settings the scaffold's own
//     pnpm-workspace.yaml ships, strict (release-age-installs.test.ts keeps them equal to this
//     repository's). The scaffold's ranges resolve fresh, so each gets the newest in-range version at
//     least that old; a range with none fails the install naming the package. The `@statebloom/*`
//     packages are exempt there and reach the install as tarballs anyway.
//   - hmr-browser edits hello-counter.ts on disk and requires a Vite `update` (no `full-reload`),
//     the edited markup on screen, and the count from before the edit.
//   - preview serves the production build with the scaffold's `vite preview` and uses the page in each
//     engine: the policy has to be sent, nothing may break it, and the page has to work. For the
//     application that is scripts/lib/scaffold-app.mjs, which also runs, in a short form, against the
//     dev server in boot.
//   - verify runs the scaffold's `npm run verify` (statebloom-verify) green, with and without
//     --browser, then plants one mistake per rung and requires that rung to fail with its fix.
//     --browser finds Playwright, Vite and axe-core only in `node_modules` directories from the app's
//     directory up (never through NODE_PATH or global folders). The scaffold ships no Playwright by
//     design, so the step first requires `--browser` to report it missing, even with this
//     repository's copy on NODE_PATH, then links this repository's installed `@playwright/test`
//     into the app's `node_modules` (the one whose Chromium build this machine has; a registry
//     install could want a build that is not downloaded). No smoke step passes NODE_PATH otherwise.
import { chromium } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import {
  createLocalProject,
  installInApp,
  PACKAGES,
  repoRoot,
  runInherit,
} from './lib/create-local.mjs';
import { checkBrandedApp, checkScaffoldApp } from './lib/scaffold-app.mjs';
import { checkScaffoldPolicy } from './lib/scaffold-policy.mjs';
import { sweepPreservedScratchDirs } from './lib/scratch-dir-retention.mjs';
import {
  buildFindingsFixture,
  compareFindings,
  FIXTURE_FINDINGS_PATH,
  parseTemplateFindings,
  readmeFiles,
} from './lib/template-diagnostics.mjs';

const DEV_SERVER_READY_TIMEOUT_MS = 60_000;

async function buildPackages() {
  for (const pkg of PACKAGES) {
    if (!pkg.build) continue;
    console.log(`\n[build] ${pkg.name}`);
    runInherit('pnpm', ['--filter', pkg.name, 'run', 'build'], repoRoot);
  }
  // create-statebloom's `bin/` is gitignored build output: build it so the scaffold step runs the
  // CLI compiled from the current source.
  console.log('\n[build] create-statebloom');
  runInherit('pnpm', ['--filter', 'create-statebloom', 'run', 'build'], repoRoot);
}

/** Package managers launch the bin through a `node_modules/.bin` symlink, which Node does not
 *  realpath in argv[1]; scaffold once that way and require the output to exist. */
async function scaffoldViaBinSymlink(scratchRoot) {
  const binDir = join(scratchRoot, 'symlink-launch', 'node_modules', '.bin');
  await mkdir(binDir, { recursive: true });
  const link = join(binDir, 'create-statebloom');
  symlinkSync(join(repoRoot, 'packages/create-statebloom/bin/create-statebloom.mjs'), link);
  const target = join(scratchRoot, 'symlink-launch', 'app');
  console.log(`\n[scaffold-symlink] node ${link} ${target}`);
  runInherit('node', [link, target], repoRoot);
  if (!existsSync(join(target, 'package.json'))) {
    throw new Error(`scaffold through the .bin symlink produced nothing at ${target}`);
  }
}

/**
 * Prove the install is strict. Every internal package the template declares must be linked at
 * the project root, and every packed package it does not declare (reached only transitively) must
 * be absent there. That is what makes an undeclared `@statebloom/*` import in the template fail the
 * typecheck/build/test steps that follow instead of resolving through hoisting.
 */
async function assertStrictLayout(projectDir) {
  const pkgJson = JSON.parse(await readFile(join(projectDir, 'package.json'), 'utf8'));
  const declared = new Set([
    ...Object.keys(pkgJson.dependencies ?? {}),
    ...Object.keys(pkgJson.devDependencies ?? {}),
  ]);
  const problems = [];
  const undeclared = [];
  for (const { name } of PACKAGES) {
    const linked = existsSync(join(projectDir, 'node_modules', name));
    if (declared.has(name)) {
      if (!linked) problems.push(`${name} is declared but not linked at node_modules/${name}`);
    } else {
      undeclared.push(name);
      if (linked)
        problems.push(`${name} is NOT declared but is resolvable at node_modules/${name}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`install layout is not strict:\n${problems.join('\n')}`);
  }
  console.log(
    `\n[strict-layout] declared internal packages linked; undeclared ones not resolvable from the ` +
      `project root: ${undeclared.join(', ')}`
  );
}

// The edit hmr-browser makes to the scaffold's counter, and the text it must then render. The
// template literal is matched verbatim so a template change that drops it fails here.
const HELLO_COUNTER_TEMPLATE_BEFORE = 'count is ${count()}';
const HELLO_COUNTER_TEMPLATE_AFTER = 'clicked ${count()} times (hot)';
const HMR_UPDATE_TIMEOUT_MS = 20_000;

/** Read the trimmed text of `<sb-hello-counter>`'s button, light or shadow DOM. */
function counterButtonText(page) {
  return page.evaluate(() => {
    const host = globalThis.document.querySelector('sb-hello-counter');
    const button = (host?.shadowRoot ?? host)?.querySelector('button');
    return button?.textContent?.trim() ?? null;
  });
}

async function waitForCounterText(page, expected, timeout) {
  const deadline = Date.now() + timeout;
  let actual = await counterButtonText(page);
  while (actual !== expected) {
    if (Date.now() > deadline) {
      throw new Error(
        `<sb-hello-counter> button shows ${JSON.stringify(actual)}, expected ` +
          `${JSON.stringify(expected)} within ${timeout}ms`
      );
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
    actual = await counterButtonText(page);
  }
}

/**
 * The browser-level proof of state-preserving HMR. Loads the running dev server in headless
 * Chromium, records every Vite HMR message the page receives and every page load, clicks the counter
 * to 2, then rewrites hello-counter.ts's template on disk. Passes only when the page shows the edited
 * markup with the count still at 2, received an `update` and no `full-reload`, never reloaded (one
 * load, and a window marker set before the edit survives), and the hot-swapped handler still
 * increments the preserved count. The original file is restored afterwards.
 */
async function hmrBrowserCheck(projectDir, url) {
  const counterPath = join(projectDir, 'src/hello-counter.ts');
  const original = await readFile(counterPath, 'utf8');
  if (!original.includes(HELLO_COUNTER_TEMPLATE_BEFORE)) {
    throw new Error(
      `${counterPath} does not contain ${HELLO_COUNTER_TEMPLATE_BEFORE}; update the ` +
        'hmr-browser step to the template it now renders'
    );
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const hmrMessages = [];
    const pageErrors = [];
    let loads = 0;
    page.on('websocket', (socket) => {
      socket.on('framereceived', ({ payload }) => {
        try {
          const message = JSON.parse(String(payload));
          if (typeof message?.type === 'string') hmrMessages.push(message);
        } catch {
          // not a Vite HMR JSON frame
        }
      });
    });
    page.on('load', () => {
      loads += 1;
    });
    page.on('pageerror', (error) => pageErrors.push(String(error)));

    await page.goto(url, { waitUntil: 'load' });
    await waitForCounterText(page, 'count is 0', 10_000);
    const connectDeadline = Date.now() + 10_000;
    while (!hmrMessages.some((message) => message.type === 'connected')) {
      if (Date.now() > connectDeadline) throw new Error('the Vite HMR client never connected');
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
    }

    const button = page.locator('sb-hello-counter button');
    await button.click();
    await button.click();
    await waitForCounterText(page, 'count is 2', 5000);
    await page.evaluate(() => {
      globalThis.__statebloomSmokeMarker = 'set-before-edit';
    });

    await writeFile(
      counterPath,
      original.replace(HELLO_COUNTER_TEMPLATE_BEFORE, HELLO_COUNTER_TEMPLATE_AFTER),
      'utf8'
    );
    console.log(`[hmr-browser] edited ${counterPath}: "count is" -> "clicked … times (hot)"`);
    await waitForCounterText(page, 'clicked 2 times (hot)', HMR_UPDATE_TIMEOUT_MS);

    const types = hmrMessages.map((message) => message.type);
    const updatedPaths = hmrMessages
      .filter((message) => message.type === 'update')
      .flatMap((message) => message.updates ?? [])
      .map((update) => `${update.path} (accepts ${update.acceptedPath})`);
    const marker = await page.evaluate(() => globalThis.__statebloomSmokeMarker);
    const failures = [];
    if (!types.includes('update')) failures.push('no Vite `update` message was received');
    if (types.includes('full-reload')) failures.push('Vite sent `full-reload`');
    if (loads !== 1) failures.push(`the page loaded ${loads} times, expected 1`);
    if (marker !== 'set-before-edit')
      failures.push('the window marker set before the edit is gone');
    if (pageErrors.length > 0) failures.push(`page errors: ${pageErrors.join(' | ')}`);
    if (failures.length > 0) {
      throw new Error(
        `HMR was not state-preserving: ${failures.join('; ')}. HMR messages: ` +
          JSON.stringify(types)
      );
    }

    await button.click();
    await waitForCounterText(page, 'clicked 3 times (hot)', 5000);
    console.log(
      `[hmr-browser] HMR messages ${JSON.stringify(types)}; updates ${JSON.stringify(updatedPaths)}; ` +
        `page loads ${loads}; rendered "clicked 2 times (hot)" with the count kept, then ` +
        '"clicked 3 times (hot)" after one more click'
    );
  } finally {
    await browser.close();
    await writeFile(counterPath, original, 'utf8');
  }
}

/**
 * Boots `pnpm run <script> --host --port 0`, for the `dev` or `preview` script (port 0 = OS-assigned free port), parses the bound URL out
 * of Vite's stdout (never assumed or hardcoded), curls it, runs `whileRunning(url)` against the
 * live server, then kills the exact PID `spawn` returned for this process group. It never kills by
 * `pkill -f` pattern: a pattern-matched kill inside a just-invoked script can match its own
 * wrapping shell process, which then looks like the target process failing.
 */
async function bootCheck(projectDir, script, whileRunning) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('pnpm', ['run', script, '--host', '--port', '0'], {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true, // own process group, so cleanup can kill Vite's child too, still by exact pid
    });

    let stdoutBuf = '';
    let settled = false;

    const killProcessGroup = () => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // already dead
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessGroup();
      reject(
        new Error(
          `the ${script} server did not print a "Local:" URL within ${DEV_SERVER_READY_TIMEOUT_MS}ms. stdout so far:\n${stdoutBuf}`
        )
      );
    }, DEV_SERVER_READY_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stdoutBuf += text;
      process.stdout.write(`[${script}] ${text}`);
      if (settled) return;

      // Vite colours its banner when `CI` is set, putting escape sequences inside the URL itself.
      const match = stripVTControlCharacters(stdoutBuf).match(/Local:\s+(https?:\/\/\S+)/);
      if (!match) return;
      settled = true;
      clearTimeout(timer);
      const url = match[1];

      (async () => {
        try {
          const httpCode = execFileSync(
            'curl',
            ['-sS', '-o', '/dev/null', '-w', '%{http_code}', url],
            { encoding: 'utf8' }
          ).trim();
          console.log(`\n[boot] curl ${url} -> HTTP ${httpCode}`);
          if (httpCode !== '200') {
            throw new Error(`curl ${url} returned HTTP ${httpCode}, expected 200`);
          }
          await whileRunning(url);
          resolvePromise();
        } catch (error) {
          reject(error);
        } finally {
          killProcessGroup();
        }
      })();
    });

    child.stderr.on('data', (chunk) => {
      process.stderr.write(`[${script}:stderr] ${chunk.toString('utf8')}`);
    });

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });

    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new Error(
          `the ${script} server exited early (code=${code}, signal=${signal}) before printing a "Local:" URL. stdout so far:\n${stdoutBuf}`
        )
      );
    });
  });
}

/**
 * Grep the scaffolded project's production build output for the HMR plugin's injection markers.
 * `apply: 'serve'` is the mechanism @statebloom/vite-hmr relies on to keep HMR out of production
 * (the plugin's `transform` hook never runs during `vite build`); this is the end-to-end proof of
 * that against the built artifact, complementing @statebloom/vite-hmr's own unit assertion on the
 * returned `Plugin` object's `apply` field (`packages/vite-hmr/src/vite-statebloom-hmr.test.ts`).
 */
async function verifyProductionBuildHasNoHmr(projectDir) {
  const distDir = join(projectDir, 'dist');
  const markers = [
    '__statebloomInstallHmr',
    'acceptDefineViewHotReload',
    'installDefineViewHotReload',
  ];
  const offenders = [];

  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
        continue;
      }
      if (!/\.([mc]?js)$/.test(entry.name)) continue;
      const content = await readFile(fullPath, 'utf8');
      for (const marker of markers) {
        if (content.includes(marker)) offenders.push(`${fullPath} contains "${marker}"`);
      }
    }
  }

  await walk(distDir);
  if (offenders.length > 0) {
    throw new Error(
      `production build under ${distDir} contains HMR injection markers:\n` + offenders.join('\n')
    );
  }
  console.log(`\n[verify-no-hmr] ${distDir} — no HMR injection markers found`);
}

/** Run the scaffold's own template check as its `pnpm run lint` does. Exit 2 means it did not run. */
function runTemplateCheck(projectDir) {
  const result = spawnSync('pnpm', ['exec', 'statebloom-templates'], {
    cwd: projectDir,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  process.stdout.write(`${result.stdout}${result.stderr}`);
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`statebloom-templates exited ${result.status}: it could not check the project`);
  }
  return { status: result.status, findings: parseTemplateFindings(result.stdout) };
}

function assertExactFindings(actual, expected) {
  const { missing, unexpected } = compareFindings(actual, expected);
  if (missing.length === 0 && unexpected.length === 0) {
    console.log(`[template-diagnostics] all ${expected.length} expected finding(s), nothing else`);
    return;
  }
  const describe = (findings) =>
    findings.map((f) => `  ${f.file}:${f.line} ${f.rule}`).join('\n') || '  (none)';
  throw new Error(
    'statebloom-templates did not report exactly the planted findings.\n' +
      `missing (planted, not reported):\n${describe(missing)}\n` +
      `unexpected (reported, not planted):\n${describe(unexpected)}`
  );
}

/**
 * Prove the scaffold's template diagnostics work in a real install outside this workspace
 * (scripts/lib/template-diagnostics.mjs has the fixtures and why they are shaped this way):
 *   1. The modules the scaffold's README shows are planted as they are printed there. They must pass
 *      `tsc` and give no finding.
 *   2. One mistake per line is planted beside them. Each must be reported, and nothing else.
 * Every planted file is removed afterwards, pass or fail, so the steps after this one see the scaffold
 * exactly as shipped.
 */
async function templateDiagnosticsCheck(projectDir) {
  const planted = [];
  const plant = async (path, source) => {
    planted.push(path);
    await writeFile(join(projectDir, path), source, 'utf8');
  };
  try {
    const readme = await readFile(join(projectDir, 'README.md'), 'utf8');
    for (const [path, source] of Object.entries(readmeFiles(readme))) await plant(path, source);
    console.log("\n[template-diagnostics] the README's own code");
    runInherit('pnpm', ['run', 'typecheck'], projectDir);
    const clean = runTemplateCheck(projectDir);
    if (clean.status !== 0) {
      throw new Error("statebloom-templates reported the README's own code");
    }

    const { source, expected } = buildFindingsFixture();
    await plant(FIXTURE_FINDINGS_PATH, source);
    console.log('\n[template-diagnostics] planted mistakes');
    const { findings, status } = runTemplateCheck(projectDir);
    if (status === 0) throw new Error('statebloom-templates passed planted template errors');
    assertExactFindings(findings, expected);
  } finally {
    for (const path of planted) await rm(join(projectDir, path), { force: true });
  }
}

const VERIFY_SEED_PATH = 'src/verify-seed.ts';
const withBeforeClose = (tag, markup) => (html) => html.replace(`</${tag}>`, `${markup}</${tag}>`);

// One planted mistake per statebloom-verify rung, each invisible to the rungs below it, and the
// text its report must contain: the finding and the fix. `index` rewrites index.html.
const VERIFY_SEEDS = [
  {
    rung: 'typecheck',
    seed: "export const count: number = 'one';\n",
    expect: ['TS2322', 'Fix: Make the value and the declared type agree.'],
  },
  {
    rung: 'template',
    seed: "import { html } from '@statebloom/view';\nexport const view = html`<sb-not-registered></sb-not-registered>`;\n",
    expect: ['unknown-tag', 'register the element with defineView({ tag })'],
  },
  {
    rung: 'lint',
    seed: "import { html, signal } from '@statebloom/view';\nconst count = signal(0);\nexport const view = html`<p>${count}</p>`;\n",
    expect: ['[SB201]', 'Fix: Write ${count()} instead of ${count}'],
  },
  {
    rung: 'boot',
    seed: [
      "import { defineView, html, signal } from '@statebloom/view';",
      'const source = signal(1);',
      'defineView({',
      "  tag: 'sb-verify-seed',",
      '  state: () => ({ snapshot: source() }),',
      '  template: ({ snapshot }) => html`<p>${snapshot}</p>`,',
      '});',
      "document.body.append(document.createElement('sb-verify-seed'));",
      '',
    ].join('\n'),
    index: withBeforeClose('body', `<script type="module" src="/${VERIFY_SEED_PATH}"></script>`),
    expect: ['[SB203] <sb-verify-seed>', 'Fix: Read the signal inside computed()'],
  },
  {
    rung: 'a11y',
    index: withBeforeClose('main', '<input type="text" />'),
    expect: ['axe label', 'Fix: Resolve any one of:'],
  },
  {
    rung: 'browser',
    browser: true,
    // Old color attributes: the scaffold's policy refuses a `style` attribute.
    index: withBeforeClose(
      'main',
      '<table bgcolor="#888888"><tr><td><font color="#777777">low contrast</font></td></tr></table>'
    ),
    expect: ['axe color-contrast', 'Fix: Resolve any one of:'],
  },
];

/** Run the scaffold's installed statebloom-verify; never throws on its exit status. The tool gets
 *  no NODE_PATH from this script, nor the one a parent `pnpm run` set: only `extraEnv` adds one. */
function runVerify(projectDir, args, extraEnv = {}) {
  const env = { ...process.env };
  delete env.NODE_PATH;
  const result = spawnSync('pnpm', ['exec', 'statebloom-verify', ...args], {
    cwd: projectDir,
    encoding: 'utf8',
    env: { ...env, ...extraEnv },
  });
  if (result.error) throw result.error;
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  process.stdout.write(output);
  return { status: result.status, output };
}

/**
 * What a user does with `npm install -D @playwright/test`, minus the download: link this
 * repository's installed copy into the app's `node_modules`, where statebloom-verify looks.
 */
function installPlaywrightInApp(projectDir) {
  const source = realpathSync(join(repoRoot, 'node_modules/@playwright/test'));
  const scopeDir = join(projectDir, 'node_modules/@playwright');
  const link = join(scopeDir, 'test');
  mkdirSync(scopeDir, { recursive: true });
  symlinkSync(source, link, 'dir');
  console.log(`[verify] linked ${link} -> ${source}`);
}

/**
 * The scaffold passes `npm run verify` as shipped; `--browser` reports Playwright missing until the
 * app installs it, even with this repository's copy on NODE_PATH; then it passes with Playwright
 * installed, and each mistake of `seeds` stops the ladder at its own rung with its fix printed.
 * Planted files and index.html are restored after each seed, pass or fail.
 */
async function verifyCheck(projectDir, seeds) {
  console.log('\n[verify] pnpm run verify');
  const shipped = runVerify(projectDir, []);
  if (shipped.status !== 0)
    throw new Error('the scaffold does not pass statebloom-verify as shipped');
  if (shipped.output.includes('was not loaded')) {
    throw new Error('statebloom-verify did not load every script of the scaffold as shipped');
  }
  console.log('\n[verify] statebloom-verify --browser before Playwright is installed in the app');
  const missing = runVerify(projectDir, ['--browser'], {
    NODE_PATH: join(repoRoot, 'node_modules'),
  });
  if (
    missing.status !== 1 ||
    !missing.output.includes('--browser needs Playwright, and it is not installed.') ||
    !missing.output.includes('npm install -D @playwright/test vite')
  ) {
    throw new Error(
      `statebloom-verify --browser exited ${missing.status}; it must report that Playwright is ` +
        "not installed when only this repository's copy (on NODE_PATH) has it"
    );
  }
  installPlaywrightInApp(projectDir);
  console.log('\n[verify] statebloom-verify --browser');
  const browserRun = runVerify(projectDir, ['--browser']);
  if (browserRun.status !== 0 || !browserRun.output.includes('pass  browser')) {
    throw new Error('statebloom-verify --browser did not pass the scaffold as shipped');
  }
  const indexPath = join(projectDir, 'index.html');
  const index = await readFile(indexPath, 'utf8');
  for (const { rung, seed, index: editIndex, browser, expect } of seeds) {
    console.log(`\n[verify] planted mistake for the ${rung} rung`);
    try {
      if (seed !== undefined) await writeFile(join(projectDir, VERIFY_SEED_PATH), seed, 'utf8');
      if (editIndex !== undefined) await writeFile(indexPath, editIndex(index), 'utf8');
      const { status, output } = runVerify(projectDir, browser ? ['--browser'] : []);
      const missing = [`statebloom-verify: failed at ${rung}`, ...expect].filter(
        (text) => !output.includes(text)
      );
      if (status !== 1 || missing.length > 0) {
        throw new Error(
          `statebloom-verify on the ${rung} seed exited ${status}; missing from its report: ` +
            JSON.stringify(missing)
        );
      }
    } finally {
      await rm(join(projectDir, VERIFY_SEED_PATH), { force: true });
      await writeFile(indexPath, index, 'utf8');
    }
  }
}

const BRAND_GUIDE_DIR = join(repoRoot, 'site/brand-guide');

/** Replaces `find` in a file of the project with `replacement`, and fails when `find` is not there. */
async function editProject(projectDir, path, find, replacement) {
  const file = join(projectDir, path);
  const source = await readFile(file, 'utf8');
  if (!source.includes(find))
    throw new Error(`the guide edits ${path} at "${find}", which is gone`);
  await writeFile(
    file,
    source.replace(find, () => replacement),
    'utf8'
  );
}

/**
 * Follows the docs page "From a brand to an app" on the new application: each command it prints and
 * each file it has the reader write, then the application in real browsers against the brand file.
 */
async function brandGuide(projectDir, onStep) {
  const read = (name) => readFile(join(BRAND_GUIDE_DIR, name), 'utf8');

  onStep('guide-theme');
  const brandFile = await read('brand.json');
  await writeFile(join(projectDir, 'brand.json'), brandFile, 'utf8');
  const [command, ...args] = (await read('theme-command.sh')).trim().split(' ');
  console.log(`\n[guide-theme] ${command} ${args.join(' ')}`);
  const run = spawnSync(command, args, { cwd: projectDir, encoding: 'utf8' });
  if (run.error) throw run.error;
  process.stdout.write(`${run.stdout}${run.stderr}`);
  if (run.status !== 0) throw new Error(`the theme command exited with code ${run.status}`);
  if (run.stdout.trim() !== (await read('report.txt')).trim()) {
    throw new Error(
      'the theme command printed another report than the guide shows (site/brand-guide/report.txt)'
    );
  }

  onStep('guide-edits');
  await writeFile(join(projectDir, 'src/brand-card.ts'), await read('brand-card.ts'), 'utf8');
  const themeSwitch = "import './theme-switch';\n";
  await editProject(
    projectDir,
    'src/app.ts',
    themeSwitch,
    `${themeSwitch}${await read('app-import.ts')}`
  );
  const css = await readFile(join(projectDir, 'src/app.css'), 'utf8');
  await writeFile(join(projectDir, 'src/app.css'), `${css}${await read('brand-card.css')}`, 'utf8');
  await editProject(
    projectDir,
    'index.html',
    '<html lang="en">',
    (await read('html-tag.html')).trim()
  );
  const page = '<div id="page"></div>';
  await editProject(projectDir, 'index.html', page, `${page}\n${await read('brand-card.html')}`);

  onStep('guide-verify');
  console.log('\n[guide-verify] pnpm run verify');
  runInherit('pnpm', ['run', 'verify'], projectDir);

  onStep('guide-build');
  console.log('\n[guide-build] pnpm run build');
  runInherit('pnpm', ['run', 'build'], projectDir);

  onStep('guide-preview');
  const { color, font, radius } = JSON.parse(brandFile);
  const brand = {
    accent: color.brand.primary.$value,
    font: font.body.$value[0],
    radius: radius.control.$value.value,
  };
  await bootCheck(projectDir, 'preview', (url) => checkBrandedApp(url, brand));
}

/** What is checked on one of the two projects only. */
const PROJECTS = {
  app: {
    minimal: false,
    seeds: [],
    preview: (url) => checkScaffoldApp(url),
    dev: (url) => checkScaffoldApp(url, { quick: true }),
    then: brandGuide,
  },
  minimal: {
    minimal: true,
    seeds: VERIFY_SEEDS,
    preview: (url) => checkScaffoldPolicy(url),
    dev: async (url, projectDir, onStep) => {
      onStep('hmr-browser');
      console.log(`\n[hmr-browser] ${url}: edit src/hello-counter.ts in a headless browser`);
      await hmrBrowserCheck(projectDir, url);
    },
  },
};

/** Installs, checks, builds and runs one scaffolded project. `onStep` is told each step. */
async function checkProject(projectDir, project, onStep) {
  onStep('install');
  console.log('\n[install] pnpm install --prefer-offline (release-age cooldown from pin-tarballs)');
  runInherit('pnpm', ['--version'], projectDir);
  installInApp(projectDir, ['--prefer-offline']);

  onStep('strict-layout');
  await assertStrictLayout(projectDir);

  onStep('typecheck');
  console.log('\n[typecheck] pnpm run typecheck');
  runInherit('pnpm', ['run', 'typecheck'], projectDir);

  onStep('lint');
  console.log('\n[lint] pnpm run lint');
  runInherit('pnpm', ['run', 'lint'], projectDir);

  // After `lint` (which checks the shipped templates and finds nothing) and before `test`, which must
  // see the scaffold without the planted fixtures; templateDiagnosticsCheck removes them on the way
  // out. The fixtures are the code of the minimal project's README.
  if (project.minimal) {
    onStep('template-diagnostics');
    await templateDiagnosticsCheck(projectDir);
  }

  // After lint and before build-template. The sequence runs static and cheap checks first, then
  // behaviour, then the production artifact: `test` runs vitest against the scaffold's source,
  // so it needs no `dist/`, and a broken behavioural contract is worth reporting before paying
  // for a production build. It also keeps the two steps that consume `dist/` (build-template,
  // verify-no-hmr) adjacent.
  //
  // This step is the only gate that runs the template's suites (src/*.test.ts, the
  // *.a11y.test.ts files included). A devDependency that is installed but never run cannot be
  // told apart from one that does not work.
  onStep('test');
  console.log('\n[test] pnpm run test');
  runInherit('pnpm', ['run', 'test'], projectDir);

  // After `test`, on the scaffold exactly as shipped: the one-command ladder adopters run.
  onStep('verify');
  await verifyCheck(projectDir, project.seeds);

  onStep('build-template');
  console.log('\n[build-template] pnpm run build');
  runInherit('pnpm', ['run', 'build'], projectDir);

  onStep('verify-no-hmr');
  await verifyProductionBuildHasNoHmr(projectDir);

  onStep('preview');
  console.log('\n[preview] pnpm run preview --host --port 0');
  await bootCheck(projectDir, 'preview', project.preview);

  onStep('boot');
  console.log('\n[boot] pnpm run dev --host --port 0');
  await bootCheck(projectDir, 'dev', (url) => project.dev(url, projectDir, onStep));

  // Last, because it changes the project.
  await project.then?.(projectDir, onStep);
}

const SCRATCH_PREFIX = 'create-statebloom-smoke-';

async function main() {
  const names = process.argv.slice(2);
  const unknown = names.find((name) => !Object.hasOwn(PROJECTS, name));
  if (unknown !== undefined) {
    throw new Error(`unknown project "${unknown}"; name app or minimal, or neither for both`);
  }
  // Reclaim old preserved scratch dirs from earlier failed runs before creating this run's
  // own. See scratch-dir-retention.mjs for why this is count-based and scoped to this exact prefix.
  await sweepPreservedScratchDirs({ prefix: SCRATCH_PREFIX, root: tmpdir() });
  const scratchRoot = await mkdtemp(join(tmpdir(), SCRATCH_PREFIX));
  // Printed unconditionally, before anything can fail, so a broken run still says where to look.
  console.log(`[create-statebloom-smoke] scratch root: ${scratchRoot}`);

  const tarballDir = join(scratchRoot, 'tarballs');

  let failedStep = null;
  try {
    failedStep = 'build';
    await buildPackages();

    let tarballs;
    for (const name of names.length > 0 ? names : Object.keys(PROJECTS)) {
      console.log(`\n[create-statebloom-smoke] project: ${name}`);
      const project = PROJECTS[name];
      const projectDir = join(scratchRoot, name);
      const onStep = (step) => {
        failedStep = `${name}: ${step}`;
      };
      // pack, scaffold, pin-tarballs: the steps `pnpm create:local` runs for a reader.
      tarballs = await createLocalProject(projectDir, tarballDir, {
        minimal: project.minimal,
        onStep,
        tarballs,
      });
      await checkProject(projectDir, project, onStep);
    }
    failedStep = 'scaffold through a .bin symlink';
    await scaffoldViaBinSymlink(scratchRoot);

    failedStep = null;
    console.log(`\n[create-statebloom-smoke] all steps passed — cleaning up ${scratchRoot}`);
    await rm(scratchRoot, { recursive: true, force: true });

    console.log(
      JSON.stringify({
        verdict: 'ok',
        failedStep: null,
        scratchRoot: null,
        generatedAt: new Date().toISOString(),
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n[create-statebloom-smoke] FAILED at step "${failedStep}": ${message}`);
    console.error(
      `[create-statebloom-smoke] scratch directory preserved for post-mortem: ${scratchRoot}`
    );
    console.log(
      JSON.stringify({
        verdict: 'failed',
        failedStep,
        scratchRoot,
        error: message,
        generatedAt: new Date().toISOString(),
      })
    );
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[create-statebloom-smoke] unhandled error:', error);
  process.exitCode = 1;
});
