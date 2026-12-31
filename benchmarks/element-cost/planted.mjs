// benchmarks/element-cost/planted.mjs — a mistake for each variant that the end-state check has to
// catch. `--smoke` builds the page a second time with all of them and requires every variant to fail.

/**
 * Per variant the mistake, as a replacement in src/variants.ts, and how the failure it causes begins.
 * A variant has to fail like that: one that fails for another reason shows nothing about the check.
 */
export const PLANTED = {
  'define-view': {
    from: '<span>${label()}</span>',
    to: '<span>${label()}.</span>',
    shows: 'after mount: item 0 shows "Item 0."',
  },
  'html-element': {
    from: 'if (this.#span) this.#span.textContent = label;',
    to: '',
    shows: 'after update: item ',
  },
  'keyed-repeat': {
    from: 'remove: () => items.set([]),',
    to: 'remove: () => undefined,',
    shows: 'after remove: ',
  },
  lit: {
    from: '<span>${this.label}</span>',
    to: '<span>${this.label}.</span>',
    shows: 'after mount: item 0 shows "Item 0."',
  },
  react: {
    from: 'createElement(ReactItem, { key: id, label })',
    to: 'createElement(ReactItem, { key: id, label: `Item ${id}` })',
    shows: 'after update: item ',
  },
};

/** The Vite plugin that makes every mistake of {@link PLANTED}. */
export const plantMistakes = () => ({
  name: 'planted',
  enforce: 'pre',
  transform(code, id) {
    if (!/[\\/]element-cost[\\/]src[\\/]variants\.ts$/.test(id)) return undefined;
    let planted = code;
    for (const { from, to } of Object.values(PLANTED)) {
      if (!planted.includes(from)) throw new Error(`variants.ts no longer has "${from}"`);
      planted = planted.replace(from, () => to);
    }
    return { code: planted, map: null };
  },
});
