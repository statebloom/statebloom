// change-scope.mjs: what a set of changed files can affect, for the two places that run less than
// everything: CI's gallery, runtime, smoke, macOS and unit test jobs (scripts/ci-scope.mjs) and `just
// test-changed` (scripts/test-changed.mjs). The lists name what is known not to matter or to matter
// narrowly, so a path nobody listed runs everything.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Documentation: the docs site, the decision records, the guides and the root Markdown files. */
const DOCS = /^(?:site\/|adrs\/|guides\/|LICENSE$|NOTICE$|[^/]*\.md$)/;

/** A file of one workspace package or example. */
const WORKSPACE = /^(?:packages|examples)\/[^/]+\//;

/** The files of the page "From a brand to an app", which the scaffold smokes add to a new application. */
const BRAND_GUIDE = /^site\/brand-guide\//;

/**
 * Whether the gallery checks, the scaffold smokes or the runtime checks can come out differently: false
 * only when every file is documentation that none of them loads. `check:usage-samples` does load
 * documentation, so CI runs it whatever this says.
 */
export function galleryAffected(files) {
  return files.some((file) => !DOCS.test(file) || BRAND_GUIDE.test(file));
}

/** The documentation that tests of `@statebloom/view` or `@statebloom/ui` read. */
const IN_COMPONENT_TESTS =
  /^(?:site\/scripts\/lib\/tailwind-entry\.mjs|site\/src\/pages\/(?:brand-theme|components)\.astro|guides\/design-system-tokens\.md)$/;

/**
 * Whether the tests of `@statebloom/view` and `@statebloom/ui` can come out differently: false only when
 * every file is documentation that none of them reads.
 */
export function componentTestsAffected(files) {
  return files.some((file) => !DOCS.test(file) || IN_COMPONENT_TESTS.test(file));
}

/**
 * What cannot change what the macOS WebKit jobs find. Those run the gallery, the docs search, and
 * the component tests of `@statebloom/view` and `@statebloom/ui`, so the packages listed here are
 * ones that neither those two nor the gallery depend on.
 */
const NOT_ON_MACOS = [
  /^(?:adrs|guides|benchmarks)\/|^(?:LICENSE|NOTICE)$|\.md$/,
  // What the docs search finds on a page is checked on Linux too; the macOS run is there for how
  // Safari treats a clicked result, which the text of a page does not decide.
  /^site\/src\/pages\//,
  /^packages\/(?:create-statebloom|devtools|mcp|store|router|lint-preset|template-check|vite-plugin)\//,
  /^examples\/(?!gallery\/)[^/]+\//,
  // The screen reader harness, the conformance records and the checks that run on Linux alone.
  /^packages\/ui\/conformance\//,
  /^scripts\/(?:screen-reader|conformance|disclosure)\//,
  /^scripts\/statebloom-guards\/(?:[^/]+\.test\.ts|screen-reader-excerpts\.json)$/,
  /^\.github\/workflows\/(?:counts-baseline|deploy-docs|disclosure|disclosure-pr|publish|rerun-unacquired|screen-reader-evidence)\.yml$/,
];

/** The rest of the docs site: it decides what the docs search does, and nothing in the gallery. */
const SITE = /^site\//;

/**
 * Which macOS jobs can come out differently:
 *   - `webkit`: the gallery with keyboard navigation off, docs search and component tests.
 *   - `webkitGallery`: the gallery with keyboard navigation on.
 */
export function macosAffected(files) {
  const relevant = files.filter((file) => !NOT_ON_MACOS.some((pattern) => pattern.test(file)));
  return { webkit: relevant.length > 0, webkitGallery: relevant.some((file) => !SITE.test(file)) };
}

/**
 * What the tests of `@statebloom/store` never load, beside documentation and the packages it does
 * not depend on. The two scripts left out decide whether those tests run.
 */
const NOT_IN_STORE = [
  /^(?:\.changeset|benchmarks|docs-deploy)\//,
  /^scripts\/(?!(?:ci-scope|lib\/change-scope)\.mjs$)/,
  /^\.github\/workflows\/(?!ci\.yml$)/,
];

/**
 * Whether the tests of `@statebloom/store` can come out differently: true when a file is in one
 * of the directories `needed` (`workspaceClosure` of that package), or in none that is known not to
 * matter, such as the lockfile, a root config or the CI workflow.
 */
export function storeAffected(files, needed) {
  return files.some((file) => {
    const directory = WORKSPACE.exec(file)?.[0];
    if (directory !== undefined) return needed.has(directory);
    return !DOCS.test(file) && !NOT_IN_STORE.some((pattern) => pattern.test(file));
  });
}

/**
 * The directories (`packages/view/`) of the packages `names` and of every workspace package they
 * depend on, directly or through others, as the manifests under `root` say. Dev and peer dependencies
 * count: a package's tests load them too. Throws when one is not found.
 */
export function workspaceClosure(root, names) {
  const manifests = new Map();
  for (const group of ['packages', 'examples']) {
    for (const name of readdirSync(join(root, group))) {
      const file = join(root, group, name, 'package.json');
      if (!existsSync(file)) continue;
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      manifests.set(manifest.name, { directory: `${group}/${name}/`, manifest });
    }
  }
  const found = new Set(names); // grows while it is walked
  const directories = new Set();
  for (const name of found) {
    const entry = manifests.get(name);
    if (entry === undefined) throw new Error(`no workspace package is named ${name}`);
    directories.add(entry.directory);
    const { dependencies, devDependencies, optionalDependencies, peerDependencies } =
      entry.manifest;
    for (const [dependency, range] of [
      dependencies,
      devDependencies,
      optionalDependencies,
      peerDependencies,
    ].flatMap((group) => Object.entries(group ?? {}))) {
      if (manifests.has(dependency) || range.startsWith('workspace:')) found.add(dependency);
    }
  }
  return directories;
}

/**
 * Which tests to run for `files`:
 *   - `docs`: documentation only. `create-statebloom`'s tests scan site/ for what gets published.
 *   - `packages`: also some packages or examples; test those and everything that depends on them.
 *   - `all`: something else changed (a root config, the lockfile, a script), so test everything.
 */
export function testScope(files) {
  if (files.every((file) => DOCS.test(file))) return 'docs';
  return files.every((file) => DOCS.test(file) || WORKSPACE.test(file)) ? 'packages' : 'all';
}
