// benchmarks/interactions/planted.mjs — a mistake for each interaction scenario that makes its end state
// wrong. `--smoke` builds the page a second time with all of them and requires every scenario to fail.

import { basename } from 'node:path';

/**
 * Per scenario the mistake, as a replacement in a file of src/, and how what the page then shows at the end
 * begins (`state` in src/). A scenario has to fail with that state: one that fails for another reason, such as
 * a page that was too slow, shows nothing about its check.
 */
export const PLANTED = {
  'filter-grid': {
    file: 'components.ts',
    from: 'globalFilter: query()',
    to: "globalFilter: ''",
    shows: '"item 42": 10000 items, first Item 0',
  },
  'open-dialog': {
    file: 'components.ts',
    from: "${input({ label: 'State' })}",
    to: '',
    shows: '"Edit item" with 2 fields, focus inside',
  },
  'scroll-rows': {
    file: 'components.ts',
    from: 'document.querySelector(\'sb-table [role="grid"]\')!.scrollTop = 0;',
    to: "addEventListener('wheel', (event) => event.preventDefault(), { passive: false });",
    shows: 'first in view Row 0',
  },
  'write-during-sync': {
    file: 'store.ts',
    from: 'title: `Renamed ${play}`',
    to: "title: 'Renamed'",
    shows: 'Renamed, ',
  },
  'cold-store': {
    file: 'store.ts',
    from: 'page.open(DATA.firstNotes)',
    to: 'page.open(DATA.firstNotes - 1)',
    shows: 'Open, 99 notes, first Note 0',
  },
};

/** The Vite plugin that makes every mistake of {@link PLANTED}. */
export const plantMistakes = () => ({
  name: 'planted',
  enforce: 'pre',
  transform(code, id) {
    if (!/[\\/]interactions[\\/]src[\\/]/.test(id)) return undefined;
    let planted = code;
    for (const { file, from, to } of Object.values(PLANTED)) {
      if (basename(id) !== file) continue;
      if (!planted.includes(from)) throw new Error(`${file} no longer has "${from}"`);
      planted = planted.replace(from, () => to);
    }
    return { code: planted, map: null };
  },
});
