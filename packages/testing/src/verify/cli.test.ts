// How statebloom-verify locates and spawns each tool of the ladder. Every fixture is a small
// node_modules tree inside a temp directory whose path holds spaces and cmd.exe metacharacters, so
// a plan that let the root reach a shell would split or reinterpret it.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runVerify, spawnPlan } from './cli.js';
import type { VerifyDocument } from './report.js';

/** A path segment cmd.exe would split on (space) or reinterpret (`&`, `%`, `^`, `(`, `)`). */
const HOSTILE = 'Jane Doe & 100% ^(x)';

/** The tools the ladder spawns, by bin name. */
const LADDER_TOOLS = [
  'tsc',
  'statebloom-template-check',
  'oxlint',
  'ast-grep',
  'vitest',
  'statebloom-help',
];

const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]);

let tmp: string;
let root: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'sb-verify-'));
  root = join(tmp, HOSTILE, 'app');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'package.json'), '{"name":"app","private":true}');
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** Writes `files` (relative to the package directory) and a package.json holding `manifest`. */
function installPackage(
  dir: string,
  manifest: Record<string, unknown>,
  files: Readonly<Record<string, string | Buffer>>
): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return realpathSync(dir);
}

const NODE_SCRIPT = '#!/usr/bin/env node\n';

/** Installs every tool the ladder spawns, in the layouts their real packages use. */
function installLadder(): void {
  const modules = join(root, 'node_modules');
  installPackage(
    join(modules, 'typescript'),
    { name: 'typescript', bin: { tsc: './bin/tsc', tsserver: './bin/tsserver' } },
    { 'bin/tsc': NODE_SCRIPT, 'bin/tsserver': NODE_SCRIPT }
  );
  installPackage(
    join(modules, '@statebloom', 'template-check'),
    {
      name: '@statebloom/template-check',
      bin: { 'statebloom-template-check': './bin/statebloom-template-check.mjs' },
    },
    { 'bin/statebloom-template-check.mjs': NODE_SCRIPT }
  );
  installPackage(
    join(modules, 'oxlint'),
    { name: 'oxlint', bin: { oxlint: 'bin/oxlint' }, exports: { '.': './dist/index.js' } },
    { 'bin/oxlint': NODE_SCRIPT }
  );
  installPackage(
    join(modules, '@ast-grep', 'cli'),
    { name: '@ast-grep/cli', bin: { sg: 'sg', 'ast-grep': 'ast-grep' } },
    { 'ast-grep': NODE_SCRIPT, sg: NODE_SCRIPT }
  );
  installPackage(
    join(modules, 'vitest'),
    { name: 'vitest', bin: { vitest: './vitest.mjs' }, exports: { '.': './index.js' } },
    { 'vitest.mjs': NODE_SCRIPT }
  );
  installPackage(
    join(modules, '@statebloom', 'view'),
    {
      name: '@statebloom/view',
      bin: { 'statebloom-help': './bin/statebloom-help.mjs' },
      exports: { '.': './dist/index.js' },
    },
    { 'bin/statebloom-help.mjs': NODE_SCRIPT }
  );
}

describe('spawnPlan', () => {
  it('builds a spawn plan that survives a root containing spaces on win32', () => {
    installLadder();
    const plan = spawnPlan(root, 'tsc', ['--noEmit'], 'win32');
    expect(plan).toEqual({
      command: process.execPath,
      args: [join(realpathSync(root), 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit'],
      shell: false,
    });
    expect(plan?.args[0]).toMatch(/typescript[\\/]bin[\\/]tsc$/);
  });

  it('never interpolates root into a shell string', () => {
    installLadder();
    const args = ['--root', root, '--config', join(root, 'x.config.ts')];
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      for (const name of LADDER_TOOLS) {
        const plan = spawnPlan(root, name, args, platform);
        expect(plan, `${name} on ${platform}`).toBeDefined();
        expect(plan?.shell).toBe(false);
        expect(plan?.command).toBe(process.execPath);
        // The root reaches the tool only as whole argv elements: the entry file and the
        // caller's arguments, each passed through unchanged.
        expect(plan?.args.slice(1)).toEqual(args);
        expect(plan?.args[0]).not.toMatch(/\.(cmd|bat)$/i);
      }
    }
  });

  it('hands a root holding spaces and cmd metacharacters to the tool as one argument', () => {
    installPackage(
      join(root, 'node_modules', 'echo-args'),
      { name: 'echo-args', bin: { 'echo-args': './echo.cjs' } },
      { 'echo.cjs': 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n' }
    );
    const args = [root, '%PATH%', 'a&b', '"quoted"', 'trailing\\'];
    const plan = spawnPlan(root, 'echo-args', args, process.platform);
    if (plan === undefined) throw new Error('echo-args was not resolved');
    const result = spawnSync(plan.command, plan.args, {
      cwd: root,
      encoding: 'utf8',
      shell: plan.shell,
    });
    expect(result.error).toBeUndefined();
    expect(JSON.parse(result.stdout)).toEqual(args);
  });

  it('resolves a bin given as a string', () => {
    const dir = installPackage(
      join(root, 'node_modules', 'some-linter'),
      { name: 'some-linter', bin: 'cli.js' },
      { 'cli.js': NODE_SCRIPT }
    );
    expect(spawnPlan(root, 'some-linter', ['src'], 'linux')).toEqual({
      command: process.execPath,
      args: [join(dir, 'cli.js'), 'src'],
      shell: false,
    });
  });

  it('resolves the named entry of a bin given as an object', () => {
    const dir = installPackage(
      join(root, 'node_modules', 'typescript'),
      { name: 'typescript', bin: { tsserver: './bin/tsserver', tsc: './bin/tsc' } },
      { 'bin/tsc': NODE_SCRIPT, 'bin/tsserver': NODE_SCRIPT }
    );
    expect(spawnPlan(root, 'tsc', [], 'linux')?.args).toEqual([join(dir, 'bin', 'tsc')]);
  });

  it('finds a package whose exports map hides its package.json', () => {
    const dir = installPackage(
      join(root, 'node_modules', '@statebloom', 'view'),
      {
        name: '@statebloom/view',
        bin: { 'statebloom-help': './bin/statebloom-help.mjs' },
        exports: { '.': './dist/index.js' },
      },
      { 'bin/statebloom-help.mjs': NODE_SCRIPT }
    );
    expect(spawnPlan(root, 'statebloom-help', ['SB203'], 'win32')).toEqual({
      command: process.execPath,
      args: [join(dir, 'bin', 'statebloom-help.mjs'), 'SB203'],
      shell: false,
    });
  });

  it('follows the symlinks of a pnpm layout to the real entry', () => {
    const store = join(root, 'node_modules', '.pnpm', 'vitest@5.1.2', 'node_modules', 'vitest');
    const dir = installPackage(
      store,
      { name: 'vitest', bin: { vitest: './vitest.mjs' }, exports: { '.': './index.js' } },
      { 'vitest.mjs': NODE_SCRIPT }
    );
    symlinkSync(store, join(root, 'node_modules', 'vitest'), 'dir');
    mkdirSync(join(root, 'node_modules', '.bin'));
    symlinkSync(join(store, 'vitest.mjs'), join(root, 'node_modules', '.bin', 'vitest'));
    expect(spawnPlan(root, 'vitest', ['run'], 'linux')).toEqual({
      command: process.execPath,
      args: [join(dir, 'vitest.mjs'), 'run'],
      shell: false,
    });
  });

  describe('@ast-grep/cli', () => {
    const astGrep = (files: Readonly<Record<string, string | Buffer>>): string =>
      installPackage(
        join(root, 'node_modules', '@ast-grep', 'cli'),
        { name: '@ast-grep/cli', bin: { sg: 'sg', 'ast-grep': 'ast-grep' } },
        files
      );

    it('runs the native binary its postinstall copied over the bin, without node or a shell', () => {
      const dir = astGrep({ 'ast-grep': ELF, sg: ELF });
      expect(spawnPlan(root, 'ast-grep', ['scan', 'src'], 'linux')).toEqual({
        command: join(dir, 'ast-grep'),
        args: ['scan', 'src'],
        shell: false,
      });
    });

    it.each([
      ['Mach-O 64-bit', [0xcf, 0xfa, 0xed, 0xfe]],
      ['Mach-O universal', [0xca, 0xfe, 0xba, 0xbe]],
    ])('recognises a %s binary as native', (_kind, magic) => {
      const dir = astGrep({ 'ast-grep': Buffer.from([...magic, 0, 0]) });
      expect(spawnPlan(root, 'ast-grep', [], 'darwin')?.command).toBe(join(dir, 'ast-grep'));
    });

    it('runs ast-grep.exe on win32, where the postinstall keeps the JS shim beside it', () => {
      const dir = astGrep({
        'ast-grep': NODE_SCRIPT,
        'ast-grep.exe': Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
      });
      expect(spawnPlan(root, 'ast-grep', ['scan'], 'win32')).toEqual({
        command: join(dir, 'ast-grep.exe'),
        args: ['scan'],
        shell: false,
      });
    });

    it('runs the JS shim through node when no native binary was installed', () => {
      const dir = astGrep({ 'ast-grep': NODE_SCRIPT });
      for (const platform of ['win32', 'linux'] as const) {
        expect(spawnPlan(root, 'ast-grep', ['scan'], platform)).toEqual({
          command: process.execPath,
          args: [join(dir, 'ast-grep'), 'scan'],
          shell: false,
        });
      }
    });
  });

  describe('a tool that is not installed', () => {
    it('has no plan', () => {
      // An installed package without the bin is as absent as no package.
      installPackage(join(root, 'node_modules', 'oxlint'), { name: 'oxlint' }, {});
      for (const platform of ['win32', 'linux'] as const) {
        expect(spawnPlan(root, 'tsc', [], platform)).toBeUndefined();
        expect(spawnPlan(root, 'oxlint', [], platform)).toBeUndefined();
      }
    });

    it('is reported under "Not exercised" with the install that enables it', async () => {
      // NODE_PATH and the global folders (which pnpm's bin shim points at its own store) must
      // not stand in for the app's node_modules.
      const out: string[] = [];
      const io = { err: () => {}, out: (line: string) => out.push(line) };
      const code = await runVerify({ browser: false, root }, io);
      expect(code).toBe(0);
      expect(out).toEqual(
        expect.arrayContaining([
          '  - typecheck: TypeScript is not installed (npm install -D typescript)',
          '  - template: @statebloom/template-check is not installed, so html`...` templates were not type-checked (npm install -D @statebloom/template-check @ast-grep/cli typescript)',
          '  - lint: neither oxlint nor ast-grep with an sgconfig.yml is installed (npm install -D oxlint @statebloom/lint-preset @ast-grep/cli)',
          '  - boot: the app was not started in a DOM: it needs vitest and happy-dom (npm install -D vitest happy-dom)',
        ])
      );
    });
  });
});

/**
 * Runs `body` with `NODE_PATH` set to `dir`. Node reads `NODE_PATH` once at start-up, so the
 * module paths are rebuilt for the duration and restored afterwards: the setting never outlives
 * the call or reaches another test.
 */
async function withNodePath<T>(dir: string, body: () => Promise<T>): Promise<T> {
  const module_ = createRequire(import.meta.url)('node:module') as { _initPaths(): void };
  const before = process.env.NODE_PATH;
  process.env.NODE_PATH = dir;
  module_._initPaths();
  try {
    return await body();
  } finally {
    if (before === undefined) delete process.env.NODE_PATH;
    else process.env.NODE_PATH = before;
    module_._initPaths();
  }
}

async function verifyOutput(target: string, browser: boolean): Promise<string> {
  const out: string[] = [];
  const io = { err: () => {}, out: (line: string) => out.push(line) };
  await runVerify({ browser, root: target }, io);
  return out.join('\n');
}

/** A project whose path needs no escaping, for the rungs that `import()` a file URL of the app. */
function plainApp(dir: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"name":"app","private":true}');
  return dir;
}

const BOOT_NEEDS_DOM = 'boot: the app was not started in a DOM';
const FAKE_FILES = { 'index.js': 'module.exports = {};\n' };
const FAKE_VITEST = {
  name: 'vitest',
  bin: { vitest: './vitest.mjs' },
  exports: { '.': './index.js' },
};

describe("resolving the app's own packages", () => {
  let outside: string;

  beforeEach(() => {
    // A directory only `NODE_PATH` reaches, holding copies of every package a lookup asks for.
    outside = join(tmp, 'outside');
    for (const name of ['happy-dom', 'jsdom', 'playwright', '@playwright/test', 'vite']) {
      installPackage(join(outside, name), { name, main: 'index.js' }, FAKE_FILES);
    }
  });

  describe('through NODE_PATH', () => {
    it('does not offer a DOM environment the app never installed', async () => {
      installPackage(join(root, 'node_modules', 'vitest'), FAKE_VITEST, {
        'vitest.mjs': NODE_SCRIPT,
      });
      const output = await withNodePath(outside, () => verifyOutput(root, false));
      expect(output).toContain(BOOT_NEEDS_DOM);
    });

    it('does not offer Playwright or Vite to the browser rung', async () => {
      const output = await withNodePath(outside, () => verifyOutput(root, true));
      expect(output).toContain('--browser needs Playwright, and it is not installed.');
    });

    it('does not offer Vite when only Playwright is installed', async () => {
      const app = plainApp(join(tmp, 'plain'));
      installPackage(join(app, 'node_modules', 'playwright'), { name: 'playwright' }, FAKE_FILES);
      const output = await withNodePath(outside, () => verifyOutput(app, true));
      expect(output).toContain('--browser needs Vite, and it is not installed.');
    });
  });

  describe('the environment of a spawned tool', () => {
    // A `tsc` that records which `NODE_PATH`-like variables and which marker it was started with.
    const RECORD_ENV = [
      NODE_SCRIPT,
      "const { writeFileSync } = require('node:fs');",
      'const nodePath = Object.keys(process.env).filter((key) => /^node_path$/i.test(key));',
      "writeFileSync('seen-env.json', JSON.stringify({ nodePath, marker: process.env.STATEBLOOM_VERIFY_MARKER ?? null }));",
      "console.log('{}'); // what `tsc --showConfig` prints for an empty config",
      '',
    ].join('\n');

    it('has no NODE_PATH even when the parent has one, and keeps the rest of the environment', async () => {
      installPackage(
        join(root, 'node_modules', 'typescript'),
        { name: 'typescript', bin: { tsc: './bin/tsc' } },
        { 'bin/tsc': RECORD_ENV }
      );
      const saved = {
        marker: process.env.STATEBLOOM_VERIFY_MARKER,
        nodePath: process.env.NODE_PATH,
      };
      process.env.STATEBLOOM_VERIFY_MARKER = 'kept';
      process.env.NODE_PATH = join(tmp, 'outside');
      try {
        await verifyOutput(root, false);
      } finally {
        if (saved.marker === undefined) delete process.env.STATEBLOOM_VERIFY_MARKER;
        else process.env.STATEBLOOM_VERIFY_MARKER = saved.marker;
        if (saved.nodePath === undefined) delete process.env.NODE_PATH;
        else process.env.NODE_PATH = saved.nodePath;
      }
      const seen = JSON.parse(readFileSync(join(root, 'seen-env.json'), 'utf8')) as {
        marker: string | null;
        nodePath: string[];
      };
      expect(seen).toEqual({ marker: 'kept', nodePath: [] });
    });
  });

  describe('the bin started with NODE_PATH', () => {
    const BIN = fileURLToPath(new URL('../../bin/statebloom-verify.mjs', import.meta.url));

    // Not written inline in the source below: check:imports would read it as this package's import.
    const OUTSIDE_ONLY = 'sb-outside-only';
    // A Playwright that records whether a bare require of its own reaches a `NODE_PATH` folder.
    const PROBING_PLAYWRIGHT = [
      "const { writeFileSync } = require('node:fs');",
      'let reached = true;',
      `try { require(${JSON.stringify(OUTSIDE_ONLY)}); } catch { reached = false; }`,
      "writeFileSync('reached-outside.json', JSON.stringify(reached));",
      '',
    ].join('\n');

    it('loads no module from it, and reports and exits as without it', () => {
      installPackage(join(outside, OUTSIDE_ONLY), { name: OUTSIDE_ONLY }, FAKE_FILES);
      const app = plainApp(join(tmp, 'plain'));
      installPackage(
        join(app, 'node_modules', 'playwright'),
        { name: 'playwright' },
        { 'index.js': PROBING_PLAYWRIGHT }
      );
      installPackage(join(app, 'node_modules', 'vite'), { name: 'vite' }, FAKE_FILES);
      const run = (nodePath: string | undefined) => {
        const env = { ...process.env };
        delete env.NODE_PATH;
        if (nodePath !== undefined) env.NODE_PATH = nodePath;
        const { status, stdout, stderr } = spawnSync(process.execPath, [BIN, '--browser'], {
          cwd: app,
          env,
          encoding: 'utf8',
        });
        const reached: unknown = JSON.parse(
          readFileSync(join(app, 'reached-outside.json'), 'utf8')
        );
        return { status, stdout, stderr, reached };
      };

      const without = run(undefined);
      expect(without).toMatchObject({ status: 1, reached: false });
      expect(run(outside)).toEqual(without);
    });
  });

  describe('a package the app installed', () => {
    const bootSkipped = async (target: string): Promise<boolean> =>
      (await verifyOutput(target, false)).includes(BOOT_NEEDS_DOM);

    it('is found in its own node_modules', async () => {
      installPackage(join(root, 'node_modules', 'vitest'), FAKE_VITEST, {
        'vitest.mjs': NODE_SCRIPT,
      });
      installPackage(join(root, 'node_modules', 'happy-dom'), { name: 'happy-dom' }, FAKE_FILES);
      expect(await bootSkipped(root)).toBe(false);
    });

    it('is found when a workspace package depends on one hoisted to the workspace root', async () => {
      const workspace = join(tmp, 'workspace');
      const app = plainApp(join(workspace, 'packages', 'app'));
      installPackage(join(workspace, 'node_modules', 'vitest'), FAKE_VITEST, {
        'vitest.mjs': NODE_SCRIPT,
      });
      installPackage(join(workspace, 'node_modules', 'jsdom'), { name: 'jsdom' }, FAKE_FILES);
      expect(await bootSkipped(app)).toBe(false);
    });

    it('is found through a symlinked node_modules entry as pnpm creates', async () => {
      installPackage(join(root, 'node_modules', 'vitest'), FAKE_VITEST, {
        'vitest.mjs': NODE_SCRIPT,
      });
      const store = join(
        root,
        'node_modules',
        '.pnpm',
        'happy-dom@1.0.0',
        'node_modules',
        'happy-dom'
      );
      installPackage(store, { name: 'happy-dom' }, FAKE_FILES);
      symlinkSync(store, join(root, 'node_modules', 'happy-dom'), 'dir');
      expect(await bootSkipped(root)).toBe(false);
    });

    it("is the app's Playwright that the browser rung loads, hoisted or not", async () => {
      const workspace = join(tmp, 'workspace');
      const app = plainApp(join(workspace, 'packages', 'app'));
      installPackage(
        join(workspace, 'node_modules', 'playwright'),
        { name: 'playwright' },
        FAKE_FILES
      );
      installPackage(
        join(app, 'node_modules', 'vite'),
        { name: 'vite', main: 'index.js' },
        FAKE_FILES
      );
      expect(await verifyOutput(app, true)).toContain('exports no chromium');
    });
  });
});

/** Puts the repository's own copy of package `name` into the app at `target`. */
function linkInstalled(target: string, name: string): void {
  const link = join(target, 'node_modules', name);
  mkdirSync(dirname(link), { recursive: true });
  // The package's own devDependencies, else the repository root's.
  const [own, hoisted] = ['../../node_modules/', '../../../../node_modules/'].map((dir) =>
    fileURLToPath(new URL(`${dir}${name}`, import.meta.url))
  ) as [string, string];
  symlinkSync(realpathSync(existsSync(own) ? own : hoisted), link, 'dir');
}

describe('the lint rung over ast-grep', () => {
  const lintApp = (ruleDirs: string): string => {
    const app = plainApp(join(tmp, 'plain'));
    linkInstalled(app, '@ast-grep/cli');
    writeFileSync(join(app, 'sgconfig.yml'), ruleDirs);
    return app;
  };

  it('fails when ast-grep cannot read its rule directory', async () => {
    const app = lintApp('ruleDirs:\n  - node_modules/@statebloom/lint-preset/rules\n');
    mkdirSync(join(app, 'src'));
    writeFileSync(join(app, 'src', 'a.ts'), 'export const a = 1;\n');
    const out: string[] = [];
    const io = { err: () => {}, out: (line: string) => out.push(line) };
    expect(await runVerify({ browser: false, root: app }, io)).toBe(1);
    expect(out.join('\n')).toContain('  FAIL  lint');
  });

  it('does not pass over an app that has no src directory', async () => {
    const output = await verifyOutput(lintApp('ruleDirs: []\n'), false);
    expect(output).toContain('  skip  lint\n');
    expect(output).toContain('ast-grep rules did not run, there is no src directory');
  });
});

describe('a check that did not run', () => {
  it('leaves the a11y rung skipped when neither a scan nor a test ran', async () => {
    const output = await verifyOutput(root, false);
    expect(output).toContain('  skip  a11y\n');
    expect(output).toContain('a11y: the page was not scanned, because it was not booted');
  });

  /** An app whose Playwright loads pages without a Tab stop, and whose router has `routes`. */
  function browserApp(routes: readonly string[] = []): string {
    const app = plainApp(join(tmp, 'plain'));
    installPackage(
      join(app, 'node_modules', 'playwright'),
      { name: 'playwright', main: 'index.js' },
      {
        'index.js': `const { appendFileSync } = require('node:fs');
const page = {
  close: async () => {},
  evaluate: async (code) =>
    code.includes('devSnapshot') ? { version: 1 } :
    code.includes('route-tables') ? ${JSON.stringify(routes)} : { previousIndicator: null, repeatOf: -1, stop: null },
  goto: async (url) => appendFileSync(${JSON.stringify(join(app, 'visited.txt'))}, url + '\\n'),
  keyboard: { press: async () => {} },
  on() {},
  route: async () => {},
  waitForTimeout: async () => {},
};
exports.chromium = { launch: async () => ({ newPage: async () => page, close: async () => {} }) };\n`,
      }
    );
    installPackage(
      join(app, 'node_modules', 'vite'),
      { name: 'vite', main: 'index.js' },
      {
        'index.js': `exports.createServer = async () => ({
  listen: async () => {},
  resolvedUrls: { local: ['http://127.0.0.1:1/'] },
  close: async () => {},
});\n`,
      }
    );
    return app;
  }

  it('puts the snapshot of the page into the JSON of a browser run, when the app has it', async () => {
    const app = browserApp();
    const snapshotOf = async (json: boolean): Promise<unknown> => {
      const lines: string[] = [];
      const io = { err: () => {}, out: (line: string) => lines.push(line) };
      await runVerify({ browser: true, json, root: app }, io);
      return json ? (JSON.parse(lines.join('\n')) as { snapshot?: unknown }).snapshot : lines;
    };
    expect(await snapshotOf(true)).toBeUndefined();
    installPackage(
      join(app, 'node_modules/@statebloom/view'),
      { name: '@statebloom/view', exports: { './dev': './dev.js' } },
      { 'dev.js': '' }
    );
    expect(await snapshotOf(true)).toEqual({ version: 1 });
    expect(await snapshotOf(false)).not.toContain('snapshot');
  });

  it('lists the missing axe scan of the browser rung', async () => {
    const output = await verifyOutput(browserApp(), true);
    expect(output).toContain('  pass  browser');
    expect(output).toContain('browser: axe-core is not installed, so the page was not scanned');
  });

  it('visits the pages of the route table, and names the ones it cannot', async () => {
    const app = browserApp(['/', '/summary', '/tasks/:id']);
    const output = await verifyOutput(app, true);
    const visited = new Set(readFileSync(join(app, 'visited.txt'), 'utf8').trim().split('\n'));
    expect([...visited]).toEqual(['http://127.0.0.1:1/', 'http://127.0.0.1:1/summary']);
    expect(output).toContain('note: /summary: Tab reaches nothing on this page');
    expect(output).toContain('browser: /tasks/:id not visited');
    expect(output).toContain('a11y: views and states that the visited pages show only later');
  });

  it('type-checks the projects a solution tsconfig.json only references', async () => {
    const app = plainApp(join(tmp, 'plain'));
    linkInstalled(app, 'typescript');
    writeFileSync(
      join(app, 'tsconfig.json'),
      '{"files":[],"references":[{"path":"./tsconfig.app.json"}]}'
    );
    writeFileSync(
      join(app, 'tsconfig.app.json'),
      '{"compilerOptions":{"noEmit":true,"strict":true,"types":[]},"include":["src"]}'
    );
    mkdirSync(join(app, 'src'));
    writeFileSync(join(app, 'src', 'a.ts'), "export const n: number = 'x';\n");
    const output = await verifyOutput(app, false);
    expect(output).toContain('  FAIL  typecheck  1 problem  (npx --no -- tsc -b --noEmit)');
    expect(output).toContain('src/a.ts:1  TS2322');
  });
});

describe('a tool that never exits', () => {
  /** Records its pid and that of a child of its own, then spins without reading any signal. */
  const HANG = `${NODE_SCRIPT}
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
writeFileSync('pids.json', JSON.stringify([process.pid, child.pid]));
for (;;) {}
`;

  const isAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  // A real child and a real deadline: fake timers cannot make another process run out of time.
  async function verifyWithTimeout(app: string): Promise<{ code: number; output: string }> {
    const out: string[] = [];
    const io = { err: () => {}, out: (line: string) => out.push(line) };
    const code = await runVerify({ browser: false, root: app, timeoutMs: 1500 }, io);
    return { code, output: out.join('\n') };
  }

  async function expectAllGone(app: string): Promise<void> {
    const pids = JSON.parse(readFileSync(join(app, 'pids.json'), 'utf8')) as number[];
    try {
      await expect.poll(() => pids.filter(isAlive)).toEqual([]);
    } finally {
      for (const pid of pids.filter(isAlive)) process.kill(pid, 'SIGKILL');
    }
  }

  it('fails the running rung and is killed with its children', async () => {
    installPackage(
      join(root, 'node_modules', 'typescript'),
      { name: 'typescript', bin: { tsc: './tsc.cjs' } },
      { 'tsc.cjs': HANG }
    );
    const { code, output } = await verifyWithTimeout(root);
    expect(code).toBe(1);
    expect(output).toContain('  FAIL  typecheck');
    expect(output).toContain('tsc timed out after 1.5 s and was killed');
    await expectAllGone(root);
  }, 10_000);

  it('fails the boot rung when the app never finishes starting', async () => {
    installPackage(join(root, 'node_modules', 'vitest'), FAKE_VITEST, { 'vitest.mjs': '' });
    writeFileSync(
      join(root, 'node_modules', 'vitest', 'vitest.mjs'),
      `${NODE_SCRIPT}import { writeFileSync } from 'node:fs';
writeFileSync('pids.json', JSON.stringify([process.pid]));
while (true) {}
`
    );
    installPackage(join(root, 'node_modules', 'happy-dom'), { name: 'happy-dom' }, FAKE_FILES);
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
    const { code, output } = await verifyWithTimeout(root);
    expect(code).toBe(1);
    expect(output).toContain('  FAIL  boot');
    expect(output).toContain('the boot run timed out after 1.5 s and was killed');
    await expectAllGone(root);
  }, 10_000);

  it('fails the browser rung when the page never answers', async () => {
    const app = plainApp(join(tmp, 'plain'));
    installPackage(
      join(app, 'node_modules', 'playwright'),
      { name: 'playwright', main: 'index.js' },
      {
        'index.js': `const page = { on() {}, goto: () => new Promise(() => {}) };
exports.chromium = { launch: async () => ({ newPage: async () => page, close: async () => {} }) };\n`,
      }
    );
    installPackage(
      join(app, 'node_modules', 'vite'),
      { name: 'vite', main: 'index.js' },
      {
        'index.js': `exports.createServer = async () => ({
  listen: async () => {},
  resolvedUrls: { local: ['http://127.0.0.1:1/'] },
  close: async () => {},
});\n`,
      }
    );
    const out: string[] = [];
    const io = { err: () => {}, out: (line: string) => out.push(line) };
    expect(await runVerify({ browser: true, root: app, timeoutMs: 100 }, io)).toBe(1);
    expect(out.join('\n')).toContain('the page check timed out after 0.1 s');
  });
});

describe('the boot rung over a real DOM', () => {
  const bootApp = (appModule: string): string => {
    const app = plainApp(join(tmp, 'plain'));
    linkInstalled(app, 'vitest');
    linkInstalled(app, 'happy-dom');
    writeFileSync(
      join(app, 'index.html'),
      `<!doctype html><html lang="en"><head><title>t</title>
<script type="module" src="https://cdn.example.com/widget.js"></script>
<script type="module" src="//cdn.example.com/relative.js"></script>
<script src="https://cdn.example.com/classic.js"></script>
</head><body><main><h1>App</h1></main><script type="module" src="/src/app.js"></script></body></html>`
    );
    mkdirSync(join(app, 'src'));
    writeFileSync(join(app, 'src', 'app.js'), appModule);
    return app;
  };

  it("does not load another origin's scripts, module or classic", async () => {
    const output = await verifyOutput(bootApp('export {};\n'), false);
    expect(output).toContain('  pass  boot');
    for (const src of [
      'https://cdn.example.com/widget.js',
      '//cdn.example.com/relative.js',
      'https://cdn.example.com/classic.js',
    ]) {
      expect(output).toContain(`boot: ${src} was not loaded`);
    }
  }, 30_000);

  it("still imports the app's own module and fails on what it throws", async () => {
    const output = await verifyOutput(bootApp("throw new Error('broken app');\n"), false);
    expect(output).toContain('  FAIL  boot');
    expect(output).toContain('loading /src/app.js threw: Error: broken app');
  }, 30_000);
});

describe('the commands the report prints', () => {
  /** A line that tells the reader to run `npx` without `--no`, which would fetch from the registry. */
  const BARE_NPX = /\bnpx (?!--no )/;

  function expectNoBareNpx(output: string): void {
    for (const line of output.split('\n')) expect(line).not.toMatch(BARE_NPX);
  }

  const FAKE_BIN = (body: string): string => `${NODE_SCRIPT}${body}\n`;
  const CLEAN_BOOT_REPORT = JSON.stringify({
    axe: true,
    console: [],
    contrastUnchecked: false,
    loadErrors: [],
    runtimeErrors: [],
    skippedScripts: [],
    unregistered: [],
    violations: [],
  });

  /** An app with every tool installed as a script that passes, except the ones `bins` replaces. */
  function installPassingApp(bins: Readonly<Record<string, string>> = {}): void {
    installLadder();
    const modules = join(root, 'node_modules');
    const scripts: Record<string, string> = {
      // `--showConfig` prints a JSON object.
      'typescript/bin/tsc': "console.log('{}');",
      '@statebloom/template-check/bin/statebloom-template-check.mjs': '',
      'oxlint/bin/oxlint': '',
      '@ast-grep/cli/ast-grep': "console.log('[]');",
      // The boot run gets the report path in its environment; the a11y run does not and fails.
      'vitest/vitest.mjs': `import { writeFileSync } from 'node:fs';
const report = process.env.STATEBLOOM_VERIFY_REPORT;
if (report) writeFileSync(report, '${CLEAN_BOOT_REPORT}');
else { console.log(' FAIL  src/menu.a11y.test.ts'); process.exit(1); }`,
      ...bins,
    };
    for (const [file, body] of Object.entries(scripts)) {
      writeFileSync(join(modules, file), FAKE_BIN(body));
    }
    installPackage(join(modules, 'happy-dom'), { name: 'happy-dom' }, FAKE_FILES);
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
    writeFileSync(join(root, 'sgconfig.yml'), 'ruleDirs: []\n');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'menu.a11y.test.ts'), '');
  }

  describe('with --json', () => {
    const BIN = fileURLToPath(new URL('../../bin/statebloom-verify.mjs', import.meta.url));
    const verify = (...args: string[]) => {
      const { status, stdout } = spawnSync(process.execPath, [BIN, ...args], {
        cwd: root,
        encoding: 'utf8',
      });
      return { status, stdout };
    };
    const json = (...args: string[]) => {
      const { status, stdout } = verify('--json', ...args);
      // Fails when anything but the document reached stdout.
      return { document: JSON.parse(stdout) as VerifyDocument, status };
    };
    const PASSING_TESTS = `import { writeFileSync } from 'node:fs';
const report = process.env.STATEBLOOM_VERIFY_REPORT;
if (report) writeFileSync(report, '${CLEAN_BOOT_REPORT}');`;
    const SCAN = JSON.stringify([
      {
        file: 'src/a.ts',
        message: '[SB201] Bare signal.',
        range: { start: { line: 2, column: 4 } },
        ruleId: 'bare-signal-read',
        severity: 'error',
      },
    ]);
    const TEMPLATE_CHECK = JSON.stringify({
      version: 1,
      ok: false,
      files: 1,
      templates: 1,
      findings: [
        {
          code: 'SB201',
          column: 5,
          file: 'src/a.ts',
          fix: 'Call it.',
          line: 3,
          message: '[SB201] Bare signal.',
          rule: 'bare-signal-read',
        },
      ],
    });
    const BROKEN_BOOT = JSON.stringify({
      ...(JSON.parse(CLEAN_BOOT_REPORT) as object),
      unregistered: ['x-row'],
    });

    it('prints a passing run, with the hand checks', () => {
      installPassingApp({ 'vitest/vitest.mjs': PASSING_TESTS });
      const { document, status } = json();
      expect(status).toBe(0);
      expect(document).toMatchObject({ version: 1, ok: true });
      expect(document.steps.map((step) => [step.name, step.status])).toEqual([
        ['typecheck', 'pass'],
        ['template', 'pass'],
        ['lint', 'pass'],
        ['boot', 'pass'],
        ['a11y', 'pass'],
        ['browser', 'skipped'],
      ]);
      expect(document.handChecks).toHaveLength(5);
    });

    it.each<[string, Record<string, string>, object]>([
      [
        'typecheck',
        {
          'typescript/bin/tsc':
            "console.log('src/a.ts(1,14): error TS2322: Wrong type.'); process.exit(2);",
        },
        { code: 'TS2322', file: 'src/a.ts', line: 1, message: 'TS2322: Wrong type.' },
      ],
      [
        'template',
        {
          '@statebloom/template-check/bin/statebloom-template-check.mjs': `console.log(${JSON.stringify(TEMPLATE_CHECK)}); process.exit(1);`,
        },
        { code: 'SB201', file: 'src/a.ts', fix: 'Call it.', line: 3, rule: 'bare-signal-read' },
      ],
      [
        'lint',
        { '@ast-grep/cli/ast-grep': `console.log(${JSON.stringify(SCAN)}); process.exit(1);` },
        { code: 'SB201', file: 'src/a.ts', line: 3, message: '[SB201] Bare signal.' },
      ],
      [
        'boot',
        { 'vitest/vitest.mjs': PASSING_TESTS.replace(CLEAN_BOOT_REPORT, BROKEN_BOOT) },
        { code: 'SB101', selector: 'x-row' },
      ],
      ['a11y', {}, { message: expect.stringContaining('accessibility tests failed') }],
    ])('names the failing %s step, and exits as the text report does', (step, bins, finding) => {
      installPassingApp(bins);
      const { document, status } = json();
      expect(status).toBe(1);
      expect(verify().status).toBe(1);
      expect(document).toMatchObject({ ok: false, failedAt: step });
      const failed = document.steps.find((entry) => entry.status === 'fail');
      expect(failed?.name).toBe(step);
      expect(failed?.findings[0]).toMatchObject(finding);
      expect(failed?.findings[0]).not.toHaveProperty('toolFailed');
    });

    it('fails at the browser step, and says that the tool and not the app failed', () => {
      installPassingApp({ 'vitest/vitest.mjs': PASSING_TESTS });
      const { document, status } = json('--browser');
      expect(status).toBe(1);
      expect(document.failedAt).toBe('browser');
      expect(document.steps.at(-1)?.findings).toMatchObject([
        { message: expect.stringContaining('--browser needs Playwright'), toolFailed: true },
      ]);
    });

    it('marks a tool that crashed', () => {
      installPassingApp({ 'oxlint/bin/oxlint': "console.error('panic'); process.exit(101);" });
      expect(json().document.steps[2]?.findings).toMatchObject([
        { message: expect.stringContaining('panic'), toolFailed: true },
      ]);
    });

    it('keeps what the Vite config of the app prints out of stdout', () => {
      installPassingApp({ 'vitest/vitest.mjs': PASSING_TESTS });
      const modules = join(root, 'node_modules');
      installPackage(join(modules, 'playwright'), { name: 'playwright' }, FAKE_FILES);
      installPackage(
        join(modules, 'vite'),
        { name: 'vite' },
        { 'index.js': "console.log('a plugin');\n" }
      );
      expect(json('--browser').document.failedAt).toBe('browser');
    });
  });

  it('are never a bare npx, so a tool that is not installed is not fetched from the registry', async () => {
    installPassingApp();
    const output = await verifyOutput(root, false);
    expect(output).toContain('npx --no -- tsc --noEmit');
    expect(output).toContain('npx --no statebloom-template-check');
    expect(output).toContain('npx --no oxlint . && npx --no ast-grep scan src');
    expect(output).toContain('npx --no vitest run src/menu.a11y.test.ts');
    expectNoBareNpx(output);
  });

  it('are not printed for a rung skipped because its tool is not installed', async () => {
    const output = await verifyOutput(root, false);
    expect(output).toContain('  skip  typecheck\n');
    expect(output).toContain('  skip  lint\n');
    expect(output).not.toContain('npx --no tsc');
    expect(output).not.toContain('npx --no oxlint');
    expect(output).toContain('(needs @playwright/test and `npx --no playwright install chromium`)');
    expect(output).toContain('npx --no -- statebloom-verify --browser');
    expectNoBareNpx(output);
  });

  it("name the app's own oxlint in the fix for an oxlint failure with no findings", async () => {
    installPassingApp({ 'oxlint/bin/oxlint': 'process.exit(1);' });
    const output = await verifyOutput(root, false);
    expect(output).toContain('`npx --no oxlint .` reproduces it.');
    expectNoBareNpx(output);
  });

  it("name the app's own vitest in the fix for a failing accessibility test", async () => {
    installPassingApp();
    const output = await verifyOutput(root, false);
    expect(output).toContain('`npx --no vitest run src/menu.a11y.test.ts` shows the assertions.');
    expectNoBareNpx(output);
  });

  it("name the app's own playwright in the fixes for --browser", async () => {
    const missing = await verifyOutput(root, true);
    expect(missing).toContain('then npx --no playwright install chromium.');
    expectNoBareNpx(missing);

    const app = plainApp(join(tmp, 'plain'));
    installPackage(
      join(app, 'node_modules', 'playwright'),
      { name: 'playwright', main: 'index.js' },
      {
        'index.js':
          "exports.chromium = { launch: () => Promise.reject(new Error('no browser')) };\n",
      }
    );
    installPackage(
      join(app, 'node_modules', 'vite'),
      { name: 'vite', main: 'index.js' },
      {
        'index.js': `exports.createServer = async () => ({
  listen: async () => {},
  resolvedUrls: { local: ['http://127.0.0.1:1/'] },
  close: async () => {},
});\n`,
      }
    );
    const chromiumMissing = await verifyOutput(app, true);
    expect(chromiumMissing).toContain('npx --no playwright install chromium');
    expectNoBareNpx(chromiumMissing);
  });
});
