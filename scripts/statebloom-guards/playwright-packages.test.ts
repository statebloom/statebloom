// .github/actions/playwright: a slow Ubuntu mirror must not use up a job's time. Saved packages are installed
// without the network, and a download that takes too long ends with every process it started, also those
// that ignore SIGTERM. `sudo` and `apt-get` are stand-ins here, so nothing is installed.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const ACTION = resolve(import.meta.dirname, '../../.github/actions/playwright');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'statebloom-playwright-packages-'));
  mkdirSync(join(dir, 'bin'));
});
afterEach(() => rmSync(dir, { force: true, recursive: true }));

function command(name: string, script: string): string {
  const file = join(dir, 'bin', name);
  writeFileSync(file, `#!/usr/bin/env bash\n${script}\n`);
  chmodSync(file, 0o755);
  return file;
}

const run = (script: string, ...args: string[]) =>
  spawnSync('bash', [join(ACTION, script), ...args], {
    encoding: 'utf8',
    env: { ...process.env, DIR: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` },
  });

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

it('saved packages are installed with no source to download from', () => {
  command('sudo', '"$@"');
  command('apt-get', 'echo "$*" >> "$DIR/calls"');
  const saved = join(dir, 'saved');
  mkdirSync(saved);
  writeFileSync(join(saved, 'a.deb'), '');

  expect(run('install-packages.sh', saved, 'webkit').status).toBe(0);
  const calls = readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain(
    '-o Dir::Etc::SourceList=/dev/null -o Dir::Etc::SourceParts=/dev/null'
  );
  expect(calls[0]).toContain(join(saved, 'a.deb'));
});

it('a command over its limit ends with all its descendants, though they ignore SIGTERM', () => {
  // As in CI: Playwright, which SIGTERM ends, then a shell, apt-get and its two download methods.
  const method = command(
    'method',
    `trap '' TERM; echo $$ >> "$DIR/pids"; while :; do sleep 0.2; done`
  );
  const apt = command(
    'apt-get',
    `trap '' TERM; echo $$ >> "$DIR/pids"; ${method} & ${method} & wait`
  );
  const playwright = command('playwright', `echo $$ >> "$DIR/pids"; sh -c "${apt}; true"`);

  const start = Date.now();
  // The descendants hold the output open, so this returns only once they are gone.
  expect(run('run-limited.sh', '2', playwright).status).toBe(137);
  expect(Date.now() - start).toBeGreaterThanOrEqual(1900);
  const pids = readFileSync(join(dir, 'pids'), 'utf8').trim().split('\n').map(Number);
  expect(pids).toHaveLength(4);
  expect(pids.filter(isAlive)).toEqual([]);
});

it('a command within its limit keeps its exit status, and nothing waits for the limit', () => {
  const start = Date.now();
  expect(run('run-limited.sh', '30', 'bash', '-c', 'touch "$DIR/done"; exit 3').status).toBe(3);
  expect(existsSync(join(dir, 'done'))).toBe(true);
  expect(Date.now() - start).toBeLessThan(15_000);
});
