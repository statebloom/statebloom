// scripts/lib/publish.mjs
//
// What StateBloom publishes, stated once, and the manifest rules a publish depends on. Shared by
// `scripts/check-pack.mjs` (packs and checks every package in `PUBLIC_PACKAGES`),
// `scripts/release.mjs` (refuses to publish while `releaseFindings` reports anything),
// `scripts/package-lifecycle.mjs` (the packages' `prepack` and `prepublishOnly` steps)
// and `packages/create-statebloom/src/publish-readiness.test.ts`. Every export except
// `readWorkspaceManifests` is pure: it takes manifests or file lists and returns findings, so a
// test can plant a violation without touching the tree. A finding is a sentence naming the package
// and the field to fix.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC_REPO } from '../../site/scripts/lib/public-repo.mjs';
import { GENERATED_ARTIFACTS } from './generated.mjs';

/**
 * Every package StateBloom intends to publish, in build order: each package comes after every
 * workspace package it names in any dependency field, `devDependencies` included, because
 * `build` is plain `tsc` and type-checks against each upstream package's `dist/`. Packing in this
 * order lets each `prepack` build against upstream output built moments before.
 */
export const PUBLIC_PACKAGES = Object.freeze([
  '@statebloom/core',
  '@statebloom/boundaries',
  '@statebloom/observe',
  '@statebloom/testing',
  '@statebloom/view',
  '@statebloom/store',
  '@statebloom/ui',
  '@statebloom/router',
  '@statebloom/devtools',
  '@statebloom/vite-plugin',
  '@statebloom/template-check',
  '@statebloom/mcp',
  '@statebloom/lint-preset',
  'create-statebloom',
]);

/**
 * Every public manifest's `repository.url`: the npm form of `PUBLIC_REPO`, the canonical public
 * repository (`site/scripts/lib/public-repo.mjs`).
 */
export const REPOSITORY_URL = `git+${PUBLIC_REPO}.git`;

/** Fields an installed package resolves at run time. */
const RUNTIME_DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];

/** Fields a package's `build` resolves; its tests import its `devDependencies`. */
const BUILD_DEPENDENCY_FIELDS = [...RUNTIME_DEPENDENCY_FIELDS, 'devDependencies'];

/**
 * @typedef {{
 *   name: string,
 *   version?: string,
 *   private?: boolean,
 *   scripts?: Record<string, string>,
 *   repository?: string | { type?: string, url?: string, directory?: string },
 *   types?: string,
 *   typings?: string,
 *   exports?: unknown,
 *   'web-types'?: string,
 *   dependencies?: Record<string, string>,
 *   optionalDependencies?: Record<string, string>,
 *   peerDependencies?: Record<string, string>,
 *   devDependencies?: Record<string, string>,
 * }} PackageManifest
 * @typedef {{ dir: string, manifest: PackageManifest }} WorkspacePackage
 * @typedef {ReadonlyMap<string, WorkspacePackage>} Workspace
 */

/**
 * The directories that can hold a workspace package: the `packages` list of `pnpm-workspace.yaml`,
 * with `<dir>/*` as every child directory of `<dir>`. Any other pattern throws, because a package it
 * adds would escape the release checks.
 *
 * @param {string} root
 * @returns {string[]}
 */
function workspaceDirs(root) {
  const patterns = yamlList(readFileSync(join(root, WORKSPACE_FILE), 'utf8'), 'packages');
  return patterns.flatMap((pattern) => {
    const [, parent, children] = /^([^*!{}[\]?]+?)(\/\*)?$/.exec(pattern) ?? [];
    if (parent === undefined) {
      throw new Error(
        `${WORKSPACE_FILE} \`packages\` entry ${JSON.stringify(pattern)} is not \`<dir>\` or ` +
          '`<dir>/*`, the forms the release checks read (scripts/lib/publish.mjs).'
      );
    }
    if (children === undefined) return [parent];
    return readdirSync(join(root, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${parent}/${entry.name}`);
  });
}

/**
 * Read the manifest of every workspace package `pnpm-workspace.yaml` lists under `root`, keyed by
 * package name. `dir` is the package directory relative to `root`, with `/` separators
 * (`packages/view`).
 *
 * @param {string} root
 * @returns {Map<string, WorkspacePackage>}
 */
export function readWorkspaceManifests(root) {
  /** @type {Map<string, WorkspacePackage>} */
  const workspace = new Map();
  for (const dir of workspaceDirs(root)) {
    let text;
    try {
      text = readFileSync(join(root, dir, 'package.json'), 'utf8');
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') continue;
      throw error;
    }
    /** @type {PackageManifest} */
    const manifest = JSON.parse(text);
    workspace.set(manifest.name, { dir, manifest });
  }
  return workspace;
}

/**
 * The workspace packages `manifest` names in `fields`, each with the first field naming it.
 *
 * @param {PackageManifest} manifest
 * @param {readonly string[]} fields
 * @param {Workspace} workspace
 * @returns {{ name: string, field: string }[]}
 */
function workspaceDependencies(manifest, fields, workspace) {
  const found = new Map();
  for (const field of fields) {
    const block = /** @type {Record<string, string> | undefined} */ (
      manifest[/** @type {keyof PackageManifest} */ (field)]
    );
    for (const name of Object.keys(block ?? {})) {
      if (workspace.has(name) && !found.has(name)) found.set(name, field);
    }
  }
  return [...found].map(([name, field]) => ({ name, field }));
}

/**
 * The publish closure: every package in `publicNames` exists in the workspace, and every
 * workspace package it resolves at run time (`dependencies`, `optionalDependencies`,
 * `peerDependencies`) is in `publicNames` too. A public package whose internal dependency stays
 * unpublished installs with an unresolvable `@statebloom/*` version.
 *
 * @param {Workspace} workspace
 * @param {readonly string[]} [publicNames]
 * @returns {string[]}
 */
export function closureFindings(workspace, publicNames = PUBLIC_PACKAGES) {
  const listed = new Set(publicNames);
  const findings = [];
  for (const name of publicNames) {
    const pkg = workspace.get(name);
    if (pkg === undefined) {
      findings.push(`${name} is listed as public, but no workspace package.json declares it.`);
      continue;
    }
    for (const dep of workspaceDependencies(pkg.manifest, RUNTIME_DEPENDENCY_FIELDS, workspace)) {
      if (listed.has(dep.name)) continue;
      findings.push(
        `${name} names ${dep.name} in ${pkg.dir}/package.json \`${dep.field}\`, but ${dep.name} ` +
          'is not in PUBLIC_PACKAGES (scripts/lib/publish.mjs), so an install of ' +
          `${name} could not resolve it.`
      );
    }
  }
  return findings;
}

/**
 * Every package in `publicNames` that is still `"private": true`. `changeset publish` skips a
 * private package, so publishing with one left over ships its dependents without it.
 *
 * @param {Workspace} workspace
 * @param {readonly string[]} [publicNames]
 * @returns {string[]}
 */
export function privateFindings(workspace, publicNames = PUBLIC_PACKAGES) {
  const findings = [];
  for (const name of publicNames) {
    const pkg = workspace.get(name);
    if (pkg?.manifest.private !== true) continue;
    findings.push(
      `${name} is "private": true in ${pkg.dir}/package.json, so \`changeset publish\` ` +
        'would skip it.'
    );
  }
  return findings;
}

/**
 * Every workspace package outside `publicNames` that is not `"private": true`. `changeset publish`
 * publishes every non-private workspace package, so one missing from the list would publish
 * without any of the checks the list drives.
 *
 * @param {Workspace} workspace
 * @param {readonly string[]} [publicNames]
 * @returns {string[]}
 */
export function unlistedPublicFindings(workspace, publicNames = PUBLIC_PACKAGES) {
  const listed = new Set(publicNames);
  const findings = [];
  for (const [name, pkg] of workspace) {
    if (listed.has(name) || pkg.manifest.private === true) continue;
    findings.push(
      `${name} (${pkg.dir}) is not "private": true, so \`changeset publish\` would publish ` +
        'it, but it is not in PUBLIC_PACKAGES (scripts/lib/publish.mjs). Add it ' +
        'there or mark it private.'
    );
  }
  return findings;
}

/**
 * Everything that must hold before `changeset publish` runs: the closure, no public package left
 * private, and no unlisted package published by accident.
 *
 * @param {Workspace} workspace
 * @param {readonly string[]} [publicNames]
 * @returns {string[]}
 */
export function releaseFindings(workspace, publicNames = PUBLIC_PACKAGES) {
  return [
    ...closureFindings(workspace, publicNames),
    ...privateFindings(workspace, publicNames),
    ...unlistedPublicFindings(workspace, publicNames),
  ];
}

/**
 * The release findings sorted by what they stop. A real publish fails on every one of
 * `releaseFindings`. A dry run fails on the closure and unlisted-package findings, which a dry run
 * exists to catch, and reports each public package still `"private": true` as blocking a real
 * publish only: the flags stay set until the release-readiness step flips them.
 *
 * @param {Workspace} workspace
 * @param {{ dryRun: boolean }} mode
 * @param {readonly string[]} [publicNames]
 * @returns {{ failures: string[], blocksPublish: string[] }}
 */
export function releaseCheck(workspace, { dryRun }, publicNames = PUBLIC_PACKAGES) {
  if (!dryRun) return { failures: releaseFindings(workspace, publicNames), blocksPublish: [] };
  return {
    failures: [
      ...closureFindings(workspace, publicNames),
      ...unlistedPublicFindings(workspace, publicNames),
    ],
    blocksPublish: privateFindings(workspace, publicNames),
  };
}

/**
 * @typedef {{ mode: 'publish', publishArgs: string[] }
 *   | { mode: 'dry-run', prerelease?: string }
 *   | { mode: 'pack-only', dir: string, prerelease?: string }
 *   | { mode: 'publish-packed', dir: string }} ReleaseMode
 */

/**
 * The arguments of `pnpm release`, read as its mode:
 * - none, or arguments for `changeset publish` (for example `--otp 123456`): a publish;
 * - `--dry-run` alone: a dry run, which publishes nothing and so takes no publish argument;
 * - `--pack-only <dir>`: every check of a real publish, then `changeset pack` into `<dir>`;
 * - `--publish-packed <dir>`: `npm publish` for each tarball `--pack-only` wrote into `<dir>`.
 *
 * `--prerelease <n>` beside `--dry-run` or `--pack-only` packs `0.1.0-next.<n>`. A publish from this
 * machine takes none, because it would carry no provenance, and `--publish-packed` reads the versions
 * from the plan.
 *
 * @param {readonly string[]} args
 * @returns {ReleaseMode}
 */
export function releaseArguments(args) {
  const at = args.indexOf('--prerelease');
  if (at !== -1) {
    const prerelease = args[at + 1] ?? '';
    if (!/^(?:0|[1-9]\d*)$/.test(prerelease)) {
      throw new Error(
        `\`--prerelease\` takes the number of the prerelease (0, 1, 2); got ${JSON.stringify(prerelease)}.`
      );
    }
    const mode = releaseArguments([...args.slice(0, at), ...args.slice(at + 2)]);
    if (mode.mode !== 'dry-run' && mode.mode !== 'pack-only') {
      throw new Error(
        '`--prerelease` goes with `--dry-run` or `--pack-only <dir>` alone. The Publish workflow ' +
          'publishes a prerelease (CONTRIBUTING.md, "Prereleases of 0.1.0").'
      );
    }
    return { ...mode, prerelease };
  }
  if (args.includes('--dry-run')) {
    const rest = args.filter((arg) => arg !== '--dry-run');
    if (rest.length > 0) {
      throw new Error(`\`--dry-run\` takes no other arguments; got ${rest.join(' ')}.`);
    }
    return { mode: 'dry-run' };
  }
  const flag = ['--pack-only', '--publish-packed'].find((name) => args.includes(name));
  if (flag === undefined) return { mode: 'publish', publishArgs: [...args] };
  if (args.length !== 2 || args[0] !== flag || args[1].startsWith('-')) {
    throw new Error(`\`${flag}\` takes one other argument, a directory; got ${args.join(' ')}.`);
  }
  return flag === '--pack-only'
    ? { mode: 'pack-only', dir: args[1] }
    : { mode: 'publish-packed', dir: args[1] };
}

/** The version of the first release, and the only one that has prereleases (ADR-0040, Decision 4). */
export const FIRST_RELEASE = '0.1.0';

/** The npm tag of a prerelease. `latest`, the tag `npm install` uses, is for releases. */
export const PRERELEASE_TAG = 'next';

/**
 * @param {string} version
 * @returns {boolean}
 */
export const isPrerelease = (version) => /^\d+\.\d+\.\d+-/.test(version);

/**
 * The versions a release may start from. A prerelease is made from `FIRST_RELEASE`. Any other release
 * refuses a manifest that holds a prerelease version, because `changeset publish` would give it the
 * tag `latest`.
 *
 * @param {Workspace} workspace
 * @param {{ prerelease: boolean }} mode
 * @param {readonly string[]} [publicNames]
 * @returns {string[]}
 */
export function versionFindings(workspace, { prerelease }, publicNames = PUBLIC_PACKAGES) {
  return publicNames.flatMap((name) => {
    const pkg = workspace.get(name);
    if (pkg?.manifest.version === undefined) return [];
    const { version } = pkg.manifest;
    const at = `${name} is at ${version} in ${pkg.dir}/package.json`;
    if (prerelease) {
      return version === FIRST_RELEASE
        ? []
        : [`${at}, and a prerelease is made from ${FIRST_RELEASE} only.`];
    }
    return isPrerelease(version)
      ? [
          `${at}, which would be published as \`latest\`. Set it to the version of a release; ` +
            '`--prerelease <n>` makes a prerelease without a change to the manifests.',
        ]
      : [];
  });
}

/**
 * The prereleases of a publish plan that would get another npm tag than `PRERELEASE_TAG`.
 *
 * @param {readonly { name: string, version: string, tag: string }[]} releases
 * @returns {string[]}
 */
export function prereleaseTagFindings(releases) {
  return releases
    .filter(({ version, tag }) => isPrerelease(version) && tag !== PRERELEASE_TAG)
    .map(
      ({ name, version, tag }) =>
        `${name}@${version} is a prerelease with the npm tag \`${tag}\`; it may only have ` +
        `\`${PRERELEASE_TAG}\`.`
    );
}

/**
 * @typedef {{
 *   name: string,
 *   version: string,
 *   access: string,
 *   tag: string,
 *   tarball: string,
 * }} PackedRelease
 * @typedef {Omit<PackedRelease, 'tarball'> & { kind: string, tarball: { path: string } }} PlanEntry
 */

/**
 * The packages a `pnpm release --pack-only` directory publishes, read from the
 * `publish-plan.json` that `changeset pack` writes there: every `publish` entry, in plan order.
 * The plan lists each package whose version is not on the registry yet, grouped in the dependency
 * levels `changeset publish` publishes in, each level after the levels it depends on. `tarball` is
 * relative to the directory. The plan's `tag-only` entries (git tags for private packages) are
 * left out: no release step creates git tags in the workflow.
 *
 * @param {unknown} planFile The parsed `publish-plan.json`.
 * @returns {PackedRelease[]}
 */
export function packedReleases(planFile) {
  const file = /** @type {{ version?: unknown, plan?: unknown } | null} */ (planFile);
  if (file?.version !== 1 || !Array.isArray(file.plan)) {
    throw new Error(
      'publish-plan.json is not a version 1 publish plan written by `changeset pack`.'
    );
  }
  /** @type {PlanEntry[]} */
  const entries = file.plan.flat();
  return entries
    .filter((entry) => entry.kind === 'publish')
    .map(({ name, version, access, tag, tarball }) => ({
      name,
      version,
      access,
      tag,
      tarball: tarball.path,
    }));
}

/**
 * The `<owner>/<repo>` of a browsable GitHub repository URL (`https://github.com/<owner>/<repo>`),
 * the form GitHub Actions gives in `GITHUB_REPOSITORY`.
 *
 * @param {string} url
 * @returns {string}
 */
export function githubOwnerRepo(url) {
  const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)$/.exec(url);
  if (match === null) {
    throw new Error(`${url} is not a https://github.com/<owner>/<repo> repository URL.`);
  }
  return match[1];
}

/** The one ref a real publish runs from inside GitHub Actions, as `GITHUB_REF` gives it. */
export const PUBLISH_REF = 'refs/heads/main';

/**
 * The source gate of a real publish: inside GitHub Actions (`GITHUB_ACTIONS` is `true`) it runs
 * only in the repository `publicRepo` names and only from `PUBLISH_REF`. The registry accepts a
 * provenance attestation only when the source repository is public and every manifest's
 * `repository.url` names it, and a trusted publisher names that repository too, so a run anywhere
 * else would publish without provenance or fail half-way through. A run from another branch or a
 * tag would publish code that was never merged to `main`. Outside GitHub Actions (a maintainer's
 * machine, the first publish of a name) there is no repository or ref to check.
 *
 * @param {Record<string, string | undefined>} env The process environment.
 * @param {string} [publicRepo]
 * @returns {string[]} One finding per check that fails; empty when the publish may run here.
 */
export function publishSourceFindings(env, publicRepo = PUBLIC_REPO) {
  const expected = githubOwnerRepo(publicRepo);
  if (env.GITHUB_ACTIONS !== 'true') return [];
  const findings = [];
  if (env.GITHUB_REPOSITORY !== expected) {
    const actual = env.GITHUB_REPOSITORY ?? 'an unnamed repository';
    findings.push(
      `This workflow runs in ${actual}, but StateBloom publishes only from ${expected} ` +
        "(PUBLIC_REPO in site/scripts/lib/public-repo.mjs), the repository every manifest's " +
        '`repository.url` names and npm checks the provenance attestation against. Run the ' +
        `publish job in ${expected}, or run it with \`dry-run\` ticked here.`
    );
  }
  if (env.GITHUB_REF !== PUBLISH_REF) {
    const actual = env.GITHUB_REF ?? 'an unnamed ref';
    findings.push(
      `This workflow runs on ${actual}, but StateBloom publishes only from ${PUBLISH_REF}, the ` +
        'one branch the `npm-publish` environment allows. Dispatch the workflow from main, or ' +
        'run it with `dry-run` ticked.'
    );
  }
  return findings;
}

/**
 * The changeset gate of a real publish: nothing is pending. `changeset version` consumes every
 * changeset, so one that is left means the manifests hold the versions of before that change.
 *
 * @param {readonly string[]} files The changeset files of `.changeset/`.
 * @returns {string[]}
 */
export function pendingChangesetFindings(files) {
  if (files.length === 0) return [];
  const count = files.length === 1 ? '1 changeset is' : `${files.length} changesets are`;
  return [
    `${count} pending in .changeset/ (${files[0]}${files.length > 1 ? ', …' : ''}). Before the first ` +
      'publish, delete them: 0.1.0 has no earlier version to describe a change from. Before a later one, ' +
      'run `pnpm run version-packages` and commit the result (CONTRIBUTING.md, "Releasing").',
  ];
}

/**
 * `order` is a build order: every workspace package a member names in any dependency field
 * (`devDependencies` included) comes earlier in `order`.
 *
 * @param {Workspace} workspace
 * @param {readonly string[]} [order]
 * @returns {string[]}
 */
export function buildOrderFindings(workspace, order = PUBLIC_PACKAGES) {
  const position = new Map(order.map((name, index) => [name, index]));
  const findings = [];
  for (const [index, name] of order.entries()) {
    const pkg = workspace.get(name);
    if (pkg === undefined) continue;
    for (const dep of workspaceDependencies(pkg.manifest, BUILD_DEPENDENCY_FIELDS, workspace)) {
      const depIndex = position.get(dep.name);
      if (depIndex !== undefined && depIndex < index) continue;
      findings.push(
        `${name} builds against ${dep.name} (\`${dep.field}\`), which ` +
          (depIndex === undefined ? 'is not in the build order' : 'comes after it in the order') +
          '; move it earlier in PUBLIC_PACKAGES (scripts/lib/publish.mjs).'
      );
    }
  }
  return findings;
}

/**
 * The `prepack` rule: a pack (and so a publish) first runs the package's `clean-dist` script, then
 * its `build` script, so a tarball never carries output older than its sources or none at all.
 * Each step may be written as `pnpm run <script>` or as that script's own command; later steps
 * after `&&` are free.
 *
 * @param {PackageManifest} manifest
 * @returns {string | null} The finding, or `null` when the rule holds.
 */
export function prepackFinding(manifest) {
  const scripts = manifest.scripts ?? {};
  const clean = scripts['clean-dist'];
  const build = scripts.build;
  if (clean === undefined || build === undefined) {
    return `${manifest.name} lacks a "clean-dist" or "build" script for its "prepack" to run.`;
  }
  const prepack = scripts.prepack;
  if (prepack === undefined) {
    return (
      `${manifest.name} has no "prepack" script, so a publish packs whatever build output is on ` +
      'disk. Add "prepack": "pnpm run clean-dist && pnpm run build".'
    );
  }
  const [first, second] = prepack.split(' && ').map((step) => step.trim());
  const runs = (step, scriptName, command) => step === `pnpm run ${scriptName}` || step === command;
  if (runs(first, 'clean-dist', clean) && runs(second, 'build', build)) return null;
  return (
    `${manifest.name}'s "prepack" is ${JSON.stringify(prepack)}; it must start with ` +
    '"pnpm run clean-dist && pnpm run build".'
  );
}

/**
 * The `repository` rule: an object naming the canonical repository and the package's directory in
 * it. npm provenance needs the field, and the registry page links to it.
 *
 * @param {PackageManifest} manifest
 * @param {string} dir The package directory relative to the repository root (`packages/view`).
 * @returns {string | null}
 */
export function repositoryFinding(manifest, dir) {
  const expected = { type: 'git', url: REPOSITORY_URL, directory: dir };
  const actual = manifest.repository;
  if (
    typeof actual === 'object' &&
    actual.type === expected.type &&
    actual.url === expected.url &&
    actual.directory === expected.directory
  ) {
    return null;
  }
  return (
    `${manifest.name}'s "repository" is ${JSON.stringify(actual ?? null)}; expected ` +
    `${JSON.stringify(expected)}.`
  );
}

/**
 * True when the manifest declares TypeScript declarations (`types`, `typings`, or a `types`
 * condition anywhere in `exports`). attw checks how declarations resolve, so a package without any
 * (a bin-only CLI) has nothing for it to check.
 *
 * @param {PackageManifest} manifest
 * @returns {boolean}
 */
export function declaresTypes(manifest) {
  if (manifest.types !== undefined || manifest.typings !== undefined) return true;
  /** @param {unknown} value @returns {boolean} */
  const hasTypesCondition = (value) =>
    value !== null &&
    typeof value === 'object' &&
    Object.entries(value).some(([key, nested]) => key === 'types' || hasTypesCondition(nested));
  return hasTypesCondition(manifest.exports);
}

/**
 * The generated (gitignored) files a package bundles, relative to its directory: its share of
 * `GENERATED_ARTIFACTS.files`. A pack skips a missing `files` entry without a word, so these are
 * the files a publish can silently lose.
 *
 * @param {string} dir The package directory relative to the repository root (`packages/view`).
 * @returns {string[]}
 */
export function generatedDocsFor(dir) {
  const prefix = `${dir}/`;
  return GENERATED_ARTIFACTS.files
    .filter((file) => file.startsWith(prefix))
    .map((file) => file.slice(prefix.length));
}

/**
 * The files in `required` (paths relative to the package root) that a tarball's entry list lacks.
 * Every entry of a `pnpm pack` tarball sits under `package/`.
 *
 * @param {Iterable<string>} entries
 * @param {readonly string[]} required
 * @returns {string[]}
 */
export function missingTarballFiles(entries, required) {
  const present = new Set(entries);
  return required.filter((file) => !present.has(`package/${file}`));
}

/**
 * Set the top-level `version` of a web-types document, changing nothing else in the text. The
 * artifact names the version of the package that ships it, and the version is only known once
 * `changeset version` has run, so the packages' `prepack` stamps it from `package.json`.
 *
 * @param {string} text The web-types document.
 * @param {string} version
 * @returns {string} `text` itself when the version already matches.
 */
export function stampWebTypesVersion(text, version) {
  const current = JSON.parse(text);
  if (typeof current?.version !== 'string') {
    throw new Error('the web-types document has no top-level "version" string to stamp.');
  }
  if (current.version === version) return text;
  // Top-level members sit at two-space indentation; a nested "version" is indented further.
  const topLevelVersion = /^ {2}"version": "(?:[^"\\]|\\.)*"/gm;
  const matches = text.match(topLevelVersion) ?? [];
  if (matches.length !== 1) {
    throw new Error(
      `expected one two-space-indented top-level "version" line, found ${matches.length}.`
    );
  }
  const stamped = text.replaceAll(topLevelVersion, () => `  "version": ${JSON.stringify(version)}`);
  if (JSON.parse(stamped).version !== version) {
    throw new Error('the stamped "version" line is not the document\'s top-level version.');
  }
  return stamped;
}

/**
 * Compare a scaffolded project with the template it came from. `templateFiles` and `scaffoldFiles`
 * are paths relative to each root, with `/` separators. The scaffold renames the template's root
 * `_gitignore` to `.gitignore` (npm drops a published `.gitignore`), copies `.agents/skills` to
 * `.claude/skills` and writes a `CLAUDE.md`; every other file must arrive under its own name. A `.DS_Store` in the working template is Finder metadata that npm never
 * packs, so it is not expected.
 *
 * @param {readonly string[]} templateFiles
 * @param {readonly string[]} scaffoldFiles
 * @returns {{ missing: string[], unexpected: string[] }}
 */
export function scaffoldDifferences(templateFiles, scaffoldFiles) {
  const shipped = templateFiles
    .filter((file) => file !== '.DS_Store' && !file.endsWith('/.DS_Store'))
    .map((file) => (file === '_gitignore' ? '.gitignore' : file));
  const skills = shipped.filter((file) => file.startsWith('.agents/skills/'));
  const expected = new Set([
    ...shipped,
    ...skills.map((file) => file.replace('.agents/', '.claude/')),
    'CLAUDE.md',
  ]);
  const actual = new Set(scaffoldFiles);
  return {
    missing: [...expected].filter((file) => !actual.has(file)).sort(),
    unexpected: [...actual].filter((file) => !expected.has(file)).sort(),
  };
}

const WORKSPACE_FILE = 'pnpm-workspace.yaml';

/** Drop a trailing YAML comment and surrounding blanks from the text after `key:`. */
function yamlScalar(rest) {
  return rest.replace(/(^|[ \t])#.*$/, '').trim();
}

/**
 * The workspace's release-age cooldown in minutes: the top-level `minimumReleaseAge` of
 * `pnpm-workspace.yaml`, the one place it is set. A missing key, or a value that is not a positive
 * integer, throws; there is no default, because a silent default is a cooldown nobody chose.
 *
 * @param {string} workspaceYaml the text of `pnpm-workspace.yaml`
 * @returns {number}
 */
export function releaseCooldownMinutes(workspaceYaml) {
  const match = /^minimumReleaseAge:(.*)$/m.exec(workspaceYaml);
  if (match === null) {
    throw new Error(
      `${WORKSPACE_FILE} has no top-level \`minimumReleaseAge\`, so the check:pack install has ` +
        'no release-age cooldown to apply. Restore the key; the pack check never defaults it.'
    );
  }
  const value = yamlScalar(match[1]);
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(
      `${WORKSPACE_FILE} \`minimumReleaseAge\` is ${JSON.stringify(value)}, not a positive ` +
        'integer number of minutes.'
    );
  }
  return Number(value);
}

/** A YAML scalar without its surrounding single or double quotes. */
function unquoteYaml(scalar) {
  return /^(['"]).*\1$/.test(scalar) ? scalar.slice(1, -1) : scalar;
}

/**
 * The entries of the top-level list `key` (inline `[a, b]` or a block list), unquoted; empty when
 * the key is absent or `[]`.
 *
 * @param {string} yaml
 * @param {string} key
 * @returns {string[]}
 */
function yamlList(yaml, key) {
  const lines = yaml.split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (at === -1) return [];
  const inline = yamlScalar(lines[at].slice(`${key}:`.length));
  const flow = /^\[(.*)\]$/.exec(inline);
  if (flow !== null) {
    return flow[1]
      .split(',')
      .map((entry) => unquoteYaml(entry.trim()))
      .filter((entry) => entry !== '');
  }
  if (inline !== '') return [unquoteYaml(inline)];
  const entries = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const item = /^[ \t]*-[ \t]+(.*)$/.exec(line);
    if (item === null) break;
    entries.push(unquoteYaml(yamlScalar(item[1])));
  }
  return entries;
}

/**
 * The packages `minimumReleaseAgeExclude` exempts from the cooldown.
 *
 * @param {string} workspaceYaml
 * @returns {string[]}
 */
export function releaseCooldownExclusions(workspaceYaml) {
  return yamlList(workspaceYaml, 'minimumReleaseAgeExclude');
}

/**
 * The publish-date cutoff of the workspace's cooldown: `now` minus `minimumReleaseAge`, as an ISO
 * timestamp. A version published after it is too fresh to install.
 *
 * @param {string} workspaceYaml the text of `pnpm-workspace.yaml`
 * @param {Date} now the clock
 * @returns {string}
 */
export function releaseCutoff(workspaceYaml, now) {
  if (Number.isNaN(now.getTime())) throw new Error('The install clock is not a valid date.');
  return new Date(now.getTime() - releaseCooldownMinutes(workspaceYaml) * 60_000).toISOString();
}

/**
 * The `npm install` arguments both pack checks use in their scratch projects. `--ignore-scripts`
 * keeps a dependency's install script from running on the maintainer's machine at release time,
 * when publish credentials may be present; nothing in the install closure needs one (esbuild
 * takes its platform binary from an optional dependency). `--before` is a hard filter on every
 * registry version npm considers, the tarballs' own dependencies and peers and everything below
 * them included: a version published after the cutoff is never installed, and a range with no
 * version old enough fails the install (`ENOVERSIONS`, or `ETARGET` naming the package).
 * `minimumReleaseAgeExclude` is not applied: `--before` is one cutoff for every package, so an
 * exempted package is held to the cooldown here too, which is stricter than the workspace.
 *
 * @param {string} workspaceYaml the text of `pnpm-workspace.yaml`
 * @param {Date} now the clock
 * @returns {string[]}
 */
export function packCheckInstallArgs(workspaceYaml, now) {
  return [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    `--before=${releaseCutoff(workspaceYaml, now)}`,
  ];
}

/**
 * What a maintainer reads when the cooldown makes the scratch install fail.
 *
 * @param {string} workspaceYaml
 * @param {Date} now
 * @returns {string}
 */
export function packCheckInstallHint(workspaceYaml, now) {
  return (
    'The scratch install refuses every registry version published after ' +
    `${releaseCutoff(workspaceYaml, now)} (the workspace's \`minimumReleaseAge\`, ` +
    `${releaseCooldownMinutes(workspaceYaml)} minutes, in ${WORKSPACE_FILE}). If npm reports that ` +
    'no version matches or is available, a dependency range the packages declare has no release ' +
    'older than that: wait until the newest matching release is old enough and run the check ' +
    'again, or narrow the range in the package.json that declares it to a release that is. Do ' +
    'not lower `minimumReleaseAge` to get past it. `minimumReleaseAgeExclude` does not apply ' +
    'to this install.'
  );
}

/**
 * `packCheckInstallArgs` and `packCheckInstallHint` for the workspace at `root`, against the
 * real clock unless one is given.
 *
 * @param {string} root
 * @param {Date} [now]
 * @returns {{ args: string[], hint: string }}
 */
export function readPackCheckInstall(root, now = new Date()) {
  const workspaceYaml = readFileSync(join(root, WORKSPACE_FILE), 'utf8');
  return {
    args: packCheckInstallArgs(workspaceYaml, now),
    hint: packCheckInstallHint(workspaceYaml, now),
  };
}

/**
 * The registry packages a parsed `package-lock.json` locks, grouped by package: `packument` is the
 * registry URL the package's metadata (and so each version's publish time) is read from, taken from
 * the lock's own `resolved` tarball URL. Workspace links, bundled dependencies and git or file
 * sources have no registry publish time and are left out.
 *
 * @param {{ packages?: Record<string, { name?: string, version?: string, resolved?: string, link?: boolean }> }} lock
 * @returns {{ name: string, packument: string, versions: string[] }[]}
 */
export function lockedRegistryPackages(lock) {
  const byPackument = new Map();
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    const { resolved, version } = entry;
    if (path === '' || entry.link === true || resolved === undefined || version === undefined) {
      continue;
    }
    const tarball = resolved.lastIndexOf('/-/');
    if (!/^https?:\/\//.test(resolved) || tarball === -1) continue;
    const packument = resolved.slice(0, tarball);
    const name =
      entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const group = byPackument.get(packument) ?? { name, packument, versions: [] };
    if (!group.versions.includes(version)) group.versions.push(version);
    byPackument.set(packument, group);
  }
  return [...byPackument.values()].map((group) => ({
    ...group,
    versions: group.versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
  }));
}

/**
 * Whether an exclusion entry exempts `name` at `version`. An entry is a name, or a pattern where `*`
 * is any run, and exempts every version; or `name@1.0.0`, or `name@1.0.0 || 1.0.1`, as pnpm reads
 * them, and exempts those versions only.
 */
function isExempt(name, version, entry) {
  // A scoped name starts with `@`, so the one before the versions is any later one.
  const at = entry.indexOf('@', 1);
  if (
    at !== -1 &&
    !entry
      .slice(at + 1)
      .split('||')
      .some((listed) => listed.trim() === version)
  ) {
    return false;
  }
  const pattern = (at === -1 ? entry : entry.slice(0, at))
    .split('*')
    .map((part) => part.replaceAll(/[$()+.?[\\\]^{|}]/g, String.raw`\$&`))
    .join('.*');
  return new RegExp(`^${pattern}$`).test(name);
}

/**
 * The locked versions that are too fresh to install: published after the workspace's cutoff, or
 * with no publish time in the registry's metadata. What the workspace excludes is exempt.
 * `publishTimes` maps each package's `packument` URL to the registry's `time` object
 * (version to ISO timestamp).
 *
 * @param {{
 *   packages: { name: string, packument: string, versions: string[] }[],
 *   publishTimes: Map<string, Record<string, string>>,
 *   workspaceYaml: string,
 *   now: Date,
 * }} input
 * @returns {{ name: string, version: string, published: string | undefined }[]}
 */
export function tooFreshLockedVersions({ packages, publishTimes, workspaceYaml, now }) {
  const cutoff = releaseCutoff(workspaceYaml, now);
  const excluded = releaseCooldownExclusions(workspaceYaml);
  const fresh = [];
  for (const { name, packument, versions } of packages) {
    const times = publishTimes.get(packument) ?? {};
    for (const version of versions) {
      if (excluded.some((entry) => isExempt(name, version, entry))) continue;
      const published = times[version];
      if (published === undefined || new Date(published).toISOString() > cutoff) {
        fresh.push({ name, version, published });
      }
    }
  }
  return fresh;
}

/**
 * What a maintainer reads when the docs site's lockfile holds a version inside the cooldown.
 *
 * @param {{ name: string, version: string, published: string | undefined }[]} fresh
 * @param {string} workspaceYaml
 * @param {Date} now
 * @returns {string}
 */
export function lockReleaseAgeFailure(fresh, workspaceYaml, now) {
  const list = fresh.map(
    ({ name, version, published }) =>
      `  ${name}@${version} (${published === undefined ? 'no publish time in the registry' : `published ${published}`})`
  );
  return (
    `site/package-lock.json locks ${fresh.length} version(s) published after ` +
    `${releaseCutoff(workspaceYaml, now)} (the workspace's \`minimumReleaseAge\`, ` +
    `${releaseCooldownMinutes(workspaceYaml)} minutes, in ${WORKSPACE_FILE}):\n${list.join('\n')}\n` +
    '`npm ci` installs a lockfile as written and never rechecks publish dates, so nothing has been ' +
    'installed. Either wait until the locked version is old enough, or pin the package to an ' +
    'older version that is (in site/package.json, or its `overrides`), run `npm install` in ' +
    'site/ and commit the lockfile. Do not lower `minimumReleaseAge` to get past it.'
  );
}
