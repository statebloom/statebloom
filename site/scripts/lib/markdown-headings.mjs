// markdown-headings.mjs: the headings of a Markdown text and the id each gets when it is rendered.
//
// GitHub and Astro number the ids alike (both as the `github-slugger` package does): a heading whose
// id another heading of the page already has gets `-1`, `-2` and so on after it. So the id of a
// heading depends on the page it is on, and a link to one is made from the text of that whole page.

/** The id GitHub-style Markdown rendering gives a heading, before a `-1` suffix for a repeat. */
export function markdownSlug(text) {
  return text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replaceAll(' ', '-');
}

/** The headings of `markdown` in order, as `{ id, level, source }`: `source` is the heading's own Markdown. */
export function markdownHeadings(markdown) {
  const headings = [];
  /** How often each id was wanted; every id in use has an entry. */
  const wanted = new Map();
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const heading = fenced ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (!heading) continue;
    const [, marks, source] = heading;
    const plain = source
      .replaceAll(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      // A `_` in code belongs to the name.
      .replaceAll(/`([^`]*)`|[*_]/g, (_mark, code) => code ?? '');
    const base = markdownSlug(plain);
    let id = base;
    while (wanted.has(id)) {
      const count = wanted.get(base) + 1;
      wanted.set(base, count);
      id = `${base}-${count}`;
    }
    wanted.set(id, 0);
    headings.push({ id, level: marks.length, source });
  }
  return headings;
}

/** The id of each export's own heading (`` ### `name` ``) on the API page `markdown`, by export name. */
export function exportAnchors(markdown) {
  const anchors = new Map();
  for (const { id, level, source } of markdownHeadings(markdown)) {
    const name = level === 3 ? /^`([^`]+)`$/.exec(source)?.[1] : undefined;
    if (name !== undefined && !anchors.has(name)) anchors.set(name, id);
  }
  return anchors;
}
