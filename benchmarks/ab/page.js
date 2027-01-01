// Loaded before the page of a variant: plays one operation of js-framework-benchmark and times it.
//
// `script` is the click: the handler, the signals, the template and the DOM writes all run before
// `click()` returns. `total` adds the style and layout that reading a height makes the browser do.
// Painting is in neither.
(() => {
  // The labels are random and their width changes the layout, so both variants get the same ones.
  let state = 0;
  Math.random = () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };

  const find = (selector) => {
    const found = document.querySelector(selector);
    if (found === null) throw new Error(`the page has no ${selector}`);
    return found;
  };
  const click = (selector) => find(selector).click();
  const cell = (row, rest) => `tbody > tr:nth-of-type(${row}) > td:nth-of-type(${rest}`;
  const rows = () => document.querySelectorAll('tbody > tr').length;
  const text = (row, column) => find(`${cell(row, column)})`).textContent.trim();
  const fill = () => click('#run');
  const empty = () => click('#clear');

  /**
   * `before` prepares a sample, `target` is what its repetition `i` clicks, and `state` what a click
   * changes: it has to differ after every one.
   */
  const operations = {
    '01_run1k': { before: empty, target: () => '#run', state: rows, rows: 1000 },
    '02_replace1k': { before: fill, target: () => '#run', state: () => text(1, 1), rows: 1000 },
    '03_update10th1k_x16': {
      before: fill,
      target: () => '#update',
      state: () => text(991, 2),
      rows: 1000,
    },
    '04_select1k': {
      before: fill,
      target: (i) => `${cell(2 + i, 2)}) > a`,
      state: () =>
        [...document.querySelectorAll('tbody > tr.danger')].map((row) => row.rowIndex).join(),
      rows: 1000,
    },
    '05_swap1k': { before: fill, target: () => '#swaprows', state: () => text(2, 1), rows: 1000 },
    '06_remove-one-1k': {
      before: fill,
      target: () => `${cell(4, 3)}) > a > span`,
      state: rows,
      rows: undefined,
    },
    '07_create10k': { before: empty, target: () => '#runlots', state: rows, rows: 10_000 },
    '08_create1k-after1k_x2': { before: fill, target: () => '#add', state: rows, rows: 2000 },
    '09_clear1k_x8': { before: fill, target: () => '#clear', state: rows, rows: 0 },
  };

  const layout = () => document.body.offsetHeight;

  /** Milliseconds per click of `name`, over `repeats` clicks. */
  function sample(name, repeats, seed) {
    const operation = operations[name];
    state = seed;
    operation.before();
    layout();
    globalThis.gc();
    let script = 0;
    let total = 0;
    for (let i = 0; i < repeats; i += 1) {
      const target = find(operation.target(i));
      const shown = operation.state();
      const start = performance.now();
      target.click();
      const done = performance.now();
      layout();
      total += performance.now() - start;
      script += done - start;
      if (operation.state() === shown)
        throw new Error(`${name} changed nothing before it returned`);
    }
    if (operation.rows !== undefined && rows() !== operation.rows) {
      throw new Error(`${name} left ${rows()} rows instead of ${operation.rows}`);
    }
    return { script: script / repeats, total: total / repeats };
  }

  /** Throws when `name` goes on changing the document after the click has returned. */
  async function finishesInClick(name) {
    const operation = operations[name];
    operation.before();
    const observer = new MutationObserver(() => {});
    observer.observe(document, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    click(operation.target(0));
    const during = observer.takeRecords().length;
    let after = 0;
    for (let frame = 0; frame < 2; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      after += observer.takeRecords().length;
    }
    observer.disconnect();
    if (during === 0 || after > 0) {
      throw new Error(
        `${name} changed the document ${during} times in the click and ${after} after it`
      );
    }
  }

  /** Brings the page, in this order, into the states that upstream's three memory benchmarks measure. */
  const states = {
    '21_ready-memory': () => {},
    '22_run-memory': fill,
    '25_run-clear-memory': () => {
      empty();
      for (let cycle = 1; cycle < 5; cycle += 1) {
        fill();
        empty();
      }
    },
  };

  globalThis.ab = { finishesInClick, sample, states };
})();
