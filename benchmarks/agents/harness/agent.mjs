// benchmarks/agents/harness/agent.mjs — the program that gives a model its tools and its turns. One program for all
// models, so that a turn and a token mean the same in each run: `omp` (https://omp.sh), which takes a model of any
// provider and prints each message with its usage as a line of JSON. Everything it would read from the user is off:
// it runs under a profile of its own, whose login is the one thing to set up (README.md).

import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createWriteStream } from 'node:fs';
import { LIMITS } from '../config.mjs';

export const PROFILE = 'statebloom-eval';

/** @typedef {{ at: number, tokens: number }} Turn One answer of the model, with the tokens it cost. */

/** The name and version of the harness, for the results. */
export function describeAgent() {
  const { error, stdout } = spawnSync('omp', ['--version'], { encoding: 'utf8' });
  if (error)
    throw new Error('`omp` is not installed; benchmarks/agents/README.md says how to set it up.');
  return stdout.trim();
}

/**
 * Reads one line of `omp --mode json`: an answer of the model, or null for anything else. Tokens are those the
 * provider had to work on: what it wrote and the input that was not in its cache. The cached part is the same text
 * again on each turn, and grows with the number of turns, which is measured by itself.
 *
 * @param {string} line
 */
export function readEvent(line) {
  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return null;
  }
  const { message, type } = event ?? {};
  if (type !== 'message_end' || message?.role !== 'assistant') return null;
  const { cacheWrite = 0, input = 0, output = 0 } = message.usage ?? {};
  return {
    model: [message.provider, message.model].filter(Boolean).join('/'),
    stopReason: message.stopReason,
    tokens: cacheWrite + input + output,
  };
}

/**
 * Gives `prompt` to `model` in the project at `dir`, and resolves when it ends its work or reaches a limit.
 *
 * @param {{ dir: string, env: NodeJS.ProcessEnv, model: string, prompt: string, transcript: string }} options
 * @returns {Promise<{ endedBy: 'agent' | 'error' | 'time' | 'turns', models: string[], turns: Turn[] }>}
 */
export function runAgent({ dir, env, model, prompt, transcript }) {
  const child = spawn(
    'omp',
    ['--print', '--mode', 'json', '--no-session', '--no-title', '--auto-approve']
      .concat('--profile', PROFILE, '--model', model, '--cwd', dir)
      .concat('--max-time', `${LIMITS.minutes}m`, prompt),
    { cwd: dir, detached: true, env, stdio: ['ignore', 'pipe', 'inherit'] }
  );
  const log = createWriteStream(transcript);
  /** @type {Turn[]} */
  const turns = [];
  const models = new Set();
  /** @type {'agent' | 'error' | 'time' | 'turns' | undefined} */
  let endedBy;
  let last;
  const stop = (reason) => {
    endedBy ??= reason;
    // The group: the agent may have started a server.
    if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
  };
  const timer = setTimeout(() => stop('time'), (LIMITS.minutes + 1) * 60_000);
  createInterface({ input: child.stdout }).on('line', (line) => {
    log.write(`${line}\n`);
    const answer = readEvent(line);
    // A failed request is tried again and is no turn.
    if (answer === null || answer.stopReason === 'error') return;
    last = answer;
    models.add(answer.model);
    turns.push({ at: Date.now(), tokens: answer.tokens });
    if (turns.length >= LIMITS.turns && answer.stopReason !== 'stop') stop('turns');
  });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (status) => {
      clearTimeout(timer);
      log.end();
      endedBy ??= status === 0 && last?.stopReason === 'stop' ? 'agent' : 'error';
      resolve({ endedBy, models: [...models], turns });
    });
  });
}
