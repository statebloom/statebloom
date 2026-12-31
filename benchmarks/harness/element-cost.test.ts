// The element-cost scenario is measured only when asked for, and never in CI.
// `pnpm bench:element-cost --smoke` plays it in a browser.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './config.mjs';

const run = (...args: string[]) =>
  spawnSync(process.execPath, [join(REPO_ROOT, 'benchmarks/element-cost/run.mjs'), ...args], {
    encoding: 'utf8',
    // A browser that was started would not be found, which exits 2.
    env: { ...process.env, CI: 'true', PLAYWRIGHT_BROWSERS_PATH: '/nonexistent' },
  });

describe('element-cost run', () => {
  it('measures only with --measure', () => {
    const { status, stderr } = run();
    expect(stderr).toContain('pass either --smoke or --measure');
    expect(status).toBe(2);
  });

  it('is refused in CI before a browser starts', () => {
    const { status, stderr, stdout } = run('--measure');
    expect(stderr).toContain('timing never runs in CI');
    expect(stdout).toBe('');
    expect(status).toBe(1);
  });
});
