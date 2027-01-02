// page-contents.mjs: the "On this page" list of a docs page, read from the page's rendered HTML.
//
// src/layouts/DocsLayout.astro renders a page's slot to a string, runs `withHeadingIds` on it, and
// lists the result with `buildContents`. Working on the HTML means one path serves both the
// hand-written .astro pages and the Markdown-generated ones, with no client script. A heading that
// has no `id` gets one derived from its text, so every entry links to something.

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
};

function decodeEntities(text) {
  return text.replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === '#') {
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The text of an HTML fragment: tags removed, entities decoded, white space collapsed. */
export const plainText = (html) => decodeEntities(html.replaceAll(/<[^>]*>/g, '')).replaceAll(/\s+/g, ' ').trim();

const slugify = (text) =>
  text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, '-')
    .replaceAll(/^-+|-+$/g, '') || 'section';

/**
 * Every `h2` and `h3` of `html`, in order, as `{ level, id, text }` (`text` is the heading without
 * its markup), and `html` with an `id` added to each heading that had none. An id that another
 * element already uses is never reused. A heading with `data-needs-script` also has
 * `needsScript: true`.
 */
export function withHeadingIds(html) {
  const used = new Set([...html.matchAll(/\sid="([^"]*)"/g)].map((match) => match[1]));
  const headings = [];
  const out = html.replaceAll(/<h([23])\b([^>]*)>([\s\S]*?)<\/h\1>/g, (whole, level, attributes, inner) => {
    const text = plainText(inner);
    if (text === '') return whole;
    const existing = /\sid="([^"]*)"/.exec(attributes)?.[1];
    if (existing) {
      const needsScript = /\sdata-needs-script\b/.test(attributes);
      headings.push({ level: Number(level), id: existing, text, ...(needsScript && { needsScript }) });
      return whole;
    }
    const base = slugify(text);
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    headings.push({ level: Number(level), id, text });
    return `<h${level}${attributes} id="${id}">${inner}</h${level}>`;
  });
  return { html: out, headings };
}

/** A page shows contents from this many `h2` headings. */
export const MIN_SECTIONS = 3;

/**
 * The contents tree `[{ id, text, children: [{ id, text }] }]`, or null when the page has fewer
 * than `MIN_SECTIONS` `h2` headings. An `h3` belongs to the `h2` before it; one with no `h2`
 * before it is a top-level entry. A top-level entry keeps its heading's `needsScript`.
 */
export function buildContents(headings) {
  if (headings.filter((heading) => heading.level === 2).length < MIN_SECTIONS) return null;
  const tree = [];
  for (const { level, id, text, needsScript } of headings) {
    const parent = tree.at(-1);
    if (level === 3 && parent) parent.children.push({ id, text });
    else tree.push({ id, text, ...(needsScript && { needsScript }), children: [] });
  }
  return tree;
}
