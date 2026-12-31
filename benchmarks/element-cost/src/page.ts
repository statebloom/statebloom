// The page of the element-cost scenario: one variant per load, `?variant=<name>`. The driver calls
// `elementCost`. Every mount, update and removal is followed by a check of the text of every item,
// outside the measured time.
import { variants, type Item } from './variants.js';

const container = document.querySelector('main') as HTMLElement;
container.className = 'items';
const name = new URLSearchParams(location.search).get('variant') as string;
// An own property only: `?variant=constructor` would otherwise call an inherited method.
if (!Object.hasOwn(variants, name)) throw new Error(`no variant ${name}`);
const variant = (variants[name] as (typeof variants)[string])(container);

const itemsOf = (count: number): Item[] =>
  Array.from({ length: count }, (_, id) => ({ id, label: `Item ${id}` }));

/** What differs from `labels` in the list on the page; `''` when nothing does. */
function difference(labels: readonly string[]): string {
  const { children } = variant.list;
  if (children.length !== labels.length) {
    return `${children.length} items, not ${labels.length}`;
  }
  for (const [index, label] of labels.entries()) {
    const item = children[index] as Element;
    const shown = (item.shadowRoot ?? item).textContent?.trim();
    if (shown !== label) return `item ${index} shows "${shown}", not "${label}"`;
  }
  return '';
}

function check(phase: string, labels: readonly string[]): void {
  const found = difference(labels);
  if (found) throw new Error(`after ${phase}: ${found}`);
}

/** Runs `change` until the page is laid out again, and returns the milliseconds that took. */
async function timed(change: () => unknown): Promise<number> {
  const start = performance.now();
  await change();
  void document.body.offsetHeight;
  return performance.now() - start;
}

async function sample(options: { count: number; cycles: number; updateMs: number }) {
  const { count, cycles, updateMs } = options;
  const items = itemsOf(count);
  const labels = items.map((item) => item.label);
  let mountMs = 0;
  let removeMs = 0;
  let spentUpdating = 0;
  let updates = 0;
  check('the start', []);
  for (let cycle = 1; cycle <= cycles; cycle += 1) {
    mountMs += await timed(() => variant.mount(items));
    check('mount', labels);
    if (cycle === cycles) {
      const updated = [...labels];
      const start = performance.now();
      do {
        updates += 1;
        // A prime stride, so that the updates are spread over the list.
        const index = (updates * 7919) % count;
        const label = `Item ${index} update ${updates}`;
        updated[index] = label;
        await variant.update(index, label);
        void document.body.offsetHeight;
        spentUpdating = performance.now() - start;
      } while (spentUpdating < updateMs);
      check('update', updated);
    }
    removeMs += await timed(() => variant.remove());
    check('remove', []);
  }
  return { mountMs, removeMs, updateMs: spentUpdating, updates };
}

let kept: Item[] = [];

const elementCost = {
  sample: (options: Parameters<typeof sample>[0]) => sample(options),
  /** Makes the data of `count` items, so that the memory read before `mount` holds it already. */
  prepare(count: number) {
    kept = itemsOf(count);
  },
  async mount() {
    await variant.mount(kept);
    check(
      'mount',
      kept.map((item) => item.label)
    );
  },
  async remove() {
    await variant.remove();
    check('remove', []);
  },
};
export type ElementCost = typeof elementCost;
Object.assign(globalThis, { elementCost });
