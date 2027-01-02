import { describe, expect, it } from 'vitest';
import { buildContents, withHeadingIds } from './lib/page-contents.mjs';

describe('withHeadingIds', () => {
  it('reads h2 and h3 in order, strips markup, decodes entities and keeps existing ids', () => {
    const html =
      '<h1>Title</h1><h2 id="signals">Signals</h2><p>x</p><h3>The <code>count</code> &amp; more&hellip;</h3><h4>skip</h4>';
    const { html: out, headings } = withHeadingIds(html);
    expect(headings).toEqual([
      { level: 2, id: 'signals', text: 'Signals' },
      { level: 3, id: 'the-count-more', text: 'The count & more…' },
    ]);
    expect(out).toContain('<h2 id="signals">Signals</h2>');
    expect(out).toContain('<h3 id="the-count-more">The <code>count</code> &amp; more&hellip;</h3>');
  });

  it('never gives a heading an id that is already taken', () => {
    const { headings } = withHeadingIds('<h2 id="example">A</h2><h2>Example</h2><h2>Example</h2>');
    expect(headings.map((h) => h.id)).toEqual(['example', 'example-2', 'example-3']);
  });

  it('keeps the attributes and the empty anchor span of a heading that has an id', () => {
    const { headings, html } = withHeadingIds('<h3 id="sb201-slug"><span id="SB201"></span>Title</h3>');
    expect(headings).toEqual([{ level: 3, id: 'sb201-slug', text: 'Title' }]);
    expect(html).toBe('<h3 id="sb201-slug"><span id="SB201"></span>Title</h3>');
  });
});

describe('buildContents', () => {
  const h = (level, id) => ({ level, id, text: id });

  it('is null below three h2 headings', () => {
    expect(buildContents([h(2, 'a'), h(3, 'a1'), h(2, 'b'), h(3, 'b1'), h(3, 'b2')])).toBeNull();
  });

  it('nests each h3 under the h2 before it', () => {
    expect(buildContents([h(2, 'a'), h(3, 'a1'), h(2, 'b'), h(2, 'c'), h(3, 'c1'), h(3, 'c2')])).toEqual([
      { id: 'a', text: 'a', children: [{ id: 'a1', text: 'a1' }] },
      { id: 'b', text: 'b', children: [] },
      {
        id: 'c',
        text: 'c',
        children: [
          { id: 'c1', text: 'c1' },
          { id: 'c2', text: 'c2' },
        ],
      },
    ]);
  });

  it('marks the entry of a heading that only a script shows', () => {
    const { headings } = withHeadingIds('<h2 id="try" data-needs-script>Try</h2><h2>Run</h2><h2>Checked</h2>');
    expect(buildContents(headings)?.map((entry) => entry.needsScript === true)).toEqual([true, false, false]);
  });

  it('lists an h3 before any h2 as a top-level entry', () => {
    expect(buildContents([h(3, 'x'), h(2, 'a'), h(2, 'b'), h(2, 'c')])?.[0]).toEqual({ id: 'x', text: 'x', children: [] });
  });
});
