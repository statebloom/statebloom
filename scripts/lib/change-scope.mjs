// change-scope.mjs: what a set of changed files can affect, for the two places that run less than
// everything: CI's gallery jobs (scripts/ci-gallery-scope.mjs) and `just check`, which the pre-push
// hook runs (scripts/test-changed.mjs). Both lists name what is known not to matter or to matter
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
 * Which tests to run for `files`:
 *   - `docs`: documentation only. `create-statebloom`'s tests scan site/ for what gets published.
 *   - `packages`: also some packages or examples; test those and everything that depends on them.
 *   - `all`: something else changed (a root config, the lockfile, a script), so test everything.
 */
export function testScope(files) {
  if (files.every((file) => DOCS.test(file))) return 'docs';
  return files.every((file) => DOCS.test(file) || WORKSPACE.test(file)) ? 'packages' : 'all';
}
