// The A/B comparison's statistics, on made-up samples, and its command line. That it finds a real
// regression in a browser is what `pnpm bench:ab --self-test` shows, which never runs in CI.
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ELEMENT_COST } from '../ab/config.mjs';
import { transferredBytes } from '../ab/driver.mjs';
import { operationsOf, parseCommand } from '../ab/run.mjs';
import { OPERATIONS, REPO_ROOT } from './config.mjs';
import { compare, interval, perLine, roundDifference, tCritical, verdictOf } from './paired.mjs';
import { generator } from './schedule.mjs';

type Pair = [number, number];

describe('the interval', () => {
  it.each([
    [1, 0.95, 12.706],
    [4, 0.99, 4.604],
    [11, 0.95, 2.201],
    [30, 0.998, 3.385],
  ])('uses the t of the tables for %i degrees of freedom at %d', (df, confidence, t) => {
    expect(tCritical(df, confidence)).toBeCloseTo(t, 2);
  });

  it('is the mean of the rounds with the t margin around it', () => {
    // Mean 3, standard error sqrt(2.5 / 5), t 2.776.
    const { estimate, low, high } = interval([1, 2, 3, 4, 5], 0.95);
    expect(estimate).toBe(3);
    expect(low).toBeCloseTo(3 - 1.963, 2);
    expect(high).toBeCloseTo(3 + 1.963, 2);
  });

  it('needs two rounds', () => {
    expect(() => interval([1], 0.95)).toThrow('two rounds');
  });

  it('covers no difference as often as it says, when each page load has a speed of its own', () => {
    const random = generator(7);
    // Sum of uniforms: close to normal, with a deviation of 1.
    const noise = () => Array.from({ length: 12 }, random).reduce((a, b) => a + b, -6);
    const runs = 1000;
    let missed = 0;
    for (let run = 0; run < runs; run += 1) {
      const rounds = Array.from({ length: 12 }, () => {
        const [a, b] = [100 + 2 * noise(), 100 + 2 * noise()];
        const pairs = Array.from({ length: 9 }, (): Pair => [a + noise(), b + noise()]);
        return { same: pairs };
      });
      const [line] = compare({ rounds, confidence: 0.95 });
      if (verdictOf(line) !== 'no difference shown') missed += 1;
    }
    expect(missed / runs).toBeGreaterThan(0.03);
    expect(missed / runs).toBeLessThan(0.07);
  });
});

describe('the rounds of --element-cost', () => {
  it('show a difference of a twentieth nearly always, at twice the noise of an A/A run', () => {
    const random = generator(11);
    const noise = () => Array.from({ length: 12 }, random).reduce((a, b) => a + b, -6);
    const { rounds, pairs, counts } = ELEMENT_COST;
    const runs = 500;
    let found = 0;
    for (let run = 0; run < runs; run += 1) {
      // A page load differs from the next by 1.5%, and a sample from the next by 3%.
      const taken = Array.from({ length: rounds }, () => {
        const [a, b] = [100 + 1.5 * noise(), 105 + 1.5 * noise()];
        return {
          remove: Array.from({ length: pairs }, (): Pair => [a + 3 * noise(), b + 3 * noise()]),
        };
      });
      const [line] = compare({ rounds: taken, confidence: perLine(3 * counts.length) });
      if (verdictOf(line) === 'more') found += 1;
    }
    expect(found / runs).toBeGreaterThan(0.95);
  });
});

describe('the comparison', () => {
  it('takes the median difference of the pairs, so that one disturbed sample does not count', () => {
    const pairs: Pair[] = [
      [10, 11],
      [20, 21],
      [10, 500],
    ];
    expect(roundDifference(pairs)).toBeCloseTo(1 / 10);
  });

  it('shows more of B as more, and less as less', () => {
    const rounds = [0, 1, 2].map((at): Record<string, Pair[]> => ({
      up: [[100, 110 + at]],
      down: [[100, 90 - at]],
    }));
    const lines = compare({ rounds, confidence: 0.95 });
    expect(lines.map((line) => [line.name, verdictOf(line)])).toEqual([
      ['down', 'less'],
      ['up', 'more'],
    ]);
  });

  it('weighs every measurement of the headline the same, whatever its size', () => {
    const rounds = Array.from({ length: 2 }, (): Record<string, Pair[]> => ({
      large: [[1000, 2000]],
      small: [[1, 0.5]],
    }));
    const [headline] = compare({ rounds, headline: 'both', confidence: 0.95 });
    expect(headline.name).toBe('both');
    expect(headline.estimate).toBeCloseTo(0);
  });

  it('divides the chance of a false difference among the lines', () => {
    expect(perLine(1)).toBeCloseTo(0.95);
    expect(perLine(10)).toBeCloseTo(0.995);
  });
});

describe('transferred', () => {
  it('compresses a file of 1,024 bytes and no smaller one, as the server of upstream does', () => {
    const noise = randomBytes(300);
    expect(transferredBytes({ 'index.html': Buffer.alloc(1023) })).toBe(1023);
    expect(transferredBytes({ 'a.js': Buffer.alloc(1024), 'index.html': noise })).toBeLessThan(350);
  });
});

describe('the command', () => {
  it('finds operations by a part of their name, in the order of the list', () => {
    expect(operationsOf('update10th,select')).toEqual(['03_update10th1k_x16', '04_select1k']);
    expect(operationsOf(undefined)).toEqual(OPERATIONS);
  });

  it.each([
    [['--operations', 'scroll'], 'no operation has "scroll"'],
    [['--operations', 'select,'], 'no operation has ""'],
    [['--metrics', 'paint'], 'unknown metric: paint'],
    [['--metrics', 'memory', '--operations', 'select'], 'needs the metric update'],
    [['--element-cost', '--metrics', 'startup'], 'unknown metric: startup'],
    [['--metrics', 'remove'], 'unknown metric: remove'],
    [['--element-cost', '--operations', 'select'], 'needs the metric update'],
    [['--rounds', '1'], 'whole number from 2'],
    [['--self-test', '--base', 'main'], 'neither --base nor'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseCommand(argv)).toThrow(message);
  });

  it('compares on the judged metrics of the element cost with --element-cost', () => {
    expect(parseCommand(['--element-cost']).metrics).toEqual(['mount', 'remove', 'memory']);
  });

  it('does not measure in CI', () => {
    const { status, stderr } = spawnSync(
      process.execPath,
      [join(REPO_ROOT, 'benchmarks/ab/run.mjs')],
      { encoding: 'utf8', env: { ...process.env, CI: 'true' } }
    );
    expect(stderr).toContain('never runs in CI');
    expect(status).toBe(2);
  });
});
