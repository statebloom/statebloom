// How the repository's scripts run another command: each throws when it does not exit 0.
import { spawnSync } from 'node:child_process';

/** Enough for a packed document or a compiled stylesheet; Node's default is 1 MiB. */
const MAX_OUTPUT = 64 * 1024 * 1024;

function assertSucceeded(result, cmd, args, cwd) {
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
}

/**
 * Runs a command and streams its output.
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} [cwd]
 */
export function runInherit(cmd, args, cwd = process.cwd()) {
  assertSucceeded(spawnSync(cmd, args, { cwd, stdio: 'inherit' }), cmd, args, cwd);
}

/**
 * Runs a command and returns its stdout without printing it. For reading a tarball entry: printing a packed
 * README or API.md would put documentation text in the log, and a line of it shaped like a compiler error
 * trips the runner's TypeScript problem matcher.
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} [cwd]
 */
export function runRead(cmd, args, cwd = process.cwd()) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: MAX_OUTPUT });
  if (result.stderr) process.stderr.write(result.stderr);
  assertSucceeded(result, cmd, args, cwd);
  return result.stdout;
}

/**
 * Runs a command, prints its output once it has ended, and returns its stdout.
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} [cwd]
 */
export function runCapture(cmd, args, cwd = process.cwd()) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: MAX_OUTPUT });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  assertSucceeded(result, cmd, args, cwd);
  return result.stdout;
}
