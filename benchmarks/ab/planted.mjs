// benchmarks/ab/planted.mjs — one regression per metric for `--self-test` to find, as Vite plugins for
// the benchmark implementation.

const spin = (ms) => `for (const end = performance.now() + ${ms}; performance.now() < end; ) {}`;

/** What is planted, and what each has to show as more. */
export const PLANTED = {
  update: { what: '0.1 ms in every click', shows: ['update', '04_select1k'] },
  memory: {
    what: '5,000 objects that stay',
    shows: ['memory', '21_ready-memory', '22_run-memory', '25_run-clear-memory'],
  },
  transferred: { what: 'one short string', shows: ['transferred'] },
  startup: { what: '30 ms before the element is defined', shows: ['startup'] },
};

const prepend = {
  update: `document.addEventListener('click', () => { ${spin(0.1)} }, true);`,
  memory: 'globalThis.planted = Array.from({ length: 5000 }, (_, at) => ({ at }));',
  transferred: "globalThis.planted = 'x';",
  startup: spin(30),
};

/** The plugin that plants the regression of `metric`. */
export const plant = (metric) => ({
  name: 'planted',
  enforce: 'pre',
  transform(code, id) {
    if (!/[\\/]statebloom[\\/]src[\\/]main\.ts$/.test(id)) return undefined;
    return { code: `${prepend[metric]}\n${code}`, map: null };
  },
});
