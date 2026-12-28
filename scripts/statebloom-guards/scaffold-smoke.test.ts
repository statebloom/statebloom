// The server step of the scaffold smoke (scripts/lib/boot-server.mjs) starts the server in a process
// group of its own, which Ctrl-C does not reach. Interrupting the step must take the server with it.

import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const BOOT_SERVER = new URL('../lib/boot-server.mjs', import.meta.url).href;
const project = mkdtempSync(join(tmpdir(), 'statebloom-boot-'));

/** A project whose `dev` script serves a page, prints Vite's "Local:" line and records its pid. */
writeFileSync(
  join(project, 'package.json'),
  JSON.stringify({ name: 'boot-fixture', private: true, scripts: { dev: 'node server.mjs' } })
);
writeFileSync(
  join(project, 'server.mjs'),
  [
    "import { writeFileSync } from 'node:fs';",
    "import { createServer } from 'node:http';",
    "const server = createServer((_, response) => response.end('ok'));",
    "server.listen(0, '127.0.0.1', () => {",
    "  writeFileSync('server.pid', String(process.pid));",
    '  console.log(`Local: http://127.0.0.1:${server.address().port}/`);',
    '});',
  ].join('\n')
);

afterAll(() => rmSync(project, { recursive: true, force: true }));

/** Whether any process of the group `pgid` is left. */
function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(process.platform === 'win32')('scaffold smoke server step', () => {
  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ] as const)('leaves no server behind on %s', async (signal, status) => {
    const step = [
      `import { bootCheck } from ${JSON.stringify(BOOT_SERVER)};`,
      `await bootCheck(${JSON.stringify(project)}, 'dev', () => {`,
      "  console.log('SERVING');",
      '  return new Promise(() => {});',
      '});',
    ].join('\n');
    const child = spawn(process.execPath, ['--input-type=module', '--eval', step], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const exited = once(child, 'exit');
    let group: number | undefined;
    try {
      let out = '';
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
      await vi.waitFor(() => expect(out).toContain('SERVING'), { timeout: 30_000 });
      const server = readFileSync(join(project, 'server.pid'), 'utf8');
      group = Number(execFileSync('ps', ['-o', 'pgid=', '-p', server], { encoding: 'utf8' }));
      expect(groupAlive(group)).toBe(true);

      child.kill(signal);
      expect(await exited).toEqual([status, null]);
      await vi.waitFor(() => expect(groupAlive(group!)).toBe(false), { timeout: 10_000 });
    } finally {
      child.kill('SIGKILL');
      if (group !== undefined && groupAlive(group)) process.kill(-group, 'SIGKILL');
    }
  });
});
