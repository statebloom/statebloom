#!/usr/bin/env node
// @statebloom/testing pack/install smoke. Proves the package's public API works outside the pnpm
// workspace: builds it, `pnpm pack`s it into an OS scratch dir (never the repo tree), installs the
// tarball plus vitest/happy-dom into a throwaway `type: module` project via a real `npm install`
// held to the workspace's release-age cooldown (`--before`, see `readPackCheckInstall`),
// and runs a real Vitest suite there that imports `@statebloom/testing` +
// `@statebloom/testing/setup`, mounts a trivial custom element, and asserts.
//
// Follows the pattern of `scripts/statebloom-pack-check.mjs`/`scripts/create-statebloom-smoke.mjs`
// (`pnpm pack`, then a real out-of-workspace `npm install`), scoped to this one dependency-free
// package rather than the publish closure: @statebloom/testing is not a member of that closure
// (its devDependencies include no `@statebloom/*`).
//
// Not run by `.github/workflows/ci.yml`: it is on demand (`pnpm pack:check:testing`), placed for the
// Actions-minutes budget like the neighbouring `statebloom-pack-check`/`create-statebloom-smoke`
// scripts. A real `npm install` against the public
// registry (vitest, happy-dom) costs wall-clock time and network I/O; the script proves the
// packaging/publish story for this one package and does not gate every push.
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sweepPreservedScratchDirs } from './lib/scratch-dir-retention.mjs';
import { CONSUMER_VERSIONS, readPackCheckInstall } from './lib/statebloom-publish.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, '..');

const PACKAGE_NAME = '@statebloom/testing';

/** Run a command, streaming its output live; throw on non-zero exit. */
function runInherit(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
}

/** Run a command, capturing stdout (still printing it); throw on non-zero exit. */
function runCapture(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
  return result.stdout ?? '';
}

function buildPackage() {
  console.log(`\n[build] ${PACKAGE_NAME}`);
  runInherit('pnpm', ['--filter', PACKAGE_NAME, 'run', 'build'], repoRoot);
}

function packPackage(tarballDir) {
  console.log(`\n[pack] ${PACKAGE_NAME}`);
  const output = runCapture(
    'pnpm',
    ['--filter', PACKAGE_NAME, 'pack', '--pack-destination', tarballDir],
    repoRoot
  );
  const lines = output
    .trim()
    .split('\n')
    .filter((line) => line.trim().length > 0);
  const tarballPath = lines.at(-1)?.trim();
  if (!tarballPath || !tarballPath.endsWith('.tgz')) {
    throw new Error(
      `could not parse tarball path for ${PACKAGE_NAME} from pnpm pack output:\n${output}`
    );
  }
  return tarballPath;
}

const CONSUMER_TEST_SOURCE = `import { describe, expect, it } from 'vitest';
import { cleanup, freshTag, mount } from '@statebloom/testing';
import { installDomShims } from '@statebloom/testing/setup';

installDomShims();

describe('@statebloom/testing pack/install smoke', () => {
  it('mounts a trivial custom element and cleans it up', () => {
    const tag = freshTag();
    customElements.define(
      tag,
      class extends HTMLElement {
        connectedCallback() {
          this.textContent = 'hello from a packed tarball';
        }
      }
    );

    const { el } = mount(tag);
    if (!document.body.contains(el)) {
      throw new Error('mount() did not connect the element to the DOM');
    }
    expect(el.textContent).toBe('hello from a packed tarball');

    cleanup();
    if (document.body.contains(el)) {
      throw new Error('cleanup() did not remove the mounted fixture');
    }
  });

  it('installDomShims() installed a working ResizeObserver stub', () => {
    expect(typeof ResizeObserver).toBe('function');
    const ro = new ResizeObserver(() => {});
    expect(() => ro.observe(document.body)).not.toThrow();
    ro.disconnect();
  });
});
`;

async function installAndTestSmoke(scratchRoot, tarballPath) {
  const projectDir = join(scratchRoot, 'statebloom-testing-consumer');
  await mkdir(projectDir, { recursive: true });

  const consumerPkgJson = {
    name: 'statebloom-testing-pack-check-consumer',
    version: '0.0.0',
    private: true,
    type: 'module',
    scripts: {
      test: 'vitest run',
    },
    devDependencies: {
      '@statebloom/testing': `file:${tarballPath}`,
      'happy-dom': CONSUMER_VERSIONS['happy-dom'],
      vitest: CONSUMER_VERSIONS.vitest,
    },
  };
  await writeFile(
    join(projectDir, 'package.json'),
    `${JSON.stringify(consumerPkgJson, null, 2)}\n`,
    'utf8'
  );
  await writeFile(
    join(projectDir, 'vitest.config.ts'),
    `import { defineConfig } from 'vitest/config';\n\nexport default defineConfig({\n  test: { environment: 'happy-dom' },\n});\n`,
    'utf8'
  );
  await writeFile(join(projectDir, 'smoke.test.ts'), CONSUMER_TEST_SOURCE, 'utf8');

  const install = readPackCheckInstall(repoRoot);
  console.log(
    `\n[install] npm ${install.args.join(' ')} (tarball + vitest + happy-dom, real registry)`
  );
  try {
    runInherit('npm', install.args, projectDir);
  } catch (error) {
    throw new Error(`${error.message}\n${install.hint}`);
  }

  console.log('\n[test] npm test (real Vitest run against the packed tarball)');
  runInherit('npm', ['test'], projectDir);
}

const SCRATCH_PREFIX = 'statebloom-testing-pack-check-';

async function main() {
  // reclaim old preserved scratch dirs from earlier failed runs before creating this run's
  // own. See scratch-dir-retention.mjs for why this is count-based and scoped to this exact prefix.
  await sweepPreservedScratchDirs({ prefix: SCRATCH_PREFIX, root: tmpdir() });
  const scratchRoot = await mkdtemp(join(tmpdir(), SCRATCH_PREFIX));
  // Printed unconditionally, before anything can fail, so a broken run still says where to look.
  console.log(`[statebloom-testing-pack-check] scratch root: ${scratchRoot}`);

  const tarballDir = join(scratchRoot, 'tarball');
  await mkdir(tarballDir, { recursive: true });

  /** @type {string | null} */
  let failedStep = null;
  try {
    failedStep = 'build';
    buildPackage();

    failedStep = 'pack';
    const tarballPath = packPackage(tarballDir);

    failedStep = 'install-and-test-smoke';
    await installAndTestSmoke(scratchRoot, tarballPath);

    failedStep = null;
    console.log(`\n[statebloom-testing-pack-check] all steps passed — cleaning up ${scratchRoot}`);
    await rm(scratchRoot, { recursive: true, force: true });

    console.log(
      JSON.stringify({
        verdict: 'ok',
        failedStep: null,
        scratchRoot: null,
        package: PACKAGE_NAME,
        generatedAt: new Date().toISOString(),
      })
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n[statebloom-testing-pack-check] FAILED at step "${failedStep}": ${message}`);
    console.error(
      `[statebloom-testing-pack-check] scratch directory preserved for post-mortem: ${scratchRoot}`
    );
    console.log(
      JSON.stringify({
        verdict: 'failed',
        failedStep,
        scratchRoot,
        error: message,
        generatedAt: new Date().toISOString(),
      })
    );
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[statebloom-testing-pack-check] unhandled error:', error);
  process.exitCode = 1;
});
