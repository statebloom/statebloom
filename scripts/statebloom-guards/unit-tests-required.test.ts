// The unit tests CI must keep (.github/workflows/ci.yml). The ruleset of `main` requires the check
// "Unit tests" by name, and a skipped required check counts as passing. So the job of that name always
// runs, needs every job with unit tests, and fails unless each passed or the component or store
// job was skipped because the `changes` job said so. `unit-tests-packages` tests every package but store
// and the two that the component job names, so no test of a package, a new one included, is in none. The
// rerun workflow leaves the gathering job out of the jobs that ran, or one job without a runner would
// keep the run from its rerun.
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
      'needs: [changes, unit-tests-components, unit-tests-packages, unit-tests-store]'
    );
    expect(required.optional).toEqual(['if: ${{ always() }}']);
  });

  it('cover every package, and only the changes job may leave one out', () => {
    const components = job('unit-tests-components');
    expect(components.keys).toContain('needs: changes');
    expect(components.optional).toEqual([
      "if: ${{ needs.changes.outputs.component_tests == 'true' }}",
    ]);
    expect(components.lines).toContain('- run: xvfb-run -a ${{ matrix.run }}');
    expect(components.lines).not.toContain('exclude:');
    const run = 'pnpm -r --no-bail';
    expect(components.lines.filter((line) => line.startsWith('run: '))).toEqual([
      `run: ${run} --filter @statebloom/view run test`,
      `run: ${run} --filter @statebloom/ui run test --shard=1/2`,
      `run: ${run} --filter @statebloom/ui run test --shard=2/2`,
    ]);
    const packages = job('unit-tests-packages');
    expect(packages.optional).toEqual([]);
    expect(packages.lines).toContain(
      `- run: xvfb-run -a ${run} --filter '!@statebloom/store' --filter '!@statebloom/view' --filter '!@statebloom/ui' run test`
    );
    const store = job('unit-tests-store');
    expect(store.keys).toContain('needs: changes');
    expect(store.optional).toEqual(["if: ${{ needs.changes.outputs.store_tests == 'true' }}"]);
    expect(store.lines).toContain('- run: pnpm --filter @statebloom/store run test');
    for (const output of ['component_tests', 'store_tests']) {
      expect(job('changes').lines).toContain(`${output}: \${{ steps.scope.outputs.${output} }}`);
    }
  });

  it('are left out of the jobs whose failure stops a rerun, and the gathered ones are not', () => {
    const rerun = readFileSync(resolve(WORKFLOWS, 'rerun-unacquired.yml'), 'utf8');
    const ignored = [...rerun.matchAll(/\.name != "([^"]+)"/g)].map(([, name]) => name);
    expect(ignored).toEqual(['Browser conformance in real browsers', 'Unit tests']);
  });

  // The runners have jq. A machine without it leaves these out.
  const hasJq = spawnSync('jq', ['--version']).status === 0;
  const script = required.lines.slice(required.lines.indexOf('run: |') + 1).join('\n');
  const passed = {
    components: 'success',
    packages: 'success',
    store: 'success',
    changes: 'success',
  };
  const all = { component_tests: 'true', store_tests: 'true' };
  const docs = { component_tests: 'false', store_tests: 'false' };
  it.skipIf(!hasJq).each([
    ['passes when every job passed', passed, all, true],
    [
      'passes when the component and store tests were skipped on purpose',
      { components: 'skipped', store: 'skipped' },
      docs,
      true,
    ],
    [
      'passes when only store was skipped on purpose',
      { store: 'skipped' },
      { ...all, store_tests: 'false' },
      true,
    ],
    ['fails when store was skipped although affected', { store: 'skipped' }, all, false],
    [
      'fails when the component tests were skipped although affected',
      { components: 'skipped', store: 'skipped' },
      { ...docs, component_tests: 'true' },
      false,
    ],
    ['fails when the component tests failed', { components: 'failure' }, all, false],
    ['fails when the component tests were cancelled', { components: 'cancelled' }, docs, false],
    ['fails when store failed', { store: 'failure' }, all, false],
    ['fails when store was cancelled', { store: 'cancelled' }, all, false],
    ['fails when the packages failed', { packages: 'failure' }, all, false],
    ['fails when the packages were cancelled', { packages: 'cancelled' }, all, false],
    ['fails when the packages were skipped', { packages: 'skipped' }, docs, false],
    [
      'fails when the changes job failed',
      { changes: 'failure', components: 'skipped', store: 'skipped' },
      {},
      false,
    ],
  ])('%s', (_name, changed, outputs, isGreen) => {
    const results = { ...passed, ...changed };
    const RESULTS = JSON.stringify({
      changes: { outputs, result: results.changes },
      'unit-tests-components': { outputs: {}, result: results.components },
      'unit-tests-packages': { outputs: {}, result: results.packages },
      'unit-tests-store': { outputs: {}, result: results.store },
    });
    const { status } = spawnSync('bash', ['-e', '-c', script], {
      env: { ...process.env, RESULTS },
    });
    expect(status === 0).toBe(isGreen);
  });
});
