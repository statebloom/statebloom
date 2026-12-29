#!/usr/bin/env node
// Runs the tests the changes since origin/main can affect (scripts/lib/change-scope.mjs). `just
// test-changed` starts it by hand, before a push; CI and `pnpm test` run everything.
//
// Usage: node scripts/test-changed.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { testScope } from './lib/change-scope.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

function run(...args) {
  const { status } = spawnSync('pnpm', args, { stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}

/** @type {string | null} */
let base = null;
try {
  base = git('merge-base', 'origin/main', 'HEAD');
} catch {
  console.log('test-changed: no origin/main to compare with; running every test');
}

// Committed and uncommitted changes since `base`, and files git does not track yet.
const files =
  base === null
    ? []
    : [
        git('diff', '--name-only', '--no-renames', base),
        git('ls-files', '--others', '--exclude-standard'),
      ]
        .join('\n')
        .split('\n')
        .filter(Boolean);
const scope = base === null ? 'all' : testScope(files);
console.log(`test-changed: ${files.length} changed file(s), scope ${scope}`);

if (scope === 'all') {
  run('test');
} else if (scope === 'docs') {
  run('--filter', 'create-statebloom...', 'run', 'build');
  run('--filter', 'create-statebloom', 'run', 'test');
} else {
  const changed = `...[${base}]`;
  // A changed root Markdown file selects the root package, whose scripts run everything.
  const noRoot = ['--filter', '!statebloom-workspace'];
  // A trailing `...` adds the dependencies, which the tests import built. create-statebloom is
  // there for the documentation files a change may also hold.
  run('--filter', `${changed}...`, '--filter', 'create-statebloom...', ...noRoot, 'run', 'build');
  run('--filter', changed, '--filter', 'create-statebloom', ...noRoot, 'run', 'test');
}
