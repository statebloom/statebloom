// Builds llms-full.txt (the llmstxt.org "full" companion) from the pages site/public/llms.txt lists.
// Pure functions over text; scripts/gen-llms-full.mjs does the file I/O against a built `dist/`.

import { COPYRIGHT_MARKDOWN } from './copyright.mjs';

export const LLMS_FULL_FILE = 'llms-full.txt';

/** Page paths (no leading or trailing slash, no `.md`) llms.txt links on `siteUrl`, in order, once each. */
export function listedPages(llmsText, siteUrl) {
  const origin = siteUrl.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const pattern = new RegExp(`\\[([^\\]]*)\\]\\(${origin}(/[^)\\s]*)\\)`, 'g');
  const seen = new Set();
  const pages = [];
  for (const [, title, rawPath] of llmsText.matchAll(pattern)) {
    const slug = rawPath
      .split('#')[0]
      .split('?')[0]
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.md$/, '');
    // The full file does not contain itself.
    if (slug === LLMS_FULL_FILE || seen.has(slug)) continue;
    seen.add(slug);
    pages.push({ slug, title });
  }
  return pages;
}

/**
 * Pages whose Markdown source is written under `src/pages/` by a generator that runs before the
 * build and is gitignored (gen-api-reference.mjs: `tutorial` and `api/**`; gen-designer-docs.mjs:
 * `tokens`, `override-contract`; gen-conformance-pages.mjs: `conformance`). There is no generator
 * for a Component Reference page here.
 */
const GENERATED_PAGES = new Set(['conformance', 'tutorial', 'tokens', 'override-contract']);

/** True when `slug` has a page source: an `.astro` or `.md` file under `src/pages/`, or a registered generator's output. */
export function hasPageSource(slug, sourceExists) {
  if (GENERATED_PAGES.has(slug) || slug.startsWith('api/')) return true;
  const base = slug === '' ? 'index' : slug;
  return ['astro', 'md'].some(
    (ext) => sourceExists(`src/pages/${base}.${ext}`) || sourceExists(`src/pages/${base}/index.${ext}`)
  );
}

/** Slugs `text` links on `siteUrl` that have no source. `sourceExists(path)` takes a path relative to the site root. */
export function unsourcedPages(text, siteUrl, sourceExists) {
  return listedPages(text, siteUrl)
    .map(({ slug }) => slug)
    .filter((slug) => !hasPageSource(slug, sourceExists));
}

/** Drops a leading `---` frontmatter block from a Markdown mirror. */
export function stripFrontmatter(markdown) {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
}

/** `markdown` without the copyright line a mirror ends with; the full file states it once, at its end. */
export function stripCopyright(markdown) {
  const text = markdown.trimEnd();
  return text.endsWith(COPYRIGHT_MARKDOWN) ? text.slice(0, -COPYRIGHT_MARKDOWN.length).trimEnd() : text;
}

/**
 * The full file: llms.txt's title and summary, then each listed page's text under its title and URL,
 * then the copyright notice once. `readPage(slug)` returns the page's Markdown mirror (with its
 * frontmatter) and throws when it is missing.
 */
export function buildLlmsFull(llmsText, siteUrl, readPage) {
  const head = llmsText.split(/^## /m)[0].trim();
  const sections = listedPages(llmsText, siteUrl).map(
    ({ slug, title }) =>
      `---\n\n<!-- page: ${title} -->\nSource: ${siteUrl}/${slug ? `${slug}/` : ''}\n\n${stripCopyright(stripFrontmatter(readPage(slug)))}`
  );
  return `${head}\n\nThis file holds the text of every page llms.txt lists, in that order, generated from the site build.\n\n${sections.join('\n\n')}\n\n---\n\n${COPYRIGHT_MARKDOWN}\n`;
}
