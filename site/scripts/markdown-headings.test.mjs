import { describe, expect, it } from 'vitest';
import { exportAnchors, markdownHeadings } from './lib/markdown-headings.mjs';

const ids = (markdown) => markdownHeadings(markdown).map(({ id }) => id);

describe('exportAnchors', () => {
  it('tells two exports apart whose names differ only in case', () => {
    const page = '# `@statebloom/view`\n\n### `queryError`\n\n### `QueryError`\n';
    expect([...exportAnchors(page)]).toEqual([
      ['queryError', 'queryerror'],
      ['QueryError', 'queryerror-1'],
    ]);
  });

  it('counts every heading of the page, and reads only the ones of exports', () => {
    const page = '## Signal\n\n### `signal`\n\n#### `MAX_ROWS`\n\n### Notes\n\n### `MAX_ROWS`\n';
    expect([...exportAnchors(page)]).toEqual([
      ['signal', 'signal-1'],
      ['MAX_ROWS', 'max_rows-1'],
    ]);
  });
});

describe('markdownHeadings', () => {
  // What github-slugger 2 returns for these headings.
  it('gives a repeat the next free number', () => {
    expect(ids('# ok\n# Ok-1\n# OK\n# ok\n# ok-1\n')).toEqual(['ok', 'ok-1', 'ok-2', 'ok-3', 'ok-1-1']);
  });

  it('skips fenced code, and drops the marks of emphasis and links but not a `_` in code', () => {
    expect(ids('## The _old_ [way](/x)\n```\n# no\n```\n## `a_b` **c**\n')).toEqual(['the-old-way', 'a_b-c']);
  });
});
