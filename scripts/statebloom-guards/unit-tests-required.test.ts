// The unit tests CI must keep (.github/workflows/ci.yml). The ruleset of `main` requires the check
// "Unit tests" by name, and a skipped required check counts as passing. So the job of that name always
// runs, needs every job with unit tests, and fails unless each passed or the local-first job was skipped
// because the `changes` job said so. The local-first package is the only one the other job leaves out,
// so no test of a package, a new one included, is in neither. The rerun workflow leaves the gathering
// job out of the jobs that ran, or one job without a runner would keep the run from its rerun.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { body, entries, lineAt } from './workflow-text.ts';

const WORKFLOWS = resolve(dirname(fileURLToPath(import.meta.url)), '../../.github/workflows');
const CI = readFileSync(resolve(WORKFLOWS, 'ci.yml'), 'utf8').split('\n');

function job(id: string) {
  const at = lineAt(CI, new RegExp(`^${id}:$`), 2, lineAt(CI, /^jobs:$/, 0));
  expect(at, id).toBeGreaterThan(-1);
  const lines = body(CI, at).map((line) => line.trim());
  return {
    keys: entries(CI, at),
    lines,
    optional: lines.filter((line) => /^(?:- )?(?:if|continue-on-error):/.test(line)),
  };
}

describe('the required unit tests of CI', () => {
  const required = job('unit-tests');

  it('are gathered by a job that always runs, under the name the ruleset requires', () => {
    expect(required.keys).toContain('name: Unit tests');
    expect(required.keys).toContain(
      'needs: [changes, unit-tests-packages, unit-tests-local-first]'
    );
    expect(required.optional).toEqual(['if: ${{ always() }}']);
  });

  it('cover every package, and only the changes job may leave one out', () => {
    const packages = job('unit-tests-packages');
    expect(packages.optional).toEqual([]);
    expect(packages.lines).toContain(
      "- run: xvfb-run -a pnpm -r --no-bail --filter '!@statebloom/local-first' run test"
    );
    const localFirst = job('unit-tests-local-first');
    expect(localFirst.keys).toContain('needs: changes');
    expect(localFirst.optional).toEqual(["if: ${{ needs.changes.outputs.local_first == 'true' }}"]);
    expect(localFirst.lines).toContain('- run: pnpm --filter @statebloom/local-first run test');
    expect(job('changes').lines).toContain('local_first: ${{ steps.scope.outputs.local_first }}');
  });

  it('are left out of the jobs whose failure stops a rerun, and the gathered ones are not', () => {
    const rerun = readFileSync(resolve(WORKFLOWS, 'rerun-unacquired.yml'), 'utf8');
    const ignored = [...rerun.matchAll(/\.name != "([^"]+)"/g)].map(([, name]) => name);
    expect(ignored).toEqual(['Browser conformance in real browsers', 'Unit tests']);
  });

  // The runners have jq. A machine without it leaves these out.
  const hasJq = spawnSync('jq', ['--version']).status === 0;
  const script = required.lines.slice(required.lines.indexOf('run: |') + 1).join('\n');
  const passed = { packages: 'success', localFirst: 'success', changes: 'success' };
  it.skipIf(!hasJq).each([
    ['passes when every job passed', passed, 'true', true],
    ['passes when local-first was skipped on purpose', { localFirst: 'skipped' }, 'false', true],
    [
      'fails when local-first was skipped although affected',
      { localFirst: 'skipped' },
      'true',
      false,
    ],
    ['fails when local-first failed', { localFirst: 'failure' }, 'true', false],
    ['fails when local-first was cancelled', { localFirst: 'cancelled' }, 'true', false],
    ['fails when the packages failed', { packages: 'failure' }, 'true', false],
    ['fails when the packages were cancelled', { packages: 'cancelled' }, 'true', false],
    [
      'fails when the packages were skipped',
      { localFirst: 'skipped', packages: 'skipped' },
      'false',
      false,
    ],
    [
      'fails when the changes job failed',
      { changes: 'failure', localFirst: 'skipped' },
      undefined,
      false,
    ],
  ])('%s', (_name, changed, affected, isGreen) => {
    const results = { ...passed, ...changed };
    const RESULTS = JSON.stringify({
      changes: {
        outputs: affected === undefined ? {} : { local_first: affected },
        result: results.changes,
      },
      'unit-tests-packages': { outputs: {}, result: results.packages },
      'unit-tests-local-first': { outputs: {}, result: results.localFirst },
    });
    const { status } = spawnSync('bash', ['-e', '-c', script], {
      env: { ...process.env, RESULTS },
    });
    expect(status === 0).toBe(isGreen);
  });
});
