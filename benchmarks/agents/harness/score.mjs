// benchmarks/agents/harness/score.mjs — what the log of a run says, beside the hidden test.

import { spawnSync } from 'node:child_process';
import { delimiter } from 'node:path';

/**
 * @typedef {{ at: number, tokens: number }} Turn
 * @typedef {{ at: number, codes: string[], command: string, status: number }} Command
 */

const VERIFY = /\b(?:run )?(?:statebloom-)?verify\b/;

/**
 * The turns and tokens until `npm run verify` first passed, or null when it never did. The turn that started the
 * command is counted: its answer ended before the command did.
 *
 * @param {Turn[]} turns
 * @param {Command[]} commands
 */
export function effortUntilVerified(turns, commands) {
  const verified = commands.find(({ command, status }) => status === 0 && VERIFY.test(command));
  if (verified === undefined) return null;
  const before = turns.filter(({ at }) => at <= verified.at);
  return { tokens: before.reduce((sum, turn) => sum + turn.tokens, 0), turns: before.length };
}

/** `env` without what leads to the repository: its programs on the PATH, and what npm or pnpm set to start the eval. */
export function withoutRepository(env, repository) {
  const path = (env.PATH ?? '').split(delimiter).filter((entry) => !entry.startsWith(repository));
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(
        ([name, value]) => !/^(?:npm|pnpm)_/i.test(name) && !value.includes(repository)
      )
    ),
    PATH: path.join(delimiter),
  };
}

/** Whether the transcript names the repository or the eval's own files. */
export function wasNearRepository(transcript, repository) {
  return transcript.includes(repository) || /benchmarks\/agents\b/.test(transcript);
}

/**
 * What `statebloom-verify --json` says about the project as it was handed in: the step that failed and the findings.
 *
 * @param {string} dir
 */
export function readVerify(dir) {
  const { error, stdout } = spawnSync('npx', ['--no', '--', 'statebloom-verify', '--json'], {
    cwd: dir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (error) throw error;
  const report = JSON.parse(stdout);
  if (report.version !== 1)
    throw new Error(`statebloom-verify --json has version ${report.version}`);
  return {
    failedAt: report.failedAt ?? null,
    findings: report.steps.flatMap(({ findings, name }) =>
      findings.map(({ code, message, rule }) => ({
        code,
        message: message.slice(0, 300),
        rule,
        step: name,
      }))
    ),
    ok: report.ok,
  };
}
