// change-scope.mjs: what a set of changed files can affect, for the two places that run less than
// everything: CI's gallery and macOS jobs (scripts/ci-scope.mjs) and `just check`, which the
// pre-push hook runs (scripts/test-changed.mjs). The lists name what is known not to matter or to matter
// narrowly, so a path nobody listed runs everything.

/** Documentation: the docs site, the decision records, the guides and the root Markdown files. */
const DOCS = /^(?:site\/|adrs\/|guides\/|LICENSE$|NOTICE$|[^/]*\.md$)/;

/** A file of one workspace package or example. */
const WORKSPACE = /^(?:packages|examples)\/[^/]+\//;

/** Whether the gallery checks can come out differently: false only when every file is documentation. */
export function galleryAffected(files) {
  return files.some((file) => !DOCS.test(file));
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
  /^packages\/(?:create-statebloom|devtools|local-first|router|statebloom-lint-preset|vite-hmr)\//,
  /^examples\/(?!gallery\/)[^/]+\//,
  // The screen reader harness, the conformance records and the checks that run on Linux alone.
  /^packages\/ui\/conformance\//,
  /^scripts\/(?:screen-reader|conformance|disclosure)\//,
  /^scripts\/statebloom-guards\/(?:[^/]+\.test\.ts|screen-reader-excerpts\.json)$/,
  /^\.github\/workflows\/(?:deploy-docs|disclosure|disclosure-pr|publish|rerun-unacquired|screen-reader-evidence)\.yml$/,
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
 * Which tests to run for `files`:
 *   - `docs`: documentation only. `create-statebloom`'s tests scan site/ for what gets published.
 *   - `packages`: also some packages or examples; test those and everything that depends on them.
 *   - `all`: something else changed (a root config, the lockfile, a script), so test everything.
 */
export function testScope(files) {
  if (files.every((file) => DOCS.test(file))) return 'docs';
  return files.every((file) => DOCS.test(file) || WORKSPACE.test(file)) ? 'packages' : 'all';
}
