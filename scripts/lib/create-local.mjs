// create-local.mjs: scaffold a StateBloom app from this checkout's own packages, with no registry.
//
// None of the packages is published yet, so a project scaffolded by `create-statebloom` cannot
// install its `@statebloom/*` dependencies from npm. `createLocalProject` packs the built packages
// the scaffold reaches into tarballs, runs the real `create-statebloom` code path, and points the
// new project at the tarballs. Two callers share it, so what Getting Started tells a reader to run
// is what CI runs:
//   - `pnpm create:local <dir>` (scripts/create-statebloom-local.mjs), the command Getting Started's
//     "Today, from a checkout" block prints (the list lives in ./checkout-steps.mjs);
//   - `pnpm smoke:create-statebloom` (scripts/create-statebloom-smoke.mjs), which then installs,
//     builds, lints, tests and runs the project.
// Packing is `pnpm pack`, not `npm pack`: only pnpm rewrites the `workspace:*` internal deps of
// `@statebloom/store` and `@statebloom/observe` to installable pinned versions.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VENDOR_PATH } from './vendor-view.mjs';

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');

// The internal packages the install of either project can reach: the declared @statebloom/* and
// statebloom-lint-preset dependencies plus their workspace-internal dependencies
// (@statebloom/boundaries and @statebloom/observe, through @statebloom/store and
// @statebloom/view). Build order matters:
// each package's tsconfig `references` only its own upstream deps, and `build` is plain `tsc` (not
// `tsc -b`), so a dependency's dist/ must exist before its dependents type-check against it. This
// list is in topological order (core -> boundaries -> observe -> view -> store, router, ui);
// statebloom-lint-preset has no internal deps but has its own build (it compiles oxlint/preset.ts
// to dist/oxlint/preset.js; see the smoke header).
// @statebloom/devtools is not listed: the template neither declares nor reaches it.
export const PACKAGES = [
  { name: '@statebloom/core', build: true },
  { name: '@statebloom/boundaries', build: true },
  { name: '@statebloom/observe', build: true },
  { name: '@statebloom/view', build: true },
  { name: '@statebloom/store', build: true },
  // @statebloom/router and @statebloom/ui: the application declares both, and the `--minimal` project
  // neither. They are packed and pinned for both, so that `pnpm add @statebloom/router` in a minimal
  // project made from a checkout installs it. Their only internal reference is a peer on
  // @statebloom/view, built above.
  { name: '@statebloom/router', build: true },
  { name: '@statebloom/ui', build: true },
  { name: 'statebloom-lint-preset', build: true },
  // @statebloom/template-check: the check of html`` templates, a devDependency. Plain `.mjs`, no build.
  { name: '@statebloom/template-check', build: false },
  // @statebloom/vite-hmr: the versioned Vite plugin behind state-preserving defineView HMR. A
  // devDependency: `apply: 'serve'` means it never runs in a production build. Its only internal
  // reference is a peer on @statebloom/view, satisfied by the scaffold's own dependency, so its
  // build order relative to it does not matter.
  { name: '@statebloom/vite-hmr', build: true },
  // @statebloom/testing: the adopter-facing component testing kit (registry-safe fresh tags,
  // fixture mount/cleanup, connect/disconnect/reconnect, an opt-in DOM-shims setup entry). A
  // devDependency, never in a production build, with no @statebloom/* dependency of its own. The
  // scaffold's component test (hello-counter.test.ts) imports it directly, which proves the
  // template's `"@statebloom/testing": "^0.1.0"` devDependency resolves and works outside the
  // monorepo.
  { name: '@statebloom/testing', build: true },
];

/** Run a command, streaming its output live (for steps whose full output must be inspectable). */
export function runInherit(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} (cwd=${cwd}) exited with code ${result.status}`);
  }
}

/** Run a command, capturing stdout (for steps whose output we need to parse) while still printing it. */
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

const CLI_PATH = join(repoRoot, 'packages/create-statebloom/bin/create-statebloom.mjs');
const VENDOR_FILE = join(repoRoot, 'packages/create-statebloom/template', VENDOR_PATH);

/**
 * Fail, naming each package, when one of the packages (or the scaffolder) has no build output: a
 * tarball packed without it would install and then fail inside the new project, far from the cause.
 */
export async function assertBuilt() {
  const packagesDir = join(repoRoot, 'packages');
  const dirsByName = new Map();
  for (const entry of await readdir(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      const manifest = JSON.parse(
        await readFile(join(packagesDir, entry.name, 'package.json'), 'utf8')
      );
      dirsByName.set(manifest.name, join(packagesDir, entry.name));
    } catch {
      // not a package directory
    }
  }
  const unbuilt = PACKAGES.filter(({ build, name }) => {
    const dir = dirsByName.get(name);
    return dir === undefined || (build && !existsSync(join(dir, 'dist')));
  }).map(({ name }) => name);
  if (!existsSync(CLI_PATH) || !existsSync(VENDOR_FILE)) unbuilt.push('create-statebloom');
  if (unbuilt.length > 0) {
    throw new Error(`not built: ${unbuilt.join(', ')}. Run \`pnpm build\` in ${repoRoot} first.`);
  }
}

/** Pack every package in PACKAGES into `tarballDir`; returns `{ [name]: absolute tarball path }`. */
export async function packPackages(tarballDir) {
  const tarballPaths = {};
  for (const pkg of PACKAGES) {
    console.log(`\n[pack] ${pkg.name}`);
    const output = runCapture(
      'pnpm',
      ['--filter', pkg.name, 'pack', '--pack-destination', tarballDir],
      repoRoot
    );
    const lines = output
      .trim()
      .split('\n')
      .filter((line) => line.trim().length > 0);
    const tarballPath = lines.at(-1)?.trim();
    if (!tarballPath || !tarballPath.endsWith('.tgz')) {
      throw new Error(
        `could not parse tarball path for ${pkg.name} from pnpm pack output:\n${output}`
      );
    }
    tarballPaths[pkg.name] = tarballPath;
  }
  return tarballPaths;
}

/** Scaffold `projectDir` with the compiled `create-statebloom` CLI, as `npm create statebloom` will. */
export function scaffoldProject(projectDir, { minimal = false } = {}) {
  const args = minimal ? ['--minimal', projectDir] : [projectDir];
  console.log(
    `\n[scaffold] node packages/create-statebloom/bin/create-statebloom.mjs ${args.join(' ')}`
  );
  runInherit('node', [CLI_PATH, ...args], repoRoot);
}

/**
 * Point the internal package names at the packed tarballs without touching the scaffold's
 * package.json. None of these packages is on a registry, so the install needs a redirect;
 * a pnpm `overrides` entry is one that only applies where the graph already asks for the name (the
 * template's own declarations, or @statebloom/store's and @statebloom/view's dependencies on
 * @statebloom/boundaries/@statebloom/observe/@statebloom/core). The layout is pinned to pnpm's
 * defaults explicitly (isolated, no shameful hoisting) so a user-level pnpm config cannot loosen it.
 * The values are JSON strings, which YAML reads verbatim. The lines are appended to the scaffold's
 * own pnpm-workspace.yaml, so its settings (`allowBuilds` for @ast-grep/cli's install script) are
 * installed with exactly as an adopter gets them.
 *
 * That includes the scaffold's release-age cooldown. The scaffold's own ranges resolve fresh here,
 * so pnpm installs the newest in-range version at least `minimumReleaseAge` old, and fails the
 * install with `ERR_PNPM_NO_MATURE_MATCHING_VERSION` naming the package when no in-range version
 * is. That covers every transitive dependency too, and holds under pnpm 10 and 11, which the smoke
 * may run under depending on the machine.
 */
export async function pinTarballsViaOverrides(projectDir, tarballPaths) {
  const overrides = PACKAGES.map(
    ({ name }) => `  ${JSON.stringify(name)}: ${JSON.stringify(`file:${tarballPaths[name]}`)}`
  );
  const workspaceYamlPath = join(projectDir, 'pnpm-workspace.yaml');
  const scaffolded = await readFile(workspaceYamlPath, 'utf8');
  const workspaceYaml = [
    scaffolded.trimEnd(),
    '',
    '# Appended by scripts/lib/create-local.mjs: tarballs packed from a StateBloom checkout stand in',
    '# for the registry. Delete everything from `nodeLinker` down once the packages are published.',
    'nodeLinker: isolated',
    'shamefullyHoist: false',
    'overrides:',
    ...overrides,
    '',
  ].join('\n');
  await writeFile(workspaceYamlPath, workspaceYaml, 'utf8');
  console.log(`\n[pin-tarballs] wrote ${workspaceYamlPath}:\n${workspaceYaml}`);
}

/** The install a reader runs in the new project (`pnpm install`); `extraArgs` only adds flags. */
export function installInApp(projectDir, extraArgs = []) {
  runInherit('pnpm', ['install', ...extraArgs], projectDir);
}

/**
 * Pack, scaffold and pin: leaves `projectDir` ready for `pnpm install`. `onStep` is told which of
 * 'pack', 'scaffold' and 'pin-tarballs' is about to run, so the smoke can name the failing step.
 * Returns the packed tarballs; pass them as `tarballs` to make another project from the same packs.
 *
 * @param {string} projectDir
 * @param {string} tarballDir
 * @param {{ minimal?: boolean, onStep?: (step: string) => void, tarballs?: Record<string, string> }} [options]
 */
export async function createLocalProject(
  projectDir,
  tarballDir,
  { minimal = false, onStep = () => {}, tarballs } = {}
) {
  let tarballPaths = tarballs;
  if (tarballPaths === undefined) {
    await mkdir(tarballDir, { recursive: true });
    onStep('pack');
    tarballPaths = await packPackages(tarballDir);
  }
  onStep('scaffold');
  scaffoldProject(projectDir, { minimal });
  onStep('pin-tarballs');
  await pinTarballsViaOverrides(projectDir, tarballPaths);
  return tarballPaths;
}
