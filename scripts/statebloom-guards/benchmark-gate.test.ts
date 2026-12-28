// Negative controls for the benchmark gates: the count comparison, the timing gate, the baseline
// records and the published numbers each accept what they should and reject a planted violation. The
// count gate's own control (an unkeyed list in a real browser) runs inside
// `pnpm run check:benchmark-counts`.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { hashOf } from '../../benchmarks/baselines.mjs';
import { compareCounts } from '../../benchmarks/gate/counts-compare.mjs';
import { compareTiming, incomparable, unusable } from '../../benchmarks/gate/timing-compare.mjs';
import { auditText } from './benchmark-published.mjs';
import { syntheticResults } from '../../benchmarks/harness/synthetic-results.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../..');
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-benchmark-gate-'));
let fixtures = 0;

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function fixture(files: Record<string, unknown>): string {
  const root = join(scratch, `f${(fixtures += 1)}`);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(
      join(root, rel),
      typeof content === 'string' ? content : JSON.stringify(content, null, 2)
    );
  }
  return root;
}

function guard(name: string, root: string, ...args: string[]) {
  const script = join(HERE, `${name}.mjs`);
  const result = spawnSync(process.execPath, [script, '--root', root, ...args], {
    encoding: 'utf8',
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const record = (name: string, sequence: number, previous: string | null, data: unknown) => ({
  baseline: name,
  sequence,
  previous,
  sha256: hashOf(data),
  date: '2001-02-03',
  version: '0.1.0',
  reason: 'a test',
});

describe('count comparison', () => {
  const baseline = JSON.parse(
    readFileSync(join(REPO_ROOT, 'benchmarks/baselines/counts.json'), 'utf8')
  );

  it('accepts equal counts and a bundle within the tolerance', () => {
    const measured = structuredClone(baseline);
    measured.bytes = Math.round(baseline.bytes * 1.009);
    expect(compareCounts(baseline, measured)).toEqual([]);
  });

  it('rejects one more or one fewer of anything, naming the operation', () => {
    for (const [step, word] of [
      [1, 'more'],
      [-1, 'fewer'],
    ] as const) {
      const measured = structuredClone(baseline);
      measured.operations.swap.dom.changes.added += step;
      const differences = compareCounts(baseline, measured);
      expect(differences).toHaveLength(1);
      expect(differences[0]).toContain('swap.dom.changes.added');
      expect(differences[0]).toContain(word);
    }
  });

  it('rejects a missing operation and a bundle past the tolerance', () => {
    const measured = structuredClone(baseline);
    delete measured.operations.clear;
    expect(compareCounts(baseline, measured).join()).toContain('clear.dom.calls');
    const larger = { ...baseline, bytes: Math.round(baseline.bytes * 1.02) };
    expect(compareCounts(baseline, larger).join()).toContain('bytes');
  });
});

describe('timing gate', () => {
  // Round medians of 98, 99, 100, 101 and 102: a deviation of 1.58%, so a tolerance of 4.7%.
  const noisy = (centre: number, spread = 1) =>
    syntheticResults({ value: (_l, _b, round) => centre * (1 + ((round - 3) * spread) / 100) });

  it('accepts a run within the tolerance the baseline rounds give', () => {
    const compared = compareTiming(noisy(100), noisy(104));
    expect(compared.every(({ ok }) => ok)).toBe(true);
    expect(compared[0]?.tolerance).toBeCloseTo(0.0474, 3);
  });

  it('rejects a run past the tolerance', () => {
    expect(compareTiming(noisy(100), noisy(105)).every(({ ok }) => !ok)).toBe(true);
  });

  it('allows a noisier benchmark more, and an exactly repeating one the minimum', () => {
    expect(compareTiming(noisy(100, 3), noisy(105, 3)).every(({ ok }) => ok)).toBe(true);
    expect(compareTiming(noisy(100, 0), noisy(101.9, 0)).every(({ ok }) => ok)).toBe(true);
    expect(compareTiming(noisy(100, 0), noisy(102.1, 0)).some(({ ok }) => ok)).toBe(false);
  });

  it('refuses a noisy, short, smoke or unchecked run', () => {
    expect(unusable(noisy(100))).toEqual([]);
    expect(unusable(noisy(100, 8)).join()).toContain('the machine was not quiet');
    expect(unusable(syntheticResults({ rounds: 2, value: () => 1 })).join()).toContain('2 rounds');
    expect(unusable({ ...noisy(100), kind: 'smoke' })).toEqual(['it is a smoke run']);
    expect(unusable({ ...noisy(100), preflight: [] }).join()).toContain('preflight');
  });

  it('refuses runs from different machines or browsers', () => {
    const elsewhere = noisy(100);
    elsewhere.environment.hardware = 'Test2,2';
    expect(incomparable(noisy(100), noisy(100))).toEqual([]);
    expect(incomparable(noisy(100), elsewhere)).toEqual([
      'hardware: baseline Test1,1, now Test2,2',
    ]);
  });

  it('does not run in CI', () => {
    const script = join(REPO_ROOT, 'benchmarks/gate/timing.mjs');
    const result = spawnSync(process.execPath, [script, 'results.json'], {
      encoding: 'utf8',
      env: { ...process.env, CI: 'true' },
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('not judged in CI');
  });
});

describe('benchmark-baselines', () => {
  const [first, second] = [{ bytes: 1 }, { bytes: 2 }];
  const updates = 'benchmarks/baselines/updates';
  const recorded = {
    'benchmarks/baselines/counts.json': second,
    [`${updates}/counts-0001.json`]: record('counts', 1, null, first),
    [`${updates}/counts-0002.json`]: record('counts', 2, hashOf(first), second),
  };

  it('passes on the repository and on a recorded baseline', () => {
    expect(guard('benchmark-baselines', REPO_ROOT).status).toBe(0);
    expect(guard('benchmark-baselines', fixture(recorded)).status).toBe(0);
  });

  it('fails when the baseline changed without a record', () => {
    const root = fixture({ ...recorded, 'benchmarks/baselines/counts.json': { bytes: 3 } });
    const { status, out } = guard('benchmark-baselines', root);
    expect(status).toBe(1);
    expect(out).toContain('was changed without an update record');
  });

  it('fails when an earlier record was removed, or a reason is empty', () => {
    const { [`${updates}/counts-0001.json`]: _removed, ...rest } = recorded;
    expect(guard('benchmark-baselines', fixture(rest)).status).toBe(1);
    const silent = { ...record('counts', 1, null, second), reason: ' ' };
    const root = fixture({
      'benchmarks/baselines/counts.json': second,
      [`${updates}/counts-0001.json`]: silent,
    });
    expect(guard('benchmark-baselines', root).out).toContain('"reason" is empty');
  });

  it.each(['timing', 'interactions'])('fails when the results file of %s was edited', (name) => {
    const results = { finishedAt: '2001-02-03' };
    const baseline = { results: 'benchmarks/results/a.json', sha256: hashOf(results) };
    const files = {
      [`benchmarks/baselines/${name}.json`]: baseline,
      [`${updates}/${name}-0001.json`]: record(name, 1, null, baseline),
      'benchmarks/results/a.json': results,
    };
    expect(guard('benchmark-baselines', fixture(files)).status).toBe(0);
    const edited = fixture({ ...files, 'benchmarks/results/a.json': { finishedAt: '2002-02-03' } });
    expect(guard('benchmark-baselines', edited).out).toContain('was changed after');
  });
});

describe('benchmark-baselines against the base commit', () => {
  const [first, second, third] = [{ bytes: 1 }, { bytes: 2 }, { bytes: 3 }];
  const updates = 'benchmarks/baselines/updates';
  // A Git hook sets variables that would point these commands at the repository it runs for.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))
  );
  const run = (root: string, command: string, ...args: string[]) => {
    const { status, stderr, stdout } = spawnSync(command, args, {
      cwd: root,
      encoding: 'utf8',
      env,
    });
    return { out: stdout + stderr, status };
  };
  const git = (root: string, ...args: string[]): void => {
    const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];
    const { out, status } = run(root, 'git', ...identity, '-c', 'commit.gpgsign=false', ...args);
    if (status !== 0) throw new Error(out);
  };
  const check = (root: string, ...args: string[]) =>
    run(root, process.execPath, join(HERE, 'benchmark-baselines.mjs'), '--root', root, ...args);
  const put = (root: string, file: string, content: unknown): void =>
    writeFileSync(join(root, file), JSON.stringify(content, null, 2));

  /** A clone on a branch that left `base`, which has two recorded updates. */
  function repository(base = 'main'): string {
    const root = fixture({
      'benchmarks/baselines/counts.json': second,
      [`${updates}/counts-0001.json`]: record('counts', 1, null, first),
      [`${updates}/counts-0002.json`]: record('counts', 2, hashOf(first), second),
    });
    git(root, 'init', '--quiet', `--initial-branch=${base}`);
    git(root, 'add', '.');
    git(root, 'commit', '--quiet', '-m', 'base');
    git(root, 'checkout', '--quiet', '-b', 'change');
    return root;
  }
  /** What the finding was: a new baseline, with the hash in the latest record rewritten to match. */
  function rewrite(root: string): void {
    put(root, 'benchmarks/baselines/counts.json', third);
    put(root, `${updates}/counts-0002.json`, record('counts', 2, hashOf(first), third));
  }

  it('fails when the latest record was rewritten for a new baseline, committed or not', () => {
    const root = repository();
    expect(check(root, '--base', 'main')).toMatchObject({ status: 0 });
    rewrite(root);
    const failure = { out: expect.stringContaining('counts-0002.json was edited'), status: 1 };
    expect(check(root, '--base', 'main')).toMatchObject(failure);
    expect(check(root)).toMatchObject(failure);
    git(root, 'commit', '--quiet', '-am', 'rewrite');
    expect(check(root, '--base', 'main')).toMatchObject(failure);
  });

  it('fails when every record was replaced by one', () => {
    const root = repository();
    git(root, 'rm', '--quiet', `${updates}/counts-0002.json`);
    put(root, `${updates}/counts-0001.json`, record('counts', 1, null, second));
    const { out, status } = check(root, '--base', 'main');
    expect(status).toBe(1);
    expect(out).toContain('counts-0001.json was edited');
    expect(out).toContain('counts-0002.json was removed');
  });

  it('passes a new record, and a later change to it on the same branch', () => {
    const root = repository();
    const add = (data: unknown): void => {
      put(root, 'benchmarks/baselines/counts.json', data);
      put(root, `${updates}/counts-0003.json`, record('counts', 3, hashOf(second), data));
      git(root, 'add', '.');
      git(root, 'commit', '--quiet', '-m', 'update');
    };
    add(third);
    expect(check(root, '--base', 'main')).toMatchObject({ status: 0 });
    add({ bytes: 4 });
    expect(check(root, '--base', 'main')).toMatchObject({ status: 0 });
  });

  it('does not run against a base it cannot find, and says when it has none', () => {
    const root = repository('trunk');
    expect(check(root, '--base', 'main')).toMatchObject({ status: 2 });
    expect(check(root)).toMatchObject({
      out: expect.stringContaining('were not compared'),
      status: 0,
    });
  });
});

describe('benchmark-published', () => {
  const results = syntheticResults({ value: (library) => (library === 'statebloom' ? 20 : 40) });
  const timing = { results: 'benchmarks/results/a.json', sha256: hashOf(results) };
  const baseline = {
    'benchmarks/baselines/timing.json': timing,
    'benchmarks/results/a.json': results,
  };
  const region = (name: string, text: string) =>
    `<!-- generated:benchmark.${name} -->${text}<!-- /generated:benchmark.${name} -->`;
  const stamp = region(
    'stamp',
    `Measured 2001-02-03 with StateBloom 1.2.3 (0123456) in Chrome ${results.environment.chrome} on Test1,1`
  );
  const page = (body: string) => ({ 'site/src/pages/speed.astro': body });

  it('passes on the repository, where nothing is published yet', () => {
    expect(guard('benchmark-published', REPO_ROOT).status).toBe(0);
  });

  it('accepts numbers equal to the baseline', () => {
    const body = `${region('update.statebloom', '20.0 ms')}, ${region('update.vs-median', '0.50x')}. ${stamp}`;
    const { status, out } = guard('benchmark-published', fixture({ ...baseline, ...page(body) }));
    expect(out).toContain('3 published number(s)');
    expect(status).toBe(0);
  });

  it('fails on a number the baseline does not have, and --write corrects it', () => {
    const body = `${region('update.statebloom', '12.0 ms')} ${stamp}`;
    const root = fixture({ ...baseline, ...page(body) });
    const { status, out } = guard('benchmark-published', root);
    expect(status).toBe(1);
    expect(out).toContain('says "12.0 ms"; the baseline says "20.0 ms"');
    expect(guard('benchmark-published', root, '--write').status).toBe(0);
    expect(guard('benchmark-published', root).status).toBe(0);
  });

  it('fails on a number without its date and version', () => {
    const root = fixture({ ...baseline, ...page(region('update.statebloom', '20.0 ms')) });
    expect(guard('benchmark-published', root).out).toContain('without a benchmark.stamp region');
  });

  it('fails on any region while there is no baseline', () => {
    const root = fixture(page(`${region('update.statebloom', '20.0 ms')} ${stamp}`));
    const { status, out } = guard('benchmark-published', root);
    expect(status).toBe(1);
    expect(out).toContain('no measured run is the timing baseline yet');
  });

  it('fails on a benchmark number typed into the text, and leaves other numbers alone', () => {
    const typed = page('<p>In js-framework-benchmark, creating 1,000 rows takes 21.5 ms.</p>');
    expect(guard('benchmark-published', fixture(typed)).out).toContain('outside a region');
    const unrelated = page('<p>js-framework-benchmark creates 1,000 rows.</p>\n\n<p>16 ms</p>');
    expect(guard('benchmark-published', fixture(unrelated)).status).toBe(0);
  });

  it.each([
    '40% faster in js-framework-benchmark',
    '40 percent less memory in js-framework-benchmark',
    'js-framework-benchmark: 1.2 s startup',
    'js-framework-benchmark: ready in 1.2 seconds',
    'js-framework-benchmark: 48KB transferred',
    'Twice as fast in js-framework-benchmark',
    'Three times faster in js-framework-benchmark',
    'js-framework-benchmark: half the memory',
  ])('recognizes the result in "%s"', (text) => {
    expect(auditText(text, null)).toEqual([expect.stringContaining('outside a region')]);
  });

  it.each([
    'js-framework-benchmark runs each operation 10 times.',
    'The setup of js-framework-benchmark has 2 stages and 9 operations.',
    'js-framework-benchmark is run twice before a release.',
  ])('leaves "%s" alone', (text) => {
    expect(auditText(text, null)).toEqual([]);
  });
});
