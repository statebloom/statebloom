// benchmarks/agents/harness/project.mjs — the project an agent starts in. A starter is prepared once for each stack
// in STARTERS_DIR, and every run gets a copy of it in the temporary directory, so that the agent has neither this
// repository nor its AGENTS.md in a directory above it.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  assertBuilt,
  createLocalProject,
  installInApp,
  packPackages,
  pinTarballsViaOverrides,
} from '../../../scripts/lib/create-local.mjs';
import { runInherit } from '../../../scripts/lib/run.mjs';
import { readPackCheckInstall } from '../../../scripts/lib/statebloom-publish.mjs';
import { ADOPTION_TASK, AGENTS_DIR, ARMS, REPO_ROOT, STARTERS_DIR } from '../config.mjs';

/** The version of the shadcn CLI, and the components it adds to the React starter. */
const SHADCN = 'shadcn@4.24.1';
const SHADCN_COMPONENTS = ['alert', 'button', 'checkbox', 'field', 'input', 'label'];

/** What the scaffold and the packages ship for an agent. */
const GUIDANCE = [
  '.agents',
  '.claude',
  '.mcp.json',
  '.vscode/mcp.json',
  'AGENTS.md',
  'CLAUDE.md',
  'node_modules/@statebloom/view/AGENT_GUIDE.md',
  'node_modules/@statebloom/view/skills',
];

/** The directory under arms/ of a task in an arm. */
export const stackOf = (arm, task) => (task === ADOPTION_TASK ? 'react-app' : ARMS[arm].stack);

export const referenceDir = (stack, task) => join(AGENTS_DIR, 'arms', stack, 'reference', task);

/** Copies a skill of an installed package to where agents look for one. */
async function installSkill(dir, from) {
  for (const name of readdirSync(join(dir, 'node_modules', from))) {
    await cp(join(dir, 'node_modules', from, name), join(dir, '.agents/skills', name), {
      dereference: true,
      recursive: true,
    });
  }
}

/** Installs with npm, and no version that is younger than the workspace's cooldown. */
function npmInstall(dir) {
  const install = readPackCheckInstall(REPO_ROOT);
  try {
    runInherit('npm', install.args, dir);
  } catch (error) {
    throw new Error(`${error.message}\n${install.hint}`);
  }
}

/** Copies a starter with its package.json, which is beside it so that it is that of the reference solutions too. */
async function copyStarter(starter, dir) {
  await cp(starter, dir, { recursive: true });
  await cp(join(starter, '../package.json'), join(dir, 'package.json'));
}

async function addDependencies(dir, dependencies) {
  const path = join(dir, 'package.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  Object.assign(manifest.dependencies, dependencies);
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** @type {Record<string, (dir: string, starter: string) => Promise<void>>} */
const PREPARE = {
  async statebloom(dir) {
    await assertBuilt();
    await createLocalProject(dir, join(STARTERS_DIR, 'packs'), { minimal: true });
    await addDependencies(dir, { '@statebloom/router': '^0.1.0', '@statebloom/ui': '^0.1.0' });
    installInApp(dir);
  },
  async 'react-app'(dir, starter) {
    await assertBuilt();
    await copyStarter(starter, dir);
    const packs = join(STARTERS_DIR, 'packs');
    await mkdir(packs, { recursive: true });
    await pinTarballsViaOverrides(dir, await packPackages(packs));
    installInApp(dir);
    await installSkill(dir, '@statebloom/view/skills');
  },
  async react(dir, starter) {
    await copyStarter(starter, dir);
    npmInstall(dir);
    const shadcn = (...args) => runInherit('npx', ['--yes', SHADCN, ...args], dir);
    shadcn(
      'init',
      '--yes',
      '--base',
      'radix',
      '--no-monorepo',
      '--template',
      'vite',
      '--preset',
      'nova'
    );
    shadcn('add', '--yes', ...SHADCN_COMPONENTS);
  },
  async lit(dir, starter) {
    await copyStarter(starter, dir);
    npmInstall(dir);
    await installSkill(dir, '@awesome.me/webawesome/dist/skills');
  },
  async solid(dir, starter) {
    await copyStarter(starter, dir);
    npmInstall(dir);
    await installSkill(dir, 'solid-js/skills');
  },
};

/** The starter of a stack, prepared when there is none yet. `fresh` prepares it again. */
export async function prepareStarter(stack, { fresh = false } = {}) {
  const dir = join(STARTERS_DIR, stack);
  const done = join(STARTERS_DIR, `${stack}.done`);
  if (!fresh && existsSync(done)) return dir;
  await rm(done, { force: true });
  await rm(dir, { force: true, recursive: true });
  await mkdir(STARTERS_DIR, { recursive: true });
  await PREPARE[stack](dir, join(AGENTS_DIR, 'arms', stack, 'starter'));
  await writeFile(done, '');
  return dir;
}

/** Copies the starter of an arm to `dir`. */
export async function createProject(dir, { arm, task }) {
  const starter = await prepareStarter(stackOf(arm, task));
  await cp(starter, dir, { recursive: true, verbatimSymlinks: true });
  if (!ARMS[arm].guided) {
    for (const path of GUIDANCE) await rm(join(dir, path), { force: true, recursive: true });
  }
}

/** The versions a project has installed of what its package.json names, and a digest of its lockfile. */
export function describeProject(dir) {
  const { dependencies = {}, devDependencies = {} } = JSON.parse(
    readFileSync(join(dir, 'package.json'), 'utf8')
  );
  const versions = Object.fromEntries(
    Object.keys({ ...dependencies, ...devDependencies })
      .toSorted()
      .map((name) => {
        const manifest = join(dir, 'node_modules', name, 'package.json');
        return [
          name,
          existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).version : 'missing',
        ];
      })
  );
  const lockfile = ['pnpm-lock.yaml', 'package-lock.json']
    .map((name) => join(dir, name))
    .find((path) => existsSync(path));
  return {
    lockfile:
      lockfile === undefined
        ? null
        : createHash('sha256').update(readFileSync(lockfile)).digest('hex').slice(0, 16),
    versions,
  };
}
