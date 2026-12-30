// public-repo.mjs
//
// The canonical public StateBloom repository, stated once, and where a generated page links its
// source files. The site is published from that repository, so a link must resolve there: a path
// under packages/, examples/, site/ or scripts/ keeps its path, and a monorepo document that ships
// with the export maps to the export's adrs/ or guides/ directory. Every other path is not
// published, so it gets no link and `sourceLink` returns the label alone.
//
// `PUBLIC_REPO` lives here, a module with no imports, because both the docs site (Astro pages and
// site/scripts) and the release tooling under scripts/ import it by relative path without pulling
// in anything else. scripts/lib/statebloom-publish.mjs derives every manifest's `repository.url`
// from it. packages/create-statebloom/src/publish-readiness.test.ts checks that every
// `packages/*/package.json` names it and that no shipped file or site page links another GitHub
// repository outside its upstream allow-list.

/** The canonical public repository, as a browsable `https://github.com/<owner>/<repo>` URL. */
export const PUBLIC_REPO = 'https://github.com/statebloom/statebloom';

const PUBLISHED_ROOTS = /^(?:packages|examples|site|scripts)\//;

const PUBLISHED_DOCS = new Map([
  ['adrs/0006-reactive-controller-protocol-scoped-registry.md', 'adrs/0006-reactive-controller-protocol-scoped-registry.md'],
  ['adrs/0008-headless-state-exposure-styling-contract.md', 'adrs/0008-headless-state-exposure-styling-contract.md'],
  ['adrs/0010-compound-parts.md', 'adrs/0010-compound-parts.md'],
  ['adrs/0011-baseline-support-floor.md', 'adrs/0011-baseline-support-floor.md'],
  ['adrs/0017-progressive-custom-element-ownership.md', 'adrs/0017-progressive-custom-element-ownership.md'],
  ['adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md', 'adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md'],
  ['guides/one-spectrum-tutorial.md', 'guides/one-spectrum-tutorial.md'],
  ['guides/design-system-tokens.md', 'guides/design-system-tokens.md'],
  ['guides/design-system-authoring.md', 'guides/design-system-authoring.md'],
  ['guides/runtime-authoring-contract.md', 'guides/runtime-authoring-contract.md'],
]);

/**
 * The public URL of a repo-relative path, or null when the path is not published.
 * @param {string} repoRelative  monorepo-relative path, no leading slash
 * @param {{ tree?: boolean, suffix?: string }} [options]  `tree` for a directory; `suffix` is `#L1-L2` or `#heading`
 */
export function publicSourceUrl(repoRelative, { tree = false, suffix = '' } = {}) {
  const published = PUBLISHED_DOCS.get(repoRelative);
  if (published) return `${PUBLIC_REPO}/blob/main/${published}${suffix}`;
  if (!PUBLISHED_ROOTS.test(repoRelative)) return null;
  return `${PUBLIC_REPO}/${tree ? 'tree' : 'blob'}/main/${repoRelative}${suffix}`;
}

/** A Markdown link to a repo path, or `label` unchanged when the path is not published. */
export function sourceLink(label, repoRelative, options) {
  const url = publicSourceUrl(repoRelative, options);
  return url ? `[${label}](${url})` : label;
}
