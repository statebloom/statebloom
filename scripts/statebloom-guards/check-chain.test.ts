// `pnpm check` runs what CI runs, as far as a machine without browsers and without the built docs site can. The
// chain and the workflows are written by hand, so this fails when a workflow gets a `check:*` step that is neither
// in the chain nor in the list below, and when package.json has a check that neither runs.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { scripts } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

/** What CI runs and `pnpm check` does not, with what it needs. */
const NOT_LOCAL: Readonly<Record<string, string>> = {
  'check:bench-counts': 'a browser',
  'check:create-statebloom-nobuild': 'a browser',
  'check:create-statebloom-smoke': 'a browser and the registry',
  'check:docs-playground': 'a browser and the built docs site',
  'check:docs-reflow': 'a browser and the built docs site',
  'check:docs-search': 'a browser and the built docs site',
  'check:docs-site-build-output': 'the built docs site',
  'check:element-conformance': 'a browser',
  'check:framework-interop-conformance': 'a browser',
  'check:gallery': 'a browser',
  'check:island-conformance': 'a browser',
  'check:native-upgrade-conformance': 'a browser',
  'check:ssr-interop-conformance': 'a browser',
  'check:types:site': 'the dependencies and generated pages of the docs site',
  'check:usage-samples': 'a browser',
};

/** Checks that neither CI nor `pnpm check` runs, with when to run them. */
const ON_DEMAND: Readonly<Record<string, string>> = {
  'check:create-statebloom-add-smoke': 'after a change to `create-statebloom --add`',
};

const CHECK_SCRIPT = /^check:/;

/** The check scripts that the commands in `text` run, by name or by the command behind the name. */
function checksIn(text: string): Set<string> {
  const code = text.replaceAll(/^\s*#.*$/gm, '');
  const named = [...code.matchAll(/\bpnpm (?:run )?(check(?::[\w-]+)*)/g)].map(([, name]) => name);
  const direct = Object.entries(scripts)
    .filter(
      ([name, command]) => CHECK_SCRIPT.test(name) && code.includes(command.replace(/ \.$/, ''))
    )
    .map(([name]) => name);
  return new Set([...named, ...direct].filter((name) => CHECK_SCRIPT.test(name)));
}

/** What a workflow runs that nobody with a clone would run before a push. */
const missingLocally = (workflows: string, chain: string): string[] => {
  const local = checksIn(chain);
  return [...checksIn(workflows)].filter((name) => !local.has(name) && !(name in NOT_LOCAL));
};

const workflowDir = join(REPO_ROOT, '.github/workflows');
const WORKFLOWS = readdirSync(workflowDir)
  .map((file) => readFileSync(join(workflowDir, file), 'utf8'))
  .join('\n');

describe('`pnpm check` and the workflows', () => {
  it('reports a check that only a workflow runs', () => {
    const step = '      - run: pnpm run check:new-rule\n';
    expect(missingLocally(step, 'pnpm run lint')).toEqual(['check:new-rule']);
    expect(missingLocally(step, 'pnpm run lint && pnpm run check:new-rule')).toEqual([]);
    expect(missingLocally(`      # ${step.trim()}\n`, '')).toEqual([]);
    expect(missingLocally('      - run: node scripts/check-prose.mjs\n', '')).toEqual([
      'check:prose',
    ]);
  });

  it('agree', () => {
    expect(missingLocally(WORKFLOWS, scripts.check ?? '')).toEqual([]);
  });

  it('leave no check script that nothing runs', () => {
    const run = new Set([...checksIn(WORKFLOWS), ...checksIn(scripts.check ?? '')]);
    const idle = Object.keys(scripts).filter(
      (name) => CHECK_SCRIPT.test(name) && !run.has(name) && !(name in ON_DEMAND)
    );
    expect(idle).toEqual([]);
  });

  it('have no stale entry in the list of what needs more', () => {
    const inCi = checksIn(WORKFLOWS);
    const local = checksIn(scripts.check ?? '');
    const stale = Object.keys(NOT_LOCAL).filter((name) => !inCi.has(name) || local.has(name));
    expect(stale).toEqual([]);
  });
});
