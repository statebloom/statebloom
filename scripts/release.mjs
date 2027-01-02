#!/usr/bin/env node
// StateBloom release: the one command that publishes. In order, stopping at the first failure:
//   0. inside GitHub Actions, the source gate (`publishSourceFindings` in
//      scripts/lib/publish.mjs): a real publish runs only in the repository
//      `PUBLIC_REPO` names, the one npm checks each provenance attestation against, and only from
//      `PUBLISH_REF` (`main`). Checked before anything is built; outside GitHub Actions there is
//      nothing to check. Then the conformance gate (`releaseFindings` in
//      scripts/conformance/evidence.mjs): every gallery section has a complete conformance record
//      whose review and screen reader entries were made against the sources being released, and no
//      entry says `fail`, or leaves a question `not-tested`, without the owner's approval. Once that
//      holds, the accessibility conformance report has to be the one of these records and versions
//      (`reportFindings` in scripts/conformance/report.mjs). Then the changeset gate
//      (`pendingChangesetFindings`): no changeset is pending, since a publish with one ships its change
//      under a version whose changelog does not have it;
//   1. `pnpm run check:pack` packs every package in `PUBLIC_PACKAGES` (each `prepack` builds it),
//      checks the tarballs and installs them into a clean project;
//   2. `releaseCheck` over the workspace manifests: no package in `PUBLIC_PACKAGES` is still
//      `"private": true`, every workspace package a public package needs at run time is public
//      too, and no unlisted package would publish. Also here, `starterReleaseFindings`:
//      create-statebloom's template ranges accept the versions of the workspace, and no pending
//      changeset releases something a new project gets without releasing create-statebloom;
//   3. `pnpm changeset publish`, with any arguments given to this script (for example `--otp`),
//      and with lifecycle scripts off (`pnpm_config_ignore_scripts`), so it publishes the output
//      step 1 built and checked. `changeset publish` publishes the packages of one dependency
//      level in parallel, and it orders levels by run-time dependencies only: `@statebloom/view`
//      and `@statebloom/store` share a level although store's build type-checks
//      against view's `dist/`, so running each `prepack` there would race view's `clean-dist`
//      against store's build. Step 1 builds in `PUBLIC_PACKAGES` order, one at a time.
//
// Under pnpm, `changeset publish` publishes each package with `pnpm publish`. Inside GitHub Actions
// with `id-token: write`, `pnpm publish` exchanges the job's OIDC token for a short-lived npm token
// (trusted publishing), and with `PNPM_CONFIG_PROVENANCE=true` it attaches a provenance
// attestation or fails.
//
// .github/workflows/publish.yml splits a real publish in two, so the job holding `id-token: write`
// installs, builds and runs nothing from the workspace's dependencies:
//   - `pnpm release --pack-only <dir>` runs steps 0 to 2, then, in place of step 3,
//     `pnpm changeset pack --out-dir <dir>` with lifecycle scripts off: it packs the output step 1
//     built into `<dir>/packages/` (`workspace:` specifiers rewritten, as `pnpm publish` does) and
//     writes `<dir>/publish-plan.json`, the packages whose version is not on the registry yet, in
//     the dependency levels `changeset publish` would publish them in. It publishes nothing.
//   - `node scripts/release.mjs --publish-packed <dir>` runs step 0, then
//     `npm publish <tarball> --ignore-scripts` for each package in that plan, in plan order, with
//     the plan's `--access` and `--tag`, stopping at the first failure. It builds nothing, runs no
//     lifecycle script, and imports nothing outside this repository, so it runs without
//     `pnpm install`. Inside GitHub Actions with `id-token: write`, `npm publish` makes the
//     trusted-publishing exchange, and with `NPM_CONFIG_PROVENANCE=true` it attaches a provenance
//     attestation or fails. No git tag is created.
//
// `pnpm release --dry-run` publishes nothing. Step 0 does not stop it. Step 2 fails on closure and
// unlisted-package findings and lists, without failing, what blocks a real publish: each package
// still `"private": true`, and a repository, ref, conformance record or pending changeset step 0
// would refuse. Step 3
// becomes `pnpm publish --dry-run` for each package in `PUBLIC_PACKAGES`, in that order, from its
// directory, with lifecycle scripts off: it packs the output step 1 built exactly as the publish
// would (`workspace:` specifiers rewritten, which `npm publish` would not do) and prints each
// `<name>@<version>` and the registry it would go to. `changeset publish` has no dry run.
//
// `--prerelease <n>` beside `--dry-run` or `--pack-only <dir>` makes `0.1.0-next.<n>` (ADR-0040,
// Decision 4). `stagePrerelease` (scripts/lib/prerelease.mjs) writes that version into the checkout before
// step 1 and takes it out at the end. Its rules differ in three places:
//   - the conformance, report and changeset gates list what they find and stop nothing. They stop every
//     other release, so they still hold 0.1.0 back. `--publish-packed` takes the lenient rule only when
//     every version in the plan is a prerelease;
//   - every package gets the npm tag `next`. `--publish-packed` refuses a plan that gives a prerelease any
//     other tag, before it publishes anything;
//   - there is no step 3: a prerelease is published by the workflow, with provenance, or not at all. A
//     release refuses manifests that hold a prerelease version, which step 3 would publish as `latest`.
//
// Usage: `pnpm release [--dry-run [--prerelease <n>] | --pack-only <dir> [--prerelease <n>] |
// --publish-packed <dir> | <changeset publish arguments>]`, from the repository root, after
// `pnpm run version-packages` has been committed. Exit: 0 when the publish, pack or dry run succeeded;
// 1 when a step failed, with the step named.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEvidence, releaseFindings as conformanceFindings } from './conformance/evidence.mjs';
import { reportFindings } from './conformance/report.mjs';
import { stagePrerelease, tagPackedPrerelease } from './lib/prerelease.mjs';
import {
  FIRST_RELEASE,
  isPrerelease,
  packedReleases,
  pendingChangesetFindings,
  PRERELEASE_TAG,
  prereleaseTagFindings,
  PUBLIC_PACKAGES,
  publishSourceFindings,
  readWorkspaceManifests,
  releaseArguments,
  releaseCheck,
  versionFindings,
} from './lib/publish.mjs';
import { readChangesets, starterReleaseFindings } from './statebloom-guards/starter-release.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Step 3 of a dry run, per package. Lifecycle scripts are off through the environment. */
const PUBLISH_DRY_RUN_ARGS = ['publish', '--dry-run', '--no-git-checks'];

/** Run a command in `dir` (repository-relative) with inherited stdio; true when it exited 0. */
function run(cmd, args, env = process.env, dir = '.') {
  console.log(`\n[release] ${cmd} ${args.join(' ')}${dir === '.' ? '' : `  (in ${dir})`}`);
  const result = spawnSync(cmd, args, { cwd: join(repoRoot, dir), env, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status === 0;
}

/**
 * The releases of the plan `--pack-only` wrote into `dir`, or why it cannot be read.
 *
 * @param {string} dir
 * @returns {{ releases: import('./lib/publish.mjs').PackedRelease[], problem?: string }}
 */
function readPlan(dir) {
  try {
    const file = JSON.parse(readFileSync(join(dir, 'publish-plan.json'), 'utf8'));
    return { releases: packedReleases(file) };
  } catch (error) {
    return { releases: [], problem: /** @type {Error} */ (error).message };
  }
}

/**
 * `--publish-packed <dir>`: `npm publish` each tarball of the plan, in plan order, stopping at the
 * first failure.
 *
 * @param {string} dir An absolute path.
 * @param {ReturnType<typeof readPlan>} plan
 */
function publishPacked(dir, { releases, problem }) {
  if (problem !== undefined) {
    console.error('\n[release] FAILED at step "publish-plan"; nothing was published:');
    console.error(`  - ${problem}`);
    return 1;
  }
  const wrongTags = prereleaseTagFindings(releases);
  if (wrongTags.length > 0) {
    console.error('\n[release] FAILED at step "npm-tag"; nothing was published:');
    for (const finding of wrongTags) console.error(`  - ${finding}`);
    return 1;
  }
  if (releases.length === 0) {
    console.log('\n[release] the publish plan lists no package: every version is on the registry.');
    return 0;
  }
  for (const [index, release] of releases.entries()) {
    const tarball = join(dir, release.tarball);
    const args = ['publish', tarball, '--access', release.access, '--tag', release.tag];
    if (!run('npm', [...args, '--ignore-scripts'])) {
      const published = releases.slice(0, index).map(({ name, version }) => `${name}@${version}`);
      console.error(
        `\n[release] FAILED at step "publish" for ${release.name}@${release.version}; ` +
          `published before it: ${published.length > 0 ? published.join(', ') : 'nothing'}.`
      );
      return 1;
    }
  }
  console.log(`\n[release] published ${releases.length} packages.`);
  return 0;
}

function main() {
  let mode;
  try {
    mode = releaseArguments(process.argv.slice(2));
  } catch (error) {
    console.error(`[release] ${/** @type {Error} */ (error).message}`);
    return 1;
  }
  const dryRun = mode.mode === 'dry-run';
  const number = 'prerelease' in mode ? mode.prerelease : undefined;
  const plan = mode.mode === 'publish-packed' ? readPlan(resolve(mode.dir)) : { releases: [] };
  const prerelease =
    number !== undefined ||
    (plan.releases.length > 0 && plan.releases.every(({ version }) => isPrerelease(version)));
  /** Whether a conformance, report or changeset finding is listed only. */
  const listOnly = dryRun || prerelease;

  const sourceFindings = publishSourceFindings(process.env);
  if (sourceFindings.length > 0 && !dryRun) {
    console.error('\n[release] FAILED at step "source"; nothing was built or published:');
    for (const finding of sourceFindings) console.error(`  - ${finding}`);
    return 1;
  }

  // `--publish-packed` takes its versions from the plan.
  const wrongVersions =
    mode.mode === 'publish-packed'
      ? []
      : versionFindings(readWorkspaceManifests(repoRoot), { prerelease });
  if (wrongVersions.length > 0) {
    console.error('\n[release] FAILED at step "version"; nothing was built or published:');
    for (const finding of wrongVersions) console.error(`  - ${finding}`);
    return 1;
  }

  const evidence = readEvidence(repoRoot);
  const staleEvidence = conformanceFindings(evidence);
  if (staleEvidence.length > 0 && !listOnly) {
    console.error('\n[release] FAILED at step "conformance"; nothing was built or published:');
    for (const finding of staleEvidence) console.error(`  - ${finding}`);
    console.error(
      'Repeat the checks of these sections: CONTRIBUTING.md, "Screen reader pass before a release".'
    );
    return 1;
  }

  // Without current evidence there is no report to ask for, and the findings above say what is missing.
  const staleReport = staleEvidence.length > 0 ? [] : reportFindings(repoRoot, evidence);
  if (staleReport.length > 0 && !listOnly) {
    console.error(
      '\n[release] FAILED at step "conformance-report"; nothing was built or published:'
    );
    for (const finding of staleReport) console.error(`  - ${finding}`);
    return 1;
  }

  const pending = pendingChangesetFindings(readChangesets(repoRoot).map(({ file }) => file));
  if (pending.length > 0 && !listOnly) {
    console.error('\n[release] FAILED at step "changesets"; nothing was built or published:');
    for (const finding of pending) console.error(`  - ${finding}`);
    return 1;
  }

  const gateFindings = [...staleEvidence, ...staleReport, ...pending];
  if (prerelease && gateFindings.length > 0) {
    console.log(`\n[release] a prerelease goes on with these, and each blocks ${FIRST_RELEASE}:`);
    for (const finding of gateFindings) console.log(`  - ${finding}`);
  }

  if (mode.mode === 'publish-packed') return publishPacked(resolve(mode.dir), plan);

  const starterFindings = starterReleaseFindings(repoRoot);
  const blockers = prerelease ? sourceFindings : [...sourceFindings, ...gateFindings];
  if (number === undefined) return build(mode, process.env, starterFindings, blockers);

  const version = `${FIRST_RELEASE}-${PRERELEASE_TAG}.${number}`;
  console.log(`\n[release] writing ${version} into the checkout`);
  // With a listener, Ctrl-C ends the running command and not this process, so the files are put back.
  process.on('SIGINT', () => {});
  const restore = stagePrerelease(repoRoot, version, {
    incomplete: staleEvidence.length,
    total: evidence.length,
  });
  try {
    // The lockfile holds the ranges of the commit, and pnpm would install again before each script.
    const env = { ...process.env, pnpm_config_verify_deps_before_run: 'false' };
    return build(mode, env, starterFindings, blockers);
  } finally {
    restore();
    console.log(`[release] the checkout is at ${FIRST_RELEASE} again`);
  }
}

/**
 * Steps 1 to 3: everything that builds, packs or publishes the workspace.
 *
 * @param {Exclude<import('./lib/publish.mjs').ReleaseMode, { mode: 'publish-packed' }>} mode
 * @param {NodeJS.ProcessEnv} env
 * @param {readonly string[]} starterFindings Of the commit, before a prerelease version is written.
 * @param {readonly string[]} gateBlockers What a dry run names as blocking the real publish.
 */
function build(mode, env, starterFindings, gateBlockers) {
  const dryRun = mode.mode === 'dry-run';
  const prerelease = 'prerelease' in mode && mode.prerelease !== undefined;

  if (!run('pnpm', ['run', 'check:pack'], env)) {
    console.error('\n[release] FAILED at step "check:pack"; nothing was published.');
    return 1;
  }

  console.log('\n[release] checking the publish closure');
  const workspace = readWorkspaceManifests(repoRoot);
  const { failures, blocksPublish } = releaseCheck(workspace, { dryRun });
  failures.push(...starterFindings);
  if (failures.length > 0) {
    console.error('\n[release] FAILED at step "publish-closure"; nothing was published:');
    for (const finding of failures) console.error(`  - ${finding}`);
    return 1;
  }

  const publishEnv = { ...env, pnpm_config_ignore_scripts: 'true' };
  if (mode.mode === 'pack-only') {
    const dir = resolve(mode.dir);
    if (!run('pnpm', ['changeset', 'pack', '--out-dir', dir], publishEnv)) {
      console.error('\n[release] FAILED at step "pack"; nothing was published.');
      return 1;
    }
    if (prerelease) tagPackedPrerelease(dir);
    console.log(`\n[release] packed into ${dir}; nothing was published.`);
    return 0;
  }
  if (mode.mode === 'publish') {
    if (!run('pnpm', ['changeset', 'publish', ...mode.publishArgs], publishEnv)) {
      console.error('\n[release] FAILED at step "publish".');
      return 1;
    }
    return 0;
  }

  // Step 2 passed, so every name in PUBLIC_PACKAGES has a workspace package.
  const failed = [];
  const tagArgs = prerelease ? ['--tag', PRERELEASE_TAG] : [];
  for (const name of PUBLIC_PACKAGES) {
    const dir = workspace.get(name)?.dir;
    if (!run('pnpm', [...PUBLISH_DRY_RUN_ARGS, ...tagArgs], publishEnv, dir)) failed.push(name);
  }
  if (failed.length > 0) {
    console.error(`\n[release] FAILED at step "publish-dry-run" for ${failed.join(', ')}.`);
    return 1;
  }
  const count = PUBLIC_PACKAGES.length;
  console.log(`\n[release] dry run passed for ${count} packages; nothing was published.`);
  const blockers = [...blocksPublish, ...gateBlockers];
  if (blockers.length > 0) {
    console.log('[release] each of these blocks a real publish:');
    for (const blocker of blockers) console.log(`  - ${blocker}`);
  }
  return 0;
}

process.exitCode = main();
