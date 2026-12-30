// scripts/lib/boot-server.mjs — the server step of the scaffold smoke
// (scripts/check-create-statebloom-smoke.mjs), apart so that a test can interrupt it.

import { execFileSync, spawn } from 'node:child_process';
import { constants as osConstants } from 'node:os';
import { stripVTControlCharacters } from 'node:util';

const DEV_SERVER_READY_TIMEOUT_MS = 60_000;
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/**
 * Boots `pnpm run <script> --host --port 0`, for the `dev` or `preview` script (port 0 = OS-assigned free port), parses the bound URL out
 * of Vite's stdout (never assumed or hardcoded), curls it, runs `whileRunning(url)` against the
 * live server, then kills the exact PID `spawn` returned for this process group. It never kills by
 * `pkill -f` pattern: a pattern-matched kill inside a just-invoked script can match its own
 * wrapping shell process, which then looks like the target process failing. The group is its own,
 * so Ctrl-C does not reach it: while the server lives, SIGINT, SIGTERM and SIGHUP kill it first.
 */
export async function bootCheck(projectDir, script, whileRunning) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('pnpm', ['run', script, '--host', '--port', '0'], {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true, // own process group, so cleanup can kill Vite's child too, still by exact pid
    });

    let stdoutBuf = '';
    let settled = false;

    const killProcessGroup = () => {
      for (const signal of SIGNALS) process.removeListener(signal, interrupted);
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // already dead
      }
    };

    // A signal skips the `finally` below.
    const interrupted = (signal) => {
      killProcessGroup();
      process.exit(128 + osConstants.signals[signal]);
    };
    for (const signal of SIGNALS) process.on(signal, interrupted);

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessGroup();
      reject(
        new Error(
          `the ${script} server did not print a "Local:" URL within ${DEV_SERVER_READY_TIMEOUT_MS}ms. stdout so far:\n${stdoutBuf}`
        )
      );
    }, DEV_SERVER_READY_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stdoutBuf += text;
      process.stdout.write(`[${script}] ${text}`);
      if (settled) return;

      // Vite colours its banner when `CI` is set, putting escape sequences inside the URL itself.
      const match = stripVTControlCharacters(stdoutBuf).match(/Local:\s+(https?:\/\/\S+)/);
      if (!match) return;
      settled = true;
      clearTimeout(timer);
      const url = match[1];

      (async () => {
        try {
          const httpCode = execFileSync(
            'curl',
            ['-sS', '-o', '/dev/null', '-w', '%{http_code}', url],
            { encoding: 'utf8' }
          ).trim();
          console.log(`\n[boot] curl ${url} -> HTTP ${httpCode}`);
          if (httpCode !== '200') {
            throw new Error(`curl ${url} returned HTTP ${httpCode}, expected 200`);
          }
          await whileRunning(url);
          resolvePromise(undefined);
        } catch (error) {
          reject(error);
        } finally {
          killProcessGroup();
        }
      })();
    });

    child.stderr.on('data', (chunk) => {
      process.stderr.write(`[${script}:stderr] ${chunk.toString('utf8')}`);
    });

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killProcessGroup();
      reject(error);
    });

    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // What `pnpm` started may outlive it.
      killProcessGroup();
      reject(
        new Error(
          `the ${script} server exited early (code=${code}, signal=${signal}) before printing a "Local:" URL. stdout so far:\n${stdoutBuf}`
        )
      );
    });
  });
}
