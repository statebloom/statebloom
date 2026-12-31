// `statebloom-verify`: one command that checks a StateBloom app the way its author would, rung by
// rung, and stops at the first rung that finds a problem:
//
//   typecheck  tsc --noEmit
//   template   statebloom-template-check (types inside html`...` templates, which tsc does not read)
//   lint       oxlint ., then ast-grep scan src (@statebloom/lint-preset's rules)
//   boot       index.html's scripts loaded into happy-dom (or jsdom) under the app's Vite
//              config: anything thrown, any coded diagnostic (`[SB203] ...`), any console.error,
//              any custom element in the page that nothing registered
//   a11y       axe-core over the booted page, then the app's own `*.a11y.test.*` files
//   browser    with --browser only: the dev server loaded in Chromium through Playwright, with the
//              same console checks and an axe scan that can judge colour contrast, on every page of the
//              app's route table, and there the Tab walk and the overlays (interaction.ts)
//
// Every tool is the app's own, resolved from its root, so the command adds no dependency to this
// package. A tool's entry comes from its package's `bin` and is started directly, never through a
// shell, so no path or argument is re-parsed. A rung whose tool is not installed is skipped and
// listed under "Not exercised" with the install that enables it. Coded diagnostics carry the
// rewrite `statebloom-help <code>` prints (from `@statebloom/view`, when installed). "Not exercised"
// also lists, on every run, the accessibility checks no rung makes (report.ts).
//
// A rung passes only when its tool ran to completion: a tool that is ended by a signal or outlives
// its time limit is killed with every process it started, and is a finding of the running rung.
//
// With --json, stdout has one JSON document (`toVerifyDocument` in report.ts) and nothing else; what the app's own
// Vite config prints goes to stderr. README.md, "JSON output".
//
// `bin/statebloom-verify.mjs` is the one caller. Exit: 0 every rung that ran passed, 1 a rung
// failed, 2 usage error.

import { spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ENV_DIR,
  ENV_ENVIRONMENT,
  ENV_REPORT,
  ENV_ROOT,
  HARNESS_CONFIG,
  HARNESS_CONFIG_SOURCE,
  HARNESS_DIR,
  HARNESS_REPORT,
  HARNESS_TEST,
  HARNESS_TEST_SOURCE,
} from './harness.js';
import { exercisePage, type InteractionPage } from './interaction.js';
import {
  axeFindings,
  bootFindings,
  consoleFindings,
  formatReport,
  parseAstGrepJson,
  parseOxlintUnix,
  handChecksAfter,
  parseTemplateJson,
  parseTscOutput,
  toVerifyDocument,
} from './report.js';
import { measureRenders, snapshotInPage } from './snapshot.js';
import type {
  AxeViolation,
  BootReport,
  ConsoleEntry,
  Finding,
  HelpLookup,
  RungName,
  RungResult,
} from './report.js';

/** Where the command writes. Injected so a caller can capture the output. */
export interface VerifyIo {
  err(line: string): void;
  out(line: string): void;
}

export interface VerifyOptions {
  readonly browser: boolean;
  /** Print the report as one JSON document. */
  readonly json?: boolean;
  readonly root: string;
  /** How long one tool, or the browser rung's page check, may run. Default: `TOOL_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
}

const USAGE = [
  'Usage: statebloom-verify [--browser] [--json] [--root <dir>]',
  '',
  'Checks a StateBloom app in order and stops at the first problem: typecheck, template',
  'diagnostics, lint, a DOM boot of index.html, accessibility, and with --browser a Chromium load',
  'of the dev server through Playwright. Each problem is printed with its fix; anything the app',
  'has no tool for is listed under "Not exercised", as are, on every run, the accessibility checks',
  "left to do by hand. Tools are looked up only in the app's own node_modules, from the app's",
  'directory up to the filesystem root; NODE_PATH and global folders are not searched, and the',
  'tools it starts get no NODE_PATH.',
  '',
  '--json prints the report as one JSON document on stdout. The exit status is the same.',
];

/** Long enough for a large app's slowest tool; only one that does not finish reaches it. */
const TOOL_TIMEOUT_MS = 5 * 60_000;

/** The most output kept from one tool. */
const MAX_OUTPUT = 64 * 1024 * 1024;

/** How long the browser rung lets the page run after `load` before reading its console. */
const BROWSER_SETTLE_MS = 500;

/** Parses argv; a string is a usage error. */
export function parseVerifyArgs(argv: readonly string[], cwd: string): VerifyOptions | string {
  let browser = false;
  let json = false;
  let root = cwd;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--browser') browser = true;
    else if (arg === '--json') json = true;
    else if (arg === '--root' && argv[index + 1] !== undefined)
      root = resolve(cwd, argv[++index] ?? '');
    else if (arg?.startsWith('--root=') === true) root = resolve(cwd, arg.slice('--root='.length));
    else return `statebloom-verify: unknown argument "${arg ?? ''}"`;
  }
  return { browser, ...(json ? { json } : {}), root };
}

/** The package that ships each tool the ladder runs, where it is not named after the tool. */
const TOOL_PACKAGES: Readonly<Record<string, string>> = {
  'ast-grep': '@ast-grep/cli',
  'statebloom-help': '@statebloom/view',
  'statebloom-template-check': '@statebloom/template-check',
  tsc: 'typescript',
};

/** Leading bytes of the executables a package can ship as a bin: ELF, Mach-O, PE. */
const NATIVE_MAGIC: ReadonlyArray<readonly number[]> = [
  [0x7f, 0x45, 0x4c, 0x46],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe],
  [0x4d, 0x5a],
];

function isNativeExecutable(file: string): boolean {
  const head = Buffer.alloc(4);
  const fd = openSync(file, 'r');
  let length: number;
  try {
    length = readSync(fd, head, 0, head.length, 0);
  } finally {
    closeSync(fd);
  }
  return NATIVE_MAGIC.some(
    (magic) => magic.length <= length && magic.every((byte, index) => head[index] === byte)
  );
}

/**
 * The real directory of package `name` in the app's own dependency tree: the first
 * `node_modules/<name>` from `root` up to the filesystem root, symlinks followed (a pnpm layout, a
 * hoisted workspace dependency); undefined when the app has not installed it. Read by path rather
 * than `require.resolve`, which also searches `NODE_PATH` and the global folders and so can
 * find a package the app never installed. Every lookup on the app's behalf goes through here.
 */
function packageDir(root: string, name: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    if (dirname(dir) === dir) return undefined;
  }
}

/** The conditions `require.resolve` matched, in the order the `exports` object lists them. */
const EXPORT_CONDITIONS: ReadonlySet<string> = new Set(['node', 'require', 'default']);

type ExportTarget =
  | string
  | readonly ExportTarget[]
  | { readonly [condition: string]: ExportTarget };

function exportFile(target: ExportTarget | undefined): string | undefined {
  if (typeof target === 'string') return target;
  if (target === undefined || target === null) return undefined;
  const candidates = Array.isArray(target)
    ? target
    : Object.entries(target)
        .filter(([condition]) => EXPORT_CONDITIONS.has(condition))
        .map(([, value]) => value);
  for (const candidate of candidates) {
    const file = exportFile(candidate as ExportTarget);
    if (file !== undefined) return file;
  }
  return undefined;
}

/**
 * The file `specifier` (`name`, `@scope/name` or either with a `/subpath`) names in the app's own
 * dependency tree, or undefined when the app has not installed the package or its `exports` map
 * does not expose the subpath. The bare name resolves to the `"."` export, else `main`, else
 * `index.js`; a subpath resolves to the same-named `exports` key, else the file at that path.
 */
function resolveInApp(root: string, specifier: string): string | undefined {
  const parts = specifier.split('/');
  const nameLength = specifier.startsWith('@') ? 2 : 1;
  const dir = packageDir(root, parts.slice(0, nameLength).join('/'));
  if (dir === undefined) return undefined;
  const subpath = parts.slice(nameLength).join('/');
  const key = subpath === '' ? '.' : `./${subpath}`;
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    exports?: ExportTarget;
    main?: string;
  };
  let target: string | undefined;
  const { exports } = manifest;
  if (exports === undefined) target = key === '.' ? (manifest.main ?? 'index.js') : subpath;
  else if (typeof exports === 'object' && !Array.isArray(exports)) {
    const map = exports as { readonly [key: string]: ExportTarget };
    // A map whose keys are not subpaths is the conditions object of the `"."` export itself.
    const bySubpath = Object.keys(map).some((k) => k.startsWith('.'));
    target = exportFile(bySubpath ? map[key] : key === '.' ? exports : undefined);
  } else target = key === '.' ? exportFile(exports) : undefined;
  if (target === undefined) return undefined;
  const file = join(dir, target);
  return existsSync(file) ? file : undefined;
}

/** How to start one tool. `shell` is always false: no path or argument passes through a shell. */
export interface SpawnPlan {
  readonly args: readonly string[];
  readonly command: string;
  readonly shell: false;
}

/**
 * How to run tool `name` with `args` from the app at `root` on `platform`; undefined when the app
 * has not installed it. A JS entry runs under this Node; a native binary runs directly.
 * `@ast-grep/cli`'s postinstall copies its platform binary over the bin, or on win32 beside the
 * bin's JS shim as `<bin>.exe`.
 */
export function spawnPlan(
  root: string,
  name: string,
  args: readonly string[],
  platform: NodeJS.Platform
): SpawnPlan | undefined {
  const dir = packageDir(root, TOOL_PACKAGES[name] ?? name);
  if (dir === undefined) return undefined;
  const { bin } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    bin?: string | Readonly<Record<string, string>>;
  };
  const target = typeof bin === 'string' ? bin : bin?.[name];
  if (target === undefined) return undefined;
  const entry = join(dir, target);
  if (!existsSync(entry)) return undefined;
  if (platform === 'win32' && existsSync(`${entry}.exe`))
    return { command: `${entry}.exe`, args, shell: false };
  if (isNativeExecutable(entry)) return { command: entry, args, shell: false };
  return { command: process.execPath, args: [entry, ...args], shell: false };
}

/** `spawnPlan` for this machine. */
function tool(root: string, name: string, args: readonly string[]): SpawnPlan | undefined {
  return spawnPlan(root, name, args, process.platform);
}

interface RunResult {
  /** Why the tool did not run to completion; absent when it exited by itself. */
  readonly incomplete?: string;
  readonly output: string;
  readonly status: number;
  readonly stdout: string;
}

/**
 * The environment a tool starts with: this process's, less `NODE_PATH`, so a tool that resolves its
 * own dependencies through CommonJS cannot reach a copy the app never installed, then `extra`.
 * Matched case-insensitively because Windows environment names are, and a spread copy of
 * `process.env` keeps whichever case the parent was given. Everything else is kept, since the
 * tools need `PATH`, `HOME`, `FORCE_COLOR` and the CI variables. `NODE_OPTIONS` is kept too: it
 * carries heap and warning settings the tools rely on and names no module search path, and the
 * global folders CommonJS also searches (`$HOME/.node_modules`) hang off `HOME`, which the tools
 * need for their own caches.
 */
function toolEnvironment(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toUpperCase() !== 'NODE_PATH') env[key] = value;
  }
  return { ...env, ...extra };
}

/** Kills `pid` and every process it started. */
function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f']);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    // The group is already gone.
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

function seconds(ms: number): string {
  return `${ms / 1000} s`;
}

/**
 * Runs one tool to its end or to `timeoutMs`. The tool leads a process group of its own, so that
 * what it started (Vitest's workers) can be killed with it; a signal that ends this process is
 * passed on to that group, which the terminal no longer reaches.
 */
function run(
  root: string,
  plan: SpawnPlan,
  timeoutMs: number,
  env: NodeJS.ProcessEnv = {}
): Promise<RunResult> {
  const { promise, resolve: done, reject: fail } = Promise.withResolvers<RunResult>();
  const child = spawn(plan.command, plan.args, {
    cwd: root,
    detached: process.platform !== 'win32',
    env: toolEnvironment(env),
    shell: plan.shell,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let incomplete: string | undefined;
  const stop = (reason: string): void => {
    incomplete ??= reason;
    if (child.pid !== undefined) killTree(child.pid);
    // A process that left the group may still hold the pipes open.
    child.stdout.destroy();
    child.stderr.destroy();
  };
  const collect = (chunk: string): boolean => {
    if (stdout.length + stderr.length + chunk.length <= MAX_OUTPUT) return true;
    stop('printed more than 64 MiB and was killed');
    return false;
  };
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (collect(chunk)) stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    if (collect(chunk)) stderr += chunk;
  });
  const timer = setTimeout(
    () => stop(`timed out after ${seconds(timeoutMs)} and was killed`),
    timeoutMs
  );
  const forward = (signal: NodeJS.Signals): void => {
    stop(`was interrupted by ${signal}`);
    process.kill(process.pid, signal);
  };
  for (const signal of FORWARDED_SIGNALS) process.once(signal, forward);
  const settle = (): void => {
    clearTimeout(timer);
    for (const signal of FORWARDED_SIGNALS) process.removeListener(signal, forward);
  };
  child.on('error', (error) => {
    settle();
    fail(error);
  });
  child.on('close', (status, signal) => {
    settle();
    if (signal !== null) incomplete ??= `was ended by ${signal} before it finished`;
    done({
      ...(incomplete === undefined ? {} : { incomplete }),
      output: `${stdout}${stderr}`,
      status: status ?? 1,
      stdout,
    });
  });
  return promise;
}

function tail(output: string, lines = 20): string {
  return output.trim().split('\n').slice(-lines).join('\n        ');
}

/** The finding for a tool that did not run to completion, whatever it had printed by then. */
function unfinished(tool: string, incomplete: string, output: string, rerun: string): Finding {
  return {
    message: `${tool} ${incomplete}${output.trim() === '' ? '' : `:\n        ${tail(output)}`}`,
    fix: `Find what does not finish; \`${rerun}\` reproduces it.`,
    toolFailed: true,
  };
}

/** The fallback finding when a tool failed and printed nothing the parser recognised. */
function rawFailure(tool: string, output: string, fix: string): Finding {
  return { message: `${tool} failed:\n        ${tail(output)}`, fix, toolFailed: true };
}

function rung(
  name: RungName,
  rerun: string,
  findings: readonly Finding[],
  extra: { notes?: readonly string[]; notExercised?: readonly string[] } = {}
): RungResult {
  return {
    name,
    rerun,
    findings,
    notes: extra.notes ?? [],
    notExercised: extra.notExercised ?? [],
    status: findings.length > 0 ? 'fail' : 'pass',
  };
}

function skipped(name: RungName, rerun: string, reason: string): RungResult {
  return {
    name,
    rerun,
    findings: [],
    notes: [],
    notExercised: [`${name}: ${reason}`],
    status: 'skipped',
  };
}

/** `statebloom-help <code>`'s "Rewrite:" line, from the app's installed `@statebloom/view`. */
function helpLookup(root: string, timeoutMs: number): HelpLookup {
  const help = tool(root, 'statebloom-help', []);
  const cache = new Map<string, string | undefined>();
  return (code) => {
    if (help === undefined) return undefined;
    if (!cache.has(code)) {
      // Synchronous, for the report's parsers. A lookup that does not finish gives no rewrite.
      const { stdout } = spawnSync(help.command, [...help.args, code], {
        cwd: root,
        encoding: 'utf8',
        env: toolEnvironment({}),
        killSignal: 'SIGKILL',
        shell: help.shell,
        timeout: timeoutMs,
      });
      cache.set(code, /^\s*Rewrite:\s*(.+)$/m.exec(stdout ?? '')?.[1]?.trim());
    }
    return cache.get(code);
  };
}

/**
 * True when `tsc --showConfig` describes a solution-style `tsconfig.json` (`"files": []` beside
 * `references`, as create-vite writes it): plain `tsc --noEmit` checks no file of it and exits 0.
 */
function onlyReferences(showConfig: string): boolean {
  const config = JSON.parse(showConfig) as {
    files?: readonly string[];
    references?: readonly unknown[];
  };
  return (config.files?.length ?? 0) === 0 && (config.references?.length ?? 0) > 0;
}

async function typecheck(root: string, timeoutMs: number): Promise<RungResult> {
  const tsc = tool(root, 'tsc', []);
  if (tsc === undefined)
    return skipped('typecheck', '', 'TypeScript is not installed (npm install -D typescript)');
  const compile = (...args: string[]) =>
    run(root, { ...tsc, args: [...tsc.args, ...args] }, timeoutMs);
  let rerun = 'npx --no -- tsc --noEmit';
  let result = await compile('--noEmit', '--pretty', 'false');
  if (result.status === 0 && result.incomplete === undefined) {
    const config = await compile('--showConfig');
    if (config.status !== 0 || config.incomplete !== undefined) result = config;
    else if (onlyReferences(config.stdout)) {
      rerun = 'npx --no -- tsc -b --noEmit';
      // `-b` is accepted only as the first argument.
      result = await compile('-b', '--noEmit', '--pretty', 'false');
    }
  }
  if (result.incomplete !== undefined) {
    return rung('typecheck', rerun, [unfinished('tsc', result.incomplete, result.output, rerun)]);
  }
  if (result.status === 0) return rung('typecheck', rerun, []);
  const findings = parseTscOutput(result.output);
  return rung(
    'typecheck',
    rerun,
    findings.length > 0 ? findings : [rawFailure('tsc', result.output, 'Read the output above.')]
  );
}

async function template(root: string, timeoutMs: number): Promise<RungResult> {
  const rerun = 'npx --no statebloom-template-check';
  const checker = tool(root, 'statebloom-template-check', ['--json']);
  if (checker === undefined) {
    return skipped(
      'template',
      '',
      '@statebloom/template-check is not installed, so html`...` templates were not type-checked (npm install -D @statebloom/template-check @ast-grep/cli typescript)'
    );
  }
  const result = await run(root, checker, timeoutMs);
  if (result.incomplete !== undefined) {
    return rung('template', rerun, [
      unfinished('statebloom-template-check', result.incomplete, result.output, rerun),
    ]);
  }
  if (result.status === 0) return rung('template', rerun, []);
  const findings = parseTemplateJson(result.stdout) ?? [];
  return rung(
    'template',
    rerun,
    // Without a finding the check itself could not run, and says why.
    findings.length > 0
      ? findings
      : [rawFailure('statebloom-template-check', result.output, 'Read the output above.')]
  );
}

async function lint(root: string, lookup: HelpLookup, timeoutMs: number): Promise<RungResult> {
  const oxlint = tool(root, 'oxlint', ['--format=unix', '.']);
  // ast-grep exits 0 over a `src` that does not exist, having checked nothing.
  const hasRules = existsSync(join(root, 'sgconfig.yml'));
  const hasSources = existsSync(join(root, 'src'));
  const astGrep =
    hasRules && hasSources ? tool(root, 'ast-grep', ['scan', 'src', '--json=compact']) : undefined;
  const astGrepSkipped =
    hasRules && !hasSources
      ? "lint: @statebloom/lint-preset's ast-grep rules did not run, there is no src directory"
      : "lint: @statebloom/lint-preset's ast-grep rules did not run (they need @ast-grep/cli and an sgconfig.yml)";
  const rerun = [oxlint && 'npx --no oxlint .', astGrep && 'npx --no ast-grep scan src']
    .filter(Boolean)
    .join(' && ');
  if (oxlint === undefined && astGrep === undefined) {
    const reason =
      'neither oxlint nor ast-grep with an sgconfig.yml is installed (npm install -D oxlint @statebloom/lint-preset @ast-grep/cli)';
    return hasRules && !hasSources
      ? {
          ...skipped('lint', '', 'oxlint is not installed'),
          notExercised: ['lint: oxlint is not installed', astGrepSkipped],
        }
      : skipped('lint', '', reason);
  }
  const findings: Finding[] = [];
  const notes: string[] = [];
  const notExercised: string[] = [];
  if (oxlint === undefined) notExercised.push('lint: oxlint is not installed');
  else {
    const result = await run(root, oxlint, timeoutMs);
    const { errors, warnings } = parseOxlintUnix(result.output);
    findings.push(...errors);
    notes.push(...warnings);
    if (result.incomplete !== undefined) {
      findings.push(unfinished('oxlint', result.incomplete, result.output, 'npx --no oxlint .'));
    } else if (result.status !== 0 && errors.length === 0) {
      findings.push(
        rawFailure(
          'oxlint',
          result.output,
          'Read the output above; `npx --no oxlint .` reproduces it.'
        )
      );
    }
  }
  if (astGrep === undefined) {
    notExercised.push(astGrepSkipped);
  } else {
    const result = await run(root, astGrep, timeoutMs);
    const parsed = parseAstGrepJson(result.stdout, lookup);
    findings.push(...(parsed?.errors ?? []));
    notes.push(...(parsed?.warnings ?? []));
    // A clean scan exits 0 and one with error findings exits 1; a broken configuration exits with
    // another status and leaves stdout empty, which parses as no findings.
    if (result.incomplete !== undefined) {
      findings.push(
        unfinished('ast-grep', result.incomplete, result.output, 'npx --no ast-grep scan src')
      );
    } else if (parsed === undefined || (result.status !== 0 && parsed.errors.length === 0)) {
      findings.push(
        rawFailure(
          'ast-grep',
          result.output,
          'Check sgconfig.yml: its ruleDirs must point at node_modules/@statebloom/lint-preset/rules.'
        )
      );
    }
  }
  return rung('lint', rerun, findings, { notes, notExercised });
}

/** The DOM environment the boot rung runs in: the first the app has installed. */
function domEnvironment(root: string): string | undefined {
  return ['happy-dom', 'jsdom'].find((name) => packageDir(root, name) !== undefined);
}

async function boot(
  root: string,
  lookup: HelpLookup,
  timeoutMs: number
): Promise<{ report: BootReport | undefined; result: RungResult }> {
  const rerun = 'index.html loaded in a DOM under Vitest';
  const dir = join(root, ...HARNESS_DIR);
  const vitest = tool(root, 'vitest', [
    'run',
    '--config',
    join(dir, HARNESS_CONFIG),
    '--root',
    root,
    '--reporter',
    'dot',
  ]);
  const environment = domEnvironment(root);
  if (vitest === undefined || environment === undefined) {
    return {
      report: undefined,
      result: skipped(
        'boot',
        rerun,
        'the app was not started in a DOM: it needs vitest and happy-dom (npm install -D vitest happy-dom)'
      ),
    };
  }
  if (!existsSync(join(root, 'index.html'))) {
    return {
      report: undefined,
      result: skipped('boot', rerun, 'there is no index.html at the project root to load'),
    };
  }
  mkdirSync(dir, { recursive: true });
  const reportPath = join(dir, HARNESS_REPORT);
  rmSync(reportPath, { force: true });
  writeFileSync(join(dir, HARNESS_CONFIG), HARNESS_CONFIG_SOURCE);
  writeFileSync(join(dir, HARNESS_TEST), HARNESS_TEST_SOURCE);
  const result = await run(root, vitest, timeoutMs, {
    NODE_ENV: 'test',
    [ENV_DIR]: dir,
    [ENV_ENVIRONMENT]: environment,
    [ENV_REPORT]: reportPath,
    [ENV_ROOT]: root,
  });
  if (result.incomplete !== undefined) {
    return {
      report: undefined,
      result: rung('boot', rerun, [
        unfinished('the boot run', result.incomplete, result.output, 'npm run dev'),
      ]),
    };
  }
  if (!existsSync(reportPath)) {
    return {
      report: undefined,
      result: rung('boot', rerun, [
        rawFailure(
          'the boot harness',
          result.output,
          'The app could not be loaded under Vitest; the output above names the cause.'
        ),
      ]),
    };
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as BootReport;
  const { findings, notes, notExercised } = bootFindings(report, lookup);
  if (result.status !== 0 && findings.length === 0) {
    findings.push(
      rawFailure(
        'the boot run',
        result.output,
        'Something failed after the page loaded; the output above names it.'
      )
    );
  }
  return { report, result: rung('boot', rerun, findings, { notes, notExercised }) };
}

/** Files named `<name>.a11y.test.<ext>` under src/. */
function a11yTestFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) a11yTestFiles(path, found);
    else if (/\.a11y\.test\.[cm]?[jt]sx?$/.test(entry.name)) found.push(path);
  }
  return found;
}

async function a11y(
  root: string,
  report: BootReport | undefined,
  timeoutMs: number
): Promise<RungResult> {
  const findings: Finding[] = [];
  const notExercised: string[] = [];
  let ran = report?.axe === true;
  if (report === undefined)
    notExercised.push('a11y: the page was not scanned, because it was not booted');
  else if (!report.axe)
    notExercised.push(
      'a11y: axe-core is not installed, so the page was not scanned (npm install -D axe-core)'
    );
  else {
    findings.push(...axeFindings(report.violations));
    if (report.contrastUnchecked) {
      notExercised.push(
        'a11y: colour contrast, which needs layout (run `npm run verify -- --browser`)'
      );
    }
  }
  const files = a11yTestFiles(join(root, 'src')).map((file) => file.slice(root.length + 1));
  const vitest = tool(root, 'vitest', ['run', ...files]);
  const rerun = [
    ...(ran ? ['axe over the booted page'] : []),
    ...(files.length > 0 && vitest !== undefined ? [`npx --no vitest run ${files.join(' ')}`] : []),
  ].join('; ');
  if (files.length === 0) {
    notExercised.push('a11y: no test of your own ran; there are no src/**/*.a11y.test.ts files');
  } else if (vitest === undefined) {
    notExercised.push(`a11y: ${files.join(', ')} did not run (vitest is not installed)`);
  } else if (findings.length === 0) {
    const result = await run(root, vitest, timeoutMs);
    ran = true;
    if (result.incomplete !== undefined) {
      findings.push(
        unfinished(
          'the accessibility tests',
          result.incomplete,
          result.output,
          `npx --no vitest run ${files.join(' ')}`
        )
      );
    } else if (result.status !== 0) {
      const failed = result.output
        .split('\n')
        .filter((line) => /^\s*(FAIL|×|✗)\s/.test(line))
        .slice(0, 10);
      findings.push({
        message: `accessibility tests failed:\n        ${(failed.length > 0 ? failed.map((line) => line.trim()).join('\n        ') : tail(result.output)).trim()}`,
        fix: `Restore the keyboard, focus or naming behaviour each failing test names; \`npx --no vitest run ${files.join(' ')}\` shows the assertions.`,
      });
    }
  }
  if (!ran)
    return { name: 'a11y', rerun: '', findings, notes: [], notExercised, status: 'skipped' };
  return rung('a11y', rerun, findings, { notExercised });
}

// Structural types for the app's Playwright and Vite, which this package does not depend on.
interface PlaywrightPage {
  close(): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  goto(url: string, options: { waitUntil: 'load' }): Promise<unknown>;
  readonly keyboard: { press(key: string): Promise<void> };
  on(event: 'console', listener: (message: { text(): string; type(): string }) => void): void;
  on(event: 'pageerror', listener: (error: Error) => void): void;
  route(url: string, handler: (route: PlaywrightRoute) => Promise<void>): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
}
interface PlaywrightRoute {
  abort(): Promise<void>;
  continue(): Promise<void>;
  request(): { method(): string };
}
interface PlaywrightBrowser {
  close(): Promise<void>;
  newPage(options?: { reducedMotion: 'reduce' }): Promise<PlaywrightPage>;
}
interface PlaywrightModule {
  chromium?: { launch(): Promise<PlaywrightBrowser> };
  default?: PlaywrightModule;
}
interface ViteModule {
  createServer(config: object): Promise<{
    close(): Promise<void>;
    listen(): Promise<unknown>;
    resolvedUrls: { local: string[] } | null;
  }>;
}

const AXE_IN_PAGE = `axe.run(document, { resultTypes: ['violations'] }).then((r) => r.violations.map((v) => ({
  id: v.id, help: v.help, helpUrl: v.helpUrl,
  nodes: v.nodes.map((n) => ({ target: n.target.join(' '), failureSummary: n.failureSummary })),
})))`;

/** The route tables that `matchRoutes` of `@statebloom/router` was given in this page, as full paths. */
const ROUTES_IN_PAGE = `(() => {
  const paths = new Set();
  const visit = (routes, base) => {
    for (const { children = [], index, path = '' } of routes) {
      const full = (path.startsWith('/') ? path : base + '/' + path).replace(/\\/+/g, '/').replace(/(.)\\/$/, '$1');
      if (index === true || children.length === 0) paths.add(full);
      visit(children, full);
    }
  };
  const tables = globalThis[Symbol.for('statebloom.route-tables')] ?? [];
  for (const table of tables) visit(table, '');
  return [...paths];
})()`;

/** Settles as `work` does, or rejects when it has not settled after `timeoutMs`. */
async function within<T>(timeoutMs: number, work: Promise<T>): Promise<T> {
  const deadline = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => deadline.reject(new Error(`the page check timed out after ${seconds(timeoutMs)}`)),
    timeoutMs
  );
  try {
    return await Promise.race([work, deadline.promise]);
  } finally {
    clearTimeout(timer);
  }
}

async function browser(
  root: string,
  { browser: requested, json = false }: VerifyOptions,
  lookup: HelpLookup,
  timeoutMs: number
): Promise<RungResult> {
  const rerun = 'npx --no -- statebloom-verify --browser';
  if (!requested) {
    return skipped(
      'browser',
      rerun,
      'not requested; `npm run verify -- --browser` loads the dev server in Chromium (needs @playwright/test and `npx --no playwright install chromium`)'
    );
  }
  const resolveOptional = (name: string): string | undefined => resolveInApp(root, name);
  const playwrightPath = resolveOptional('playwright') ?? resolveOptional('@playwright/test');
  const vitePath = resolveOptional('vite');
  if (playwrightPath === undefined || vitePath === undefined) {
    return rung('browser', rerun, [
      {
        message: `--browser needs ${playwrightPath === undefined ? 'Playwright' : 'Vite'}, and it is not installed.`,
        fix: 'npm install -D @playwright/test vite, then npx --no playwright install chromium.',
        toolFailed: true,
      },
    ]);
  }
  // Both are the app's own installs, located at run time; this package depends on neither.
  const playwright = (await import(pathToFileURL(playwrightPath).href)) as PlaywrightModule;
  const vite = (await import(pathToFileURL(vitePath).href)) as ViteModule;
  const chromium = playwright.chromium ?? playwright.default?.chromium;
  if (chromium === undefined) {
    return rung('browser', rerun, [
      {
        message: `${playwrightPath} exports no chromium.`,
        fix: 'Install @playwright/test.',
        toolFailed: true,
      },
    ]);
  }
  const hasSnapshot = json && resolveOptional('@statebloom/view/dev') !== undefined;
  const server = await vite.createServer({
    root,
    ...(hasSnapshot ? { plugins: [measureRenders()] } : {}),
    clearScreen: false,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
  });
  const findings: Finding[] = [];
  const notes: string[] = [];
  const notExercised: string[] = [];
  let handChecks: RungResult['handChecks'];
  let snapshot: unknown;
  try {
    await server.listen();
    const url = server.resolvedUrls?.local[0];
    if (url === undefined) throw new Error('the Vite dev server reported no local URL');
    let instance: PlaywrightBrowser;
    try {
      instance = await chromium.launch();
    } catch (error) {
      return rung('browser', rerun, [
        {
          message: `Chromium did not start: ${String(error).split('\n')[0] ?? ''}`,
          fix: 'npx --no playwright install chromium',
          toolFailed: true,
        },
      ]);
    }
    const axePath = resolveOptional('axe-core/axe.min.js');
    const axe = axePath === undefined ? undefined : readFileSync(axePath, 'utf8');
    if (axe === undefined) {
      notExercised.push(
        'browser: axe-core is not installed, so the page was not scanned (npm install -D axe-core)'
      );
    }
    const { origin, pathname: base } = new URL(url);
    const addressOf = (path: string): string =>
      `${origin}${path.startsWith(base) ? path : `${base.replace(/\/$/, '')}${path}`}`;

    /** Loads the page at `path`, checks what it logs and scans it. Returns the app's routes. */
    const checkPage = async (path: string): Promise<readonly string[]> => {
      const page = await instance.newPage();
      const entries: ConsoleEntry[] = [];
      const on = path === base ? '' : `${path}: `;
      page.on('console', (message) => {
        const type = message.type();
        if (type === 'error' || type === 'warning') {
          entries.push({ level: type === 'error' ? 'error' : 'warn', text: message.text() });
        }
      });
      page.on('pageerror', (error) => {
        findings.push({
          message: `${on}uncaught in the browser: ${error.message}`,
          fix: 'Catch or remove the cause of this error; it escaped while the page ran.',
        });
      });
      await page.goto(addressOf(path), { waitUntil: 'load' });
      await page.waitForTimeout(BROWSER_SETTLE_MS);
      const fromConsole = consoleFindings(entries, lookup);
      const found = [...fromConsole.findings];
      if (axe !== undefined) {
        // Evaluated, not added as a <script>: the page's Content-Security-Policy refuses an inline one.
        await page.evaluate(`${axe}\n;undefined`);
        found.push(...axeFindings(await page.evaluate<AxeViolation[]>(AXE_IN_PAGE)));
      }
      findings.push(
        ...found.map((finding) => ({ ...finding, message: `${on}${finding.message}` }))
      );
      notes.push(...fromConsole.notes.map((note) => `${on}${note}`));
      const routes = await page.evaluate<readonly string[]>(ROUTES_IN_PAGE);
      if (hasSnapshot && path === base) {
        try {
          snapshot = await page.evaluate(snapshotInPage(base));
        } catch (error) {
          notes.push(`no snapshot of the page: ${String(error).split('\n')[0] ?? ''}`);
        }
      }
      await page.close();
      return routes;
    };

    /** A new page for the interaction checks. It has the storage and cookies of nobody, and what it presses
     * can read from the server and not write to it. */
    const openForKeys = async (path: string): Promise<InteractionPage> => {
      const page = await instance.newPage({ reducedMotion: 'reduce' });
      await page.route('**/*', (route) =>
        ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
          ? route.continue()
          : route.abort()
      );
      await page.goto(addressOf(path), { waitUntil: 'load' });
      await page.waitForTimeout(BROWSER_SETTLE_MS);
      return page;
    };

    const checkApp = async (): Promise<void> => {
      // Leaves time to finish the check that runs then, within `timeoutMs`.
      const deadline = Date.now() + timeoutMs * 0.7;
      const routes = await checkPage(base);
      const fixed = routes.filter((path) => !/[:*]/.test(path));
      const others = fixed.filter((path) => addressOf(path) !== addressOf(base));
      const skippedRoutes = routes.filter((path) => /[:*]/.test(path));
      const skippedOverlays: string[] = [];
      let walked = true;
      for (const path of [base, ...others]) {
        if (Date.now() > deadline) {
          skippedRoutes.push(path);
          continue;
        }
        if (path !== base) await checkPage(path);
        const result = await exercisePage({ axe, deadline, open: () => openForKeys(path), path });
        findings.push(...result.findings);
        notes.push(...result.notes);
        skippedOverlays.push(...result.skipped);
        walked &&= result.walked;
      }
      walked &&= !skippedRoutes.includes(base);
      if (skippedRoutes.length > 0) {
        notExercised.push(
          `browser: ${skippedRoutes.join(', ')} not visited; a path with a parameter needs a value, and the others ran out of time`
        );
      }
      notExercised.push(...skippedOverlays.map((item) => `browser: ${item}`));
      handChecks = handChecksAfter({
        hasRoutes: routes.length > 0,
        overlays: skippedOverlays.length === 0 && skippedRoutes.length === 0,
        walked,
      });
    };
    try {
      await within(timeoutMs, checkApp());
    } catch (error) {
      // A page that loops forever never answers; closing the browser below ends it.
      findings.push({
        message: `the page could not be checked: ${String(error).split('\n')[0] ?? ''}`,
        fix: 'Open the dev server in a browser; the page must finish loading and stay responsive.',
        toolFailed: true,
      });
    } finally {
      await instance.close();
    }
  } finally {
    await server.close();
  }
  return {
    ...rung('browser', rerun, findings, { notes, notExercised }),
    ...(handChecks === undefined ? {} : { handChecks }),
    ...(snapshot === undefined ? {} : { snapshot }),
  };
}

/** Runs the ladder against `options.root` and prints the report. Returns the exit code. */
export async function runVerify(options: VerifyOptions, io: VerifyIo): Promise<number> {
  const { root } = options;
  if (!existsSync(join(root, 'package.json'))) {
    io.err(
      `statebloom-verify: no package.json in ${root}; run it from the app's root or pass --root.`
    );
    return 2;
  }
  const timeoutMs = options.timeoutMs ?? TOOL_TIMEOUT_MS;
  const lookup = helpLookup(root, timeoutMs);
  let bootReport: BootReport | undefined;
  const ladder: ReadonlyArray<readonly [RungName, () => Promise<RungResult>]> = [
    ['typecheck', () => typecheck(root, timeoutMs)],
    ['template', () => template(root, timeoutMs)],
    ['lint', () => lint(root, lookup, timeoutMs)],
    [
      'boot',
      async () => {
        const { report, result } = await boot(root, lookup, timeoutMs);
        bootReport = report;
        return result;
      },
    ],
    ['a11y', () => a11y(root, bootReport, timeoutMs)],
    ['browser', () => browser(root, options, lookup, timeoutMs)],
  ];
  const results: RungResult[] = [];
  let failed = false;
  for (const [name, check] of ladder) {
    if (failed) {
      results.push({
        name,
        rerun: '',
        findings: [],
        notes: [],
        notExercised: [],
        status: 'not-run',
      });
      continue;
    }
    io.err(`statebloom-verify: ${name}...`);
    const result = await check();
    results.push(result);
    failed = result.status === 'fail';
  }
  if (options.json === true) io.out(JSON.stringify(toVerifyDocument(results), null, 2));
  else for (const line of formatReport(results)) io.out(line);
  return failed ? 1 : 0;
}

/** The `bin` entry point: argv without the node and script paths. */
export async function runVerifyCli(argv: readonly string[]): Promise<number> {
  const print = process.stdout.write.bind(process.stdout);
  const io: VerifyIo = {
    err: (line) => {
      process.stderr.write(`${line}\n`);
    },
    out: (line) => {
      print(`${line}\n`);
    },
  };
  if (argv.includes('--help') || argv.includes('-h')) {
    for (const line of USAGE) io.out(line);
    return 0;
  }
  const options = parseVerifyArgs(argv, process.cwd());
  if (typeof options === 'string') {
    io.err(options);
    for (const line of USAGE) io.err(line);
    return 2;
  }
  // The browser rung loads the app's Vite config into this process, and a plugin may print.
  if (options.json === true) process.stdout.write = process.stderr.write.bind(process.stderr);
  return runVerify(options, io);
}
