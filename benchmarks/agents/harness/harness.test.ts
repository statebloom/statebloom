import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ARMS, MODELS, REPEATS, TASKS } from '../config.mjs';
import { readEvent } from './agent.mjs';
import { effortUntilVerified, wasNearRepository, withoutRepository } from './score.mjs';
import { candidateDiagnostics, judge, refusals, summarize } from './summary.mjs';

function resultOf(changes: Record<string, unknown> = {}) {
  return {
    accessibilityDefects: 1,
    arm: 'statebloom',
    checks: [{ id: 'works', kind: 'function', problems: [] as string[] }],
    codes: [] as string[],
    commit: 'abc',
    contaminated: false,
    kind: 'measured',
    model: { family: 'claude' },
    passed: true,
    repeat: 1,
    schema: 1,
    suite: 'agents',
    task: 'form',
    untilVerified: { tokens: 100, turns: 10 } as { tokens: number; turns: number } | null,
    verify: null,
    ...changes,
  };
}

/** Each run of a whole eval, with what `change` says of it. */
const wholeEval = (change: (arm: string, task: string, repeat: number) => object = () => ({})) =>
  Object.keys(ARMS).flatMap((arm) =>
    TASKS.flatMap((task) =>
      MODELS.flatMap((family) =>
        Array.from({ length: REPEATS }, (_, index) =>
          resultOf({
            arm,
            model: { family },
            repeat: index + 1,
            task,
            ...change(arm, task, index + 1),
          })
        )
      )
    )
  );

describe('readEvent', () => {
  it('counts what an answer cost without the cached input', () => {
    const line = JSON.stringify({
      message: {
        model: 'm',
        provider: 'p',
        role: 'assistant',
        stopReason: 'stop',
        usage: { cacheRead: 5000, cacheWrite: 30, input: 20, output: 7 },
      },
      type: 'message_end',
    });
    expect(readEvent(line)).toEqual({ model: 'p/m', stopReason: 'stop', tokens: 57 });
  });

  it.each([
    'no JSON',
    'null',
    '{"type":"message_end","message":{"role":"user"}}',
    '{"type":"turn_end"}',
  ])('skips %s', (line) => {
    expect(readEvent(line)).toBeNull();
  });
});

describe('effortUntilVerified', () => {
  const turns = [1, 2, 3].map((at) => ({ at: at * 10, tokens: 5 }));
  const command = (at: number, status: number, text = 'npm run verify') => ({
    at,
    codes: [],
    command: text,
    status,
  });

  it('ends at the first verify that passed', () => {
    const commands = [command(15, 1), command(25, 0), command(35, 0)];
    expect(effortUntilVerified(turns, commands)).toEqual({ tokens: 10, turns: 2 });
  });

  it('is null when verify never passed, whatever else did', () => {
    expect(
      effortUntilVerified(turns, [command(15, 1), command(25, 0, 'npm run build')])
    ).toBeNull();
  });
});

describe('isolation', () => {
  it('leaves no path of the repository in the environment', () => {
    const env = {
      HOME: '/home/a',
      INIT_CWD: '/repo',
      npm_config_x: 'y',
      PATH: '/repo/node_modules/.bin:/bin',
    };
    expect(withoutRepository(env, '/repo')).toEqual({ HOME: '/home/a', PATH: '/bin' });
  });

  it('marks a transcript that names the repository', () => {
    expect(wasNearRepository('cat /repo/README.md', '/repo')).toBe(true);
    expect(wasNearRepository('cat src/app.ts', '/repo')).toBe(false);
  });
});

describe('refusals', () => {
  it('accepts a whole eval', () => {
    expect(refusals(wholeEval())).toEqual([]);
  });

  it('refuses a missing run, a repeat made twice, a second commit, a smoke run and a contaminated run', () => {
    expect(refusals(wholeEval().slice(1))).toEqual([
      'form in statebloom with claude has 4 of 5 runs',
    ]);
    const [first, second, ...rest] = wholeEval();
    expect(refusals([first, { ...second, repeat: 1 }, ...rest])).toHaveLength(1);
    expect(refusals([{ ...first, commit: 'def' }, second, ...rest])).toEqual([
      'the results are of 2 commits',
    ]);
    expect(refusals([{ ...first, kind: 'smoke' }, second, ...rest])).toHaveLength(1);
    expect(refusals([{ ...first, contaminated: true }, second, ...rest])).toHaveLength(1);
  });
});

describe('judge', () => {
  const verdict = (change: Parameters<typeof wholeEval>[0]) => judge(summarize(wholeEval(change)));

  it('passes a tie', () => {
    expect(verdict(() => ({}))).toEqual({
      belowWeakest: [],
      measures: { accessibility: true, effort: true, passed: true },
      passes: true,
    });
  });

  it('needs both turns and tokens at the median', () => {
    const result = verdict((arm) =>
      arm === 'statebloom' ? { untilVerified: { tokens: 101, turns: 1 } } : {}
    );
    expect(result).toMatchObject({ measures: { effort: false }, passes: false });
  });

  it('takes a run that never verified as endless', () => {
    const result = verdict((arm, _, repeat) =>
      arm === 'statebloom' && repeat <= 3 ? { untilVerified: null } : {}
    );
    expect(result.measures.effort).toBe(false);
  });

  it('fails on one task below the weakest stack though every median holds', () => {
    const result = verdict((arm, task, repeat) => ({
      passed:
        arm === 'statebloom' ? task !== 'route' || repeat > 1 : task === 'route' || repeat > 2,
    }));
    expect(result.measures.passed).toBe(true);
    expect(result).toMatchObject({ belowWeakest: ['route'], passes: false });
  });
});

describe('candidateDiagnostics', () => {
  const checks = [{ id: 'works', kind: 'function', problems: ['it does not'] }];

  it('counts the failures of the StateBloom arms that no code reported', () => {
    const results = [
      resultOf({ checks }),
      resultOf({ arm: 'statebloom-bare', checks }),
      resultOf({ checks, codes: ['SB201'] }),
      resultOf({ checks, verify: { findings: [{ code: 'SB301' }] } }),
      resultOf({ arm: 'react', checks }),
    ];
    expect(candidateDiagnostics(results)).toEqual([
      {
        arms: ['statebloom', 'statebloom-bare'],
        check: 'works',
        count: 2,
        models: ['claude'],
        problem: 'it does not',
        task: 'form',
      },
    ]);
  });
});

describe('the commands', () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const each of directories.splice(0)) rmSync(each, { force: true, recursive: true });
  });
  const run = (script: string, ...args: string[]) =>
    spawnSync('node', [`benchmarks/agents/${script}`, ...args], { encoding: 'utf8' });

  it('refuse to score a smoke result', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-eval-test-'));
    directories.push(directory);
    writeFileSync(join(directory, 'a.json'), JSON.stringify(resultOf({ kind: 'smoke' })));
    const { status, stderr, stdout } = run('summary.mjs', directory);
    expect(status).toBe(2);
    expect(stdout).toBe('');
    expect(stderr).toContain('smoke');
  });

  it('refuse a run that names neither a model nor --smoke', () => {
    const { status, stderr } = run('run.mjs', '--task', 'form', '--arm', 'react');
    expect(status).toBe(2);
    expect(stderr).toContain('--model or --smoke');
  });
});
