// benchmarks/element-cost/driver.mjs — builds and serves the page of the element-cost scenario and
// measures one variant at one count in a browser of its own.

import { chromium } from '@playwright/test';
import { join } from 'node:path';
import { build } from 'vite';
import { BENCHMARKS_DIR } from '../harness/config.mjs';
import { EndStateError } from '../interactions/driver.mjs';

/** Builds the page with the Vite `plugins`, and serves it from this process. */
export async function servePage(plugins = []) {
  const { output } = /** @type {any} */ (
    await build({
      configFile: false,
      root: join(BENCHMARKS_DIR, 'element-cost'),
      logLevel: 'error',
      plugins,
      build: { write: false, target: 'esnext', chunkSizeWarningLimit: Infinity },
    })
  );
  const files = Object.fromEntries(
    output.map((file) => [`/${file.fileName}`, file.type === 'chunk' ? file.code : file.source])
  );
  files['/'] = files['/index.html'];
  // Loaded here and not at the top: it exists once the packages are built.
  const { servePolicyPage } = await import('../../packages/view/dist/policy-page.test.support.js');
  return servePolicyPage(files, { policy: () => undefined });
}

/**
 * The page is idle this long before a garbage collection and before a reading. Without it, what the
 * DOM's heap reports moves by thousands of bytes per element from one reading to the next.
 */
const SETTLE_MS = 100;

/** The heap of the page in bytes, without garbage: JavaScript, DOM objects and backing stores. */
async function heapBytes(page, devtools) {
  const settle = () =>
    page.evaluate((ms) => new Promise((resolve) => setTimeout(resolve, ms)), SETTLE_MS);
  for (let collection = 0; collection < 3; collection += 1) {
    await settle();
    await devtools.send('HeapProfiler.collectGarbage');
  }
  await settle();
  const { usedSize, embedderHeapUsedSize, backingStorageSize } = /** @type {any} */ (
    await devtools.send('Runtime.getHeapUsage')
  );
  if (embedderHeapUsedSize === undefined || backingStorageSize === undefined) {
    throw new Error('this Chromium does not report the heap of the DOM');
  }
  return usedSize + embedderHeapUsedSize + backingStorageSize;
}

/** Heap per element that a mounted list of `count` items keeps. */
export async function memoryPerElement(page, devtools, count) {
  // Makes what the first mounts of a page make once: code, templates, caches and pools.
  await page.evaluate(
    (items) => globalThis.elementCost.sample({ count: items, cycles: 2, updateMs: 0 }),
    count
  );
  await page.evaluate((items) => globalThis.elementCost.prepare(items), count);
  let kept = 0;
  // The first pair of readings is higher than the ones after it, so only the second counts.
  for (let reading = 0; reading < 2; reading += 1) {
    await page.evaluate(() => globalThis.elementCost.remove());
    const before = await heapBytes(page, devtools);
    await page.evaluate(() => globalThis.elementCost.mount());
    kept = (await heapBytes(page, devtools)) - before;
  }
  await page.evaluate(() => globalThis.elementCost.remove());
  return kept / count;
}

/**
 * Measures `variant` with `count` items on the page at `url`, in a new browser, as `size`
 * (config.mjs) says, and returns `{ benchmark, values }` per metric, `benchmark` being
 * `<metric>.<count>`. Throws an `EndStateError` when the page does not show what it has to.
 */
export async function measureVariant(variant, count, { url, headless, size }) {
  const { warmups, samples, elements, updateMs } = size;
  const cycles = Math.max(1, Math.round(elements / count));
  const browser = await chromium.launch({ headless });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${url}?variant=${variant}`);
    try {
      await page.waitForFunction(() => 'elementCost' in globalThis, undefined, { timeout: 30_000 });
      const devtools = await page.context().newCDPSession(page);
      const memory = await memoryPerElement(page, devtools, count);
      /** @type {Record<'mount' | 'update' | 'remove' | 'memory', number[]>} */
      const taken = { mount: [], update: [], remove: [], memory: [memory] };
      for (let play = 1; play <= warmups + samples; play += 1) {
        const reading = await page.evaluate((options) => globalThis.elementCost.sample(options), {
          count,
          cycles,
          updateMs,
        });
        if (play <= warmups) continue;
        taken.mount.push((reading.mountMs * 1000) / (cycles * count));
        taken.remove.push((reading.removeMs * 1000) / (cycles * count));
        taken.update.push((reading.updateMs * 1000) / reading.updates);
      }
      return Object.entries(taken).map(([metric, values]) => {
        if (!values.every(Number.isFinite)) throw new Error(`${metric} was not measured`);
        return { benchmark: `${metric}.${count}`, values };
      });
    } catch (error) {
      if (errors.length > 0) throw new Error(`the page threw: ${errors.join('; ')}`);
      const shown = /after (the start|mount|update|remove): .*/.exec(error.message);
      if (shown) throw new EndStateError(shown[0], shown[0]);
      throw error;
    }
  } finally {
    await browser.close();
  }
}
