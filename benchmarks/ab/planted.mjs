// benchmarks/ab/planted.mjs — one regression per metric for `--self-test` to find, as Vite plugins for
// the page that is compared.

import { ELEMENT_COST } from './config.mjs';

const TEMPLATE = 'template: ({ rows, selected }) => {';
const spin = (ms) => `for (const end = performance.now() + ${ms}; performance.now() < end; ) {}`;

/** What is planted, and what each has to show as more. */
export const PLANTED = {
  update: { what: '0.1 ms in the template', shows: ['update', '04_select1k'] },
  memory: {
    what: '5,000 objects that stay',
    shows: ['memory', '21_ready-memory', '22_run-memory', '25_run-clear-memory'],
  },
  transferred: { what: 'one short string', shows: ['transferred'] },
  startup: { what: '30 ms before the element is defined', shows: ['startup'] },
};

const shownAtEachCount = (metric) => ELEMENT_COST.counts.map((count) => `${metric} ${count}`);

/** The same for `--element-cost`, where each is a replacement in element-cost/src/variants.ts. */
export const PLANTED_ELEMENT = {
  mount: {
    what: '0.4 µs per element',
    shows: shownAtEachCount('mount'),
    from: 'mount(items) {',
    to: `mount(items) { ${spin('items.length * 0.0004')}`,
  },
  remove: {
    what: '0.1 µs per element',
    shows: shownAtEachCount('remove'),
    from: 'remove() {',
    to: `remove() { ${spin('elements.length * 0.0001')}`,
  },
  memory: {
    what: 'an array of 32 numbers that each element keeps',
    shows: shownAtEachCount('memory'),
    from: 'element.label = item.label;',
    to: 'element.label = item.label; Object.assign(element, { planted: Array(32).fill(0) });',
  },
};

const prepend = {
  memory: 'globalThis.planted = Array.from({ length: 5000 }, (_, at) => ({ at }));',
  transferred: "globalThis.planted = 'x';",
  startup: spin(30),
};

/** The plugin that plants the regression of `metric` in element-cost/src/variants.ts. */
export const plantInElement = (metric) => ({
  name: 'planted',
  enforce: 'pre',
  transform(code, id) {
    if (!/[\\/]element-cost[\\/]src[\\/]variants\.ts$/.test(id)) return undefined;
    const { from, to } = PLANTED_ELEMENT[metric];
    if (!code.includes(from)) throw new Error(`variants.ts no longer has "${from}"`);
    return { code: code.replace(from, () => to), map: null };
  },
});

/** The plugin that plants the regression of `metric` in statebloom/src/main.ts. */
export const plant = (metric) => ({
  name: 'planted',
  enforce: 'pre',
  transform(code, id) {
    if (!/[\\/]statebloom[\\/]src[\\/]main\.ts$/.test(id)) return undefined;
    if (metric !== 'update') return { code: `${prepend[metric]}\n${code}`, map: null };
    if (!code.includes(TEMPLATE)) throw new Error(`main.ts no longer has "${TEMPLATE}"`);
    return { code: code.replace(TEMPLATE, () => `${TEMPLATE} ${spin(0.1)}`), map: null };
  },
});
