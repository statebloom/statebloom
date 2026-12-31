// copyright.mjs
//
// The copyright and licence notice of the docs site, stated once. Every artifact the site publishes
// renders it from here:
//   - the footer of every HTML page (src/layouts/DocsLayout.astro, which the 404 page uses too), from
//     `COPYRIGHT_PARTS`, so the two links can be markup;
//   - one line at the end of each `.md` mirror (scripts/gen-markdown-mirrors.mjs) and of
//     llms-full.txt (scripts/lib/llms-full.mjs, once, after the last page), from `COPYRIGHT_MARKDOWN`;
//   - the gallery's copied `index.html` (scripts/sync-gallery.mjs), from `COPYRIGHT_HTML`: the gallery
//     is its own app, reachable at /gallery/, so the copy that ships with the site gets a footer;
//   - llms.txt, whose `generated:copyright` region scripts/gen-intro.mjs stamps with
//     `COPYRIGHT_MARKDOWN`.
// scripts/statebloom-guards/docs-site-build-output.mjs fails a built page that lacks it.
//
// The notice names the company and the contributors, because contributors keep the copyright in
// their contributions (CONTRIBUTING.md: DCO sign-off, no assignment). The year is the year of first
// publication, not the year of the build, so the notice changes only when someone edits it here.
// `LICENSE` and `NOTICE` are the repository's files, linked on the public repository.

import { PUBLIC_REPO } from './public-repo.mjs';

/** The year the site and the repository were first published. Not updated every year. */
export const COPYRIGHT_YEAR = 2026;

/** The repository's `LICENSE` file, on the public repository. */
export const LICENSE_URL = `${PUBLIC_REPO}/blob/main/LICENSE`;

/** The repository's `NOTICE` file, on the public repository. */
export const NOTICE_URL = `${PUBLIC_REPO}/blob/main/NOTICE`;

/** The notice as text and two link labels: `before`, a link, `between`, a link, `after`. */
export const COPYRIGHT_PARTS = {
  before: `© ${COPYRIGHT_YEAR} Creative Stack, LLC and the StateBloom contributors. Licensed under `,
  license: 'Apache-2.0',
  between: '. See ',
  notice: 'NOTICE',
  after: ' for attributions.',
};

/** The notice as plain text, which is what a reader of a page sees. */
export const COPYRIGHT_TEXT = `${COPYRIGHT_PARTS.before}${COPYRIGHT_PARTS.license}${COPYRIGHT_PARTS.between}${COPYRIGHT_PARTS.notice}${COPYRIGHT_PARTS.after}`;

/** The notice as one line of Markdown, with `LICENSE` and `NOTICE` linked. */
export const COPYRIGHT_MARKDOWN = `${COPYRIGHT_PARTS.before}[${COPYRIGHT_PARTS.license}](${LICENSE_URL})${COPYRIGHT_PARTS.between}[${COPYRIGHT_PARTS.notice}](${NOTICE_URL})${COPYRIGHT_PARTS.after}`;

/** The notice as the inner HTML of a paragraph, with `LICENSE` and `NOTICE` linked. */
export const COPYRIGHT_HTML = `${COPYRIGHT_PARTS.before}<a href="${LICENSE_URL}">${COPYRIGHT_PARTS.license}</a>${COPYRIGHT_PARTS.between}<a href="${NOTICE_URL}">${COPYRIGHT_PARTS.notice}</a>${COPYRIGHT_PARTS.after}`;
