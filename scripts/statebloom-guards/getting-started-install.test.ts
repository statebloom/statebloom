// Getting Started's Install section and the commands it prints. The commands live in
// scripts/lib/checkout-steps.mjs; the page renders them from there and `pnpm create:local`, the
// scaffold step among them, runs the same function as `pnpm check:create-statebloom-smoke`. These cases
// fail when a printed command names a script that does not exist, when the page prints a command of
// its own, when the smoke stops sharing the scaffold step, or when the Install section repeats the
// release notice or names the host app. Each reads the committed files.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  APP_DIR,
  CHECKOUT_RUN_COMMAND,
  CHECKOUT_STEPS,
  RELEASE_STEPS,
} from '../lib/checkout-steps.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');
const scriptsOf = (rel: string): Record<string, string> => JSON.parse(read(rel)).scripts;

const ROOT_SCRIPTS = scriptsOf('package.json');
const APP_SCRIPTS = scriptsOf('packages/create-statebloom/template/package.json');
const PAGE = read('site/src/pages/getting-started.astro');

// pnpm commands that are not package scripts.
const PNPM_BUILTINS = ['install', 'add', 'exec', 'dlx'];

/** The package script a command runs (`pnpm build`, `pnpm create:local x`, `npm run verify`), or null. */
function scriptName(command: string): string | null {
  const npmRun = /^npm run (\S+)/.exec(command);
  if (npmRun) return npmRun[1];
  const pnpm = /^pnpm (\S+)/.exec(command);
  return pnpm && !PNPM_BUILTINS.includes(pnpm[1]) ? pnpm[1] : null;
}

/** The Install section: from its `<h2>` to the next one. */
function installSection(): string {
  const start = PAGE.indexOf('<h2>Install</h2>');
  expect(start).toBeGreaterThan(-1);
  const end = PAGE.indexOf('<h2', start + 1);
  expect(end).toBeGreaterThan(start);
  return PAGE.slice(start, end);
}

describe('Getting Started: Today, from a checkout', () => {
  it('prints only commands that exist where the reader runs them', () => {
    for (const { command, in: where } of CHECKOUT_STEPS) {
      const name = scriptName(command);
      if (name === null) continue;
      const scripts = where === 'app' ? APP_SCRIPTS : ROOT_SCRIPTS;
      expect(Object.keys(scripts), `"${command}" runs in the ${where}`).toContain(name);
    }
    const run = scriptName(CHECKOUT_RUN_COMMAND);
    expect(Object.keys(APP_SCRIPTS), CHECKOUT_RUN_COMMAND).toContain(run);
  });

  it('scaffolds with the script the smoke shares, into the directory it then enters', () => {
    const scaffold = CHECKOUT_STEPS.find(({ command }) => scriptName(command) === 'create:local');
    expect(scaffold, 'a create:local step').toBeDefined();
    expect(ROOT_SCRIPTS['create:local']).toBe('node scripts/create-statebloom-local.mjs');
    expect(read('scripts/create-statebloom-local.mjs')).toMatch(/\bcreateLocalProject\(/);

    const smoke = read('scripts/check-create-statebloom-smoke.mjs');
    expect(smoke).toMatch(
      /import \{[^}]*\bcreateLocalProject\b[^}]*\binstallInApp\b[^}]*\} from '\.\/lib\/create-local\.mjs'/s
    );
    expect(smoke).toMatch(/\bcreateLocalProject\(/);
    expect(smoke).toMatch(/\binstallInApp\(/);

    const target = scaffold!.command.split(' ').at(-1);
    expect(target).toBe(`../${APP_DIR}`);
    expect(CHECKOUT_STEPS.some(({ command }) => command === `cd ${target}`)).toBe(true);
  });

  it('ends in the app the scaffold wrote: install, then verify', () => {
    const inApp = CHECKOUT_STEPS.filter(({ in: where }) => where === 'app').map(
      ({ command }) => command
    );
    expect(inApp).toEqual(['pnpm install', 'npm run verify']);
  });
});

describe('Getting Started: After the first release', () => {
  it('names the scaffolder and the package that exist in this repository', () => {
    const create = RELEASE_STEPS.find(({ command }) => command.startsWith('npm create '));
    expect(create?.command.split(' ')[2].split('@')[0]).toBe('statebloom');
    expect(JSON.parse(read('packages/create-statebloom/package.json')).name).toBe(
      'create-statebloom'
    );
    const install = RELEASE_STEPS.find(({ command }) => command.startsWith('npm install '));
    const pkg = install?.command.split(' ')[2];
    expect(JSON.parse(read('packages/view/package.json')).name).toBe(pkg);
  });
});

describe('Getting Started: the Install section', () => {
  it('prints every command block from the shared steps, never its own', () => {
    const blocks = [...installSection().matchAll(/<CodeBlock\b[\s\S]*?\/>/g)].map(([text]) => text);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const block of blocks) {
      expect(block).toMatch(/CHECKOUT_STEPS|RELEASE_STEPS/);
    }
    expect(PAGE).toMatch(/from '\.\.\/\.\.\/\.\.\/scripts\/lib\/checkout-steps\.mjs'/);
  });

  it('states the release status once and does not name the host app', () => {
    const section = installSection();
    expect(section.match(/not yet published/gi)).toHaveLength(1);
    expect(section).not.toMatch(/host app/i);
  });
});
