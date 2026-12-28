#!/usr/bin/env node
// create-statebloom CLI entry point. Compiled by `tsc` (see ../tsconfig.json, outDir "./bin")
// to bin/create-statebloom.mjs. `bin/` is build output and is gitignored (root .gitignore); the
// package's `prepack` script rebuilds it, so a pack or publish from a clean checkout ships the CLI.
//
// Zero new dependencies: pure node:fs, node:path, node:readline/promises.

import { existsSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { cp, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  isNonEmptyDirectory,
  mergePackageJson,
  rewritePackageJsonName,
  sanitizeProjectName,
} from './sanitize.js';

const DEFAULT_PROJECT_NAME = 'sb-app';

const USAGE = `Usage: create-statebloom [options] [directory]

Scaffold a small, styled StateBloom application into [directory]. Without a directory, a terminal
session asks for one (default: ${DEFAULT_PROJECT_NAME}); with no terminal the command stops and prints this usage.

Options:
  --minimal      Scaffold three small components instead: no styles, no router and no
                 ready-made components.
  -h, --help     Print this help and exit.
  -v, --version  Print the version and exit.
`;

type ParsedArgs =
  | { kind: 'help' }
  | { kind: 'version' }
  | { kind: 'error'; message: string }
  | { directory: string | undefined; kind: 'scaffold'; minimal: boolean };

/** Reads the command line: `--help`/`-h` and `--version`/`-v` win over everything else, any other
 *  `-`-prefixed argument is an error (it would otherwise become a directory named `--foo`), and at
 *  most one directory is accepted. `--` ends option parsing, so `-- -odd-name` scaffolds `-odd-name`. */
function parseArgs(argv: readonly string[]): ParsedArgs {
  const directories: string[] = [];
  let help = false;
  let minimal = false;
  let version = false;
  let firstError: string | undefined;
  let optionsEnded = false;
  for (const arg of argv) {
    if (optionsEnded || !arg.startsWith('-') || arg === '') {
      directories.push(arg);
    } else if (arg === '--') {
      optionsEnded = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--version' || arg === '-v') {
      version = true;
    } else if (arg === '--minimal') {
      minimal = true;
    } else {
      firstError ??= `unknown option "${arg}".`;
    }
  }
  if (help) return { kind: 'help' };
  if (version) return { kind: 'version' };
  if (firstError !== undefined) return { kind: 'error', message: firstError };
  const given = directories.filter((directory) => directory.trim().length > 0);
  if (given.length > 1) {
    return { kind: 'error', message: `expected one directory, got ${given.length}.` };
  }
  return { kind: 'scaffold', directory: given[0], minimal };
}

async function readVersion(): Promise<string> {
  // `../package.json` resolves from both `src/` and the compiled `bin/`.
  const manifest = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8')
  ) as { version: string };
  return manifest.version;
}

async function promptForTargetDir(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`Project directory (${DEFAULT_PROJECT_NAME}): `);
    const trimmed = answer.trim();
    return trimmed.length > 0 ? trimmed : DEFAULT_PROJECT_NAME;
  } finally {
    rl.close();
  }
}

/** The package manager that launched the CLI, from the `npm_config_user_agent` every one of them
 *  sets (`pnpm/11.13.1 npm/? node/v24…`); npm when it is absent or unrecognised. */
export function detectPackageManager(
  userAgent: string | undefined
): 'bun' | 'npm' | 'pnpm' | 'yarn' {
  const name = userAgent?.split('/', 1)[0];
  return name === 'pnpm' || name === 'yarn' || name === 'bun' ? name : 'npm';
}

/** The lines printed after scaffolding, in the launching package manager's own commands. */
export function nextSteps(cdTarget: string, userAgent: string | undefined): string[] {
  const pm = detectPackageManager(userAgent);
  // `yarn dev` / `pnpm dev` / `bun run dev`: npm alone needs `run` for a custom script.
  const dev = pm === 'npm' || pm === 'bun' ? `${pm} run dev` : `${pm} dev`;
  // A path with whitespace must be quoted to be pasted into a shell as one argument.
  const cd = /\s/.test(cdTarget) ? `"${cdTarget}"` : cdTarget;
  return ['', 'Next steps:', `  cd ${cd}`, `  ${pm} install`, `  ${dev}`, ''];
}

/** What only `--minimal` has: the demo components and the page without a build step. Everything else in
 *  `template/` belongs to both. */
const MINIMAL_ONLY = /^(?:no-build\.(?:html|js)|vendor|src\/(?!vite-env\.d\.ts$).+)$/;

/** Writes the project's files: `template/`, and unless `minimal`, the application of `template-app/`
 *  over it. A file in both comes from `template-app/`, but its package.json only holds what it adds. */
async function writeTemplate(targetDir: string, minimal: boolean): Promise<void> {
  const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const base = join(packageDir, 'template');
  await cp(base, targetDir, {
    filter: (source) => minimal || !MINIMAL_ONLY.test(relative(base, source).split(sep).join('/')),
    recursive: true,
  });
  if (minimal) return;
  const app = join(packageDir, 'template-app');
  const additions = join(app, 'package.json');
  await cp(app, targetDir, { filter: (source) => source !== additions, recursive: true });
  const manifest = join(targetDir, 'package.json');
  await writeFile(
    manifest,
    mergePackageJson(await readFile(manifest, 'utf8'), await readFile(additions, 'utf8')),
    'utf8'
  );
}

/**
 * Runs `write`, which fills `targetDir`, an absent or empty directory. When it fails, or a signal
 * stops the process, removes what it wrote, so that the same command can be run again: the directory
 * it created, or the contents of the empty one it was given.
 */
async function writeOrRemove(targetDir: string, write: () => Promise<void>): Promise<void> {
  const existed = existsSync(targetDir);
  const remove = (): void => {
    const written = existed
      ? readdirSync(targetDir).map((entry) => join(targetDir, entry))
      : [targetDir];
    try {
      for (const path of written) rmSync(path, { force: true, maxRetries: 3, recursive: true });
    } catch (error) {
      console.error(
        `create-statebloom: "${targetDir}" holds a partial project that could not be removed: ${String(error)}`
      );
    }
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  const stop = (signal: NodeJS.Signals): void => {
    remove();
    // With the handlers gone, the signal ends the process as it would have.
    for (const name of signals) process.removeListener(name, stop);
    process.kill(process.pid, signal);
  };
  for (const name of signals) process.on(name, stop);
  try {
    await write();
  } catch (error) {
    remove();
    throw error;
  } finally {
    for (const name of signals) process.removeListener(name, stop);
  }
}

/** Writes the whole project into `targetDir`, named `projectName`. */
async function scaffold(targetDir: string, projectName: string, minimal: boolean): Promise<void> {
  await writeTemplate(targetDir, minimal);
  // npm drops a file named `.gitignore` from a published package, so the template ships it as
  // `_gitignore` and the scaffold restores the name.
  await rename(join(targetDir, '_gitignore'), join(targetDir, '.gitignore'));

  // Claude Code looks for project skills in `.claude/skills` and reads `CLAUDE.md`. Both are derived
  // here from the files other agents read, so the template keeps one copy of each.
  await cp(join(targetDir, '.agents/skills'), join(targetDir, '.claude/skills'), {
    recursive: true,
  });
  await writeFile(join(targetDir, 'CLAUDE.md'), '@AGENTS.md\n', 'utf8');

  const packageJsonPath = join(targetDir, 'package.json');
  const packageJsonContents = await readFile(packageJsonPath, 'utf8');
  await writeFile(
    packageJsonPath,
    rewritePackageJsonName(packageJsonContents, projectName),
    'utf8'
  );
}

export interface RunOptions {
  /** Whether a person can answer the directory prompt. Defaults to whether stdin is a terminal. */
  readonly interactive?: boolean;
}

/** Runs the CLI for `argv` (the arguments after the script name) and returns the exit code. */
export async function run(argv: readonly string[], options: RunOptions = {}): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed.kind === 'help') {
    console.log(USAGE);
    return 0;
  }
  if (parsed.kind === 'version') {
    console.log(await readVersion());
    return 0;
  }
  if (parsed.kind === 'error') {
    console.error(`create-statebloom: ${parsed.message}\n\n${USAGE}`);
    return 1;
  }

  let rawTargetDir = parsed.directory;
  if (rawTargetDir === undefined) {
    // Without a terminal the prompt would wait on a stream nobody answers (or end at EOF and exit
    // 0 having scaffolded nothing), so stop with the usage instead.
    if (!(options.interactive ?? process.stdin.isTTY === true)) {
      console.error(
        `create-statebloom: no directory given and stdin is not a terminal, so there is nothing to ask.\n\n${USAGE}`
      );
      return 1;
    }
    rawTargetDir = await promptForTargetDir();
  }

  const targetDir = resolve(process.cwd(), rawTargetDir);

  if (isNonEmptyDirectory(targetDir)) {
    console.error(
      `create-statebloom: refusing to scaffold into "${targetDir}" — it already exists and is not empty.`
    );
    return 1;
  }

  const projectName = sanitizeProjectName(basename(targetDir));
  await writeOrRemove(targetDir, () => scaffold(targetDir, projectName, parsed.minimal));

  console.log(`Scaffolded "${projectName}" in ${targetDir}`);
  const cdTarget = relative(process.cwd(), targetDir) || '.';
  for (const line of nextSteps(cdTarget, process.env.npm_config_user_agent)) console.log(line);
  return 0;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const exitCode = await run(argv);
  process.exitCode = exitCode;
}

/** True when this module is the process entry point, robust to symlinked launches and paths needing percent-encoding
 *  (spaces, #, non-ASCII) and Windows drive paths — `pathToFileURL` encodes exactly as
 *  `import.meta.url` does, unlike a hand-built `file://${argv1}`. */
export function isEntryPoint(metaUrl: string, argv1: string | undefined): boolean {
  if (argv1 === undefined) return false;
  try {
    // Package managers launch bins through a `node_modules/.bin` symlink; Node leaves argv[1]
    // as the link path while import.meta.url is the realpath.
    return metaUrl === pathToFileURL(realpathSync(argv1)).href;
  } catch {
    return false;
  }
}

// Only auto-run when executed directly (node bin/create-statebloom.mjs ...), not when
// imported by tests.
const isMain = isEntryPoint(import.meta.url, process.argv[1]);
if (isMain) {
  main().catch((error: unknown) => {
    console.error('create-statebloom failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
