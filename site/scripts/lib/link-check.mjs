// link-check.mjs: fails when a glossary entry or a "How do I…?" row links a page, an anchor or a
// repository file that does not exist.
//
// What it resolves against: the sources, not a built `dist/`, so it runs before a build and in
// `pnpm run test:guards`. A site path (`/signals/#computed`) must be a page under `src/pages/`
// (`<slug>.astro`, `<slug>.md` or `<slug>/index.*`), and its `#anchor` an `id="…"` in that file or a
// heading whose id the layout derives from its text (scripts/lib/page-contents.mjs), or, for a
// Markdown page, a heading's GitHub-style slug, which is what Astro's Markdown renderer gives it.
// The tutorial is generated into src/pages/tutorial.md (gitignored) from guides/one-spectrum-tutorial.md,
// so it is read from that guide when the generated file is absent. Any other generated page
// (tokens, override-contract, api/**) counts only when its file exists, so an entry cannot link one
// from a fresh checkout. A link to the public repository (`…/blob/main/<path>`, `…/tree/main/<path>`)
// must name a file or directory that exists at `repoRoot`, and a `#anchor` on a Markdown file one of
// its headings. Everything else (another host, a relative path) is a problem, because an entry has
// no reason to use it.
//
// `entryLinkProblems` returns messages that name the entry; `assertEntryLinks` throws them, and is
// what `astro.config.mjs` runs at the start of a build.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLOSSARY, seeHref } from './glossary.mjs';
import { exampleUrl, HOW_DO_I, siteUrl } from './how-do-i.mjs';
import { markdownHeadings } from './markdown-headings.mjs';
import { withHeadingIds } from './page-contents.mjs';
import { PUBLIC_REPO } from './public-repo.mjs';
import { SITE_URL } from './site-url.mjs';

const siteRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Generated pages whose source is committed: the guide the generator copies. */
const COMMITTED_SOURCES = { '/tutorial/': 'guides/one-spectrum-tutorial.md' };

/** The anchors of Markdown `text`: the ids of its headings and explicit `id="…"`s. */
export function markdownAnchors(text) {
  const anchors = new Set([...text.matchAll(/\sid="([^"]*)"/g)].map((match) => match[1]));
  for (const { id } of markdownHeadings(text)) anchors.add(id);
  return anchors;
}

/** The anchors of an `.astro` page's source: explicit ids and the ids the layout gives headings without one. */
export function astroAnchors(source) {
  const body = source.replace(/^---[\s\S]*?\n---\n/, '');
  const anchors = new Set([...body.matchAll(/\sid="([^"]*)"/g)].map((match) => match[1]));
  for (const { id } of withHeadingIds(body).headings) anchors.add(id);
  return anchors;
}

/** The text and kind of the file behind site route `route` (`/signals/`), or null when there is none. */
function pageSource(route, { pagesDir, repoRoot }) {
  const slug = route === '/' ? 'index' : route.replaceAll(/^\/|\/$/g, '');
  for (const rel of [`${slug}.astro`, `${slug}.md`, `${slug}/index.astro`, `${slug}/index.md`]) {
    const file = join(pagesDir, rel);
    if (existsSync(file)) return { text: readFileSync(file, 'utf8'), markdown: rel.endsWith('.md') };
  }
  const committed = COMMITTED_SOURCES[route];
  if (committed && existsSync(join(repoRoot, committed))) {
    return { text: readFileSync(join(repoRoot, committed), 'utf8'), markdown: true };
  }
  return null;
}

/** Why `url` does not resolve, or null when it does. */
export function brokenLink(url, { pagesDir = join(siteRoot, 'src', 'pages'), repoRoot = join(siteRoot, '..') } = {}) {
  const [target, fragment] = url.split('#');
  const anchor = url.includes('#') ? fragment : null;
  if (target.startsWith(`${PUBLIC_REPO}/`)) {
    const repoPath = target.slice(PUBLIC_REPO.length + 1).replace(/^(?:blob|tree)\/main\//, '');
    const file = join(repoRoot, repoPath);
    if (repoPath === target.slice(PUBLIC_REPO.length + 1) || !existsSync(file)) {
      return `${repoPath} is not a file or directory of the repository`;
    }
    if (anchor === null) return null;
    if (statSync(file).isDirectory() || !file.endsWith('.md')) {
      return `#${anchor} cannot be checked: ${repoPath} is not a Markdown file`;
    }
    return markdownAnchors(readFileSync(file, 'utf8')).has(anchor)
      ? null
      : `${repoPath} has no heading or id "${anchor}"`;
  }
  const route = target.startsWith(`${SITE_URL}/`) ? target.slice(SITE_URL.length) : target;
  if (!route.startsWith('/')) return `${url} is neither a page of this site nor a file of the repository`;
  const source = pageSource(route.endsWith('/') ? route : `${route}/`, { pagesDir, repoRoot });
  if (source === null) return `${route} is not a page under src/pages/`;
  if (anchor === null) return null;
  const anchors = source.markdown ? markdownAnchors(source.text) : astroAnchors(source.text);
  return anchors.has(anchor) ? null : `${route} has no element with id "${anchor}"`;
}

/** Every link of the glossary and the rows, as `{ entry, url }`. `entry` names it in a message. */
export function entryLinks(glossary = GLOSSARY, rows = HOW_DO_I) {
  const links = [];
  for (const entry of glossary) {
    links.push({ entry: `glossary entry "${entry.id}"`, url: seeHref(entry.see) });
  }
  for (const row of rows) {
    const entry = `how-do-i row "${row.need}"`;
    links.push({ entry, url: siteUrl(row.guide.path) });
    if (row.example) links.push({ entry, url: exampleUrl(row.example) });
  }
  return links;
}

/** Messages for each broken link of the glossary and the rows, each naming its entry. Empty when all resolve. */
export function entryLinkProblems(options, links = entryLinks()) {
  const problems = [];
  for (const { entry, url } of links) {
    const reason = brokenLink(url, options);
    if (reason !== null) problems.push(`${entry} links ${url}: ${reason}.`);
  }
  return problems;
}

/** Throws when a glossary entry or a "How do I…?" row links something that does not exist. */
export function assertEntryLinks(options) {
  const problems = entryLinkProblems(options);
  if (problems.length > 0) {
    throw new Error(
      `A glossary entry or "How do I…?" row links a page, anchor or file that does not exist ` +
        `(site/scripts/lib/glossary.mjs, site/scripts/lib/how-do-i.mjs):\n  - ${problems.join('\n  - ')}`
    );
  }
}
