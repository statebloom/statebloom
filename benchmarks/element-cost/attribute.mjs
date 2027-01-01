#!/usr/bin/env node
// benchmarks/element-cost/attribute.mjs — where the removal of an element spends its time and what keeps
// the memory of a mounted one, for the two variants that `PASS_RULE` compares, side by side. What the
// numbers mean and what not: benchmarks/README.md, "Where the cost is".
//
// Usage: node benchmarks/element-cost/attribute.mjs [--metrics <list>] [--count <n>] [--rounds <n>]
//          [--all]   (pnpm bench:element-attribution)
//   --metrics  remove, memory or both, separated by a comma (default: both)
//   --count    how many elements are mounted (default: 10000)
//   --rounds   how often the removal loads both variants anew (default: 6)
//   --all      also the small entries, which the tables leave out
// It reads the working tree, writes nothing, gates nothing and refuses to run in CI.
// Exit: 0 done; 2 bad usage or a failure.

import { SourceMap } from 'node:module';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { isEntryPoint } from '../../scripts/lib/entry-point.mjs';
import { runGuard, UsageError } from '../../scripts/statebloom-guards/lib.mjs';
import { bundleWorkingTree, launch, serve } from '../ab/driver.mjs';
import { attributeHeap, attributeTime, mergeCalls, sideBySide } from '../harness/attribution.mjs';
import { collectFacts } from '../harness/preflight.mjs';
import { generator, shuffle } from '../harness/schedule.mjs';
import { PASS_RULE } from './config.mjs';

const NAME = 'bench:element-attribution';
const METRICS = ['remove', 'memory'];
const PAIR = [PASS_RULE.subject, PASS_RULE.reference];
/** In each round and for each variant: removals before the first one counts, and how many count. */
const WARMUPS = 5;
const REMOVALS = 8;
/** µs between two samples of the profile. */
const INTERVAL = 100;
const say = (message = '') => console.log(message);

export function parseCommand(argv) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        all: { type: 'boolean', default: false },
        count: { type: 'string', default: '10000' },
        metrics: { type: 'string', default: METRICS.join(',') },
        rounds: { type: 'string', default: '6' },
      },
    }));
  } catch (error) {
    throw new UsageError(error.message);
  }
  const metrics = values.metrics.split(',');
  const unknown = metrics.filter((metric) => !METRICS.includes(metric));
  if (unknown.length > 0) throw new UsageError(`unknown metric: ${unknown.join(', ')}`);
  const [count, rounds] = [Number(values.count), Number(values.rounds)];
  for (const [flag, value] of Object.entries({ count, rounds })) {
    if (!Number.isInteger(value) || value < 1) {
      throw new UsageError(`--${flag} needs a whole number from 1`);
    }
  }
  return { all: values.all, count, metrics, rounds };
}

/** Keeps the names of the functions, and says which file each came from. */
const readable = {
  name: 'readable',
  config: () => ({ build: { minify: false, sourcemap: true } }),
};

/** The name and the file of a function in the bundle `files`, by its frame in a profile. */
function namer(files) {
  const maps = new Map();
  return ({ url, functionName, lineNumber, columnNumber }) => {
    const file = decodeURIComponent(new URL(url).pathname.replace(/^\/0\//, ''));
    if (!maps.has(file)) maps.set(file, new SourceMap(JSON.parse(files[`${file}.map`].toString())));
    const { originalSource, originalLine } = maps.get(file).findEntry(lineNumber, columnNumber);
    const from = originalSource === undefined ? file : basename(originalSource);
    return functionName === '' ? `(${from}:${originalLine + 1})` : `${functionName} (${from})`;
  };
}

/** Runs in the page: removes the list and lays the page out, which have to be told apart. */
function installRemoval() {
  const layOutPage = () => globalThis.document.body.offsetHeight;
  Object.assign(globalThis, {
    async removeAndLayOut() {
      const start = performance.now();
      await globalThis.elementCost.remove();
      layOutPage();
      return performance.now() - start;
    },
  });
}

async function openVariant(browser, url, variant, count) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.addInitScript(installRemoval);
  await page.goto(`${url}?variant=${variant}`);
  await page.waitForFunction(() => 'elementCost' in globalThis);
  await page.evaluate((items) => globalThis.elementCost.prepare(items), count);
  const devtools = await context.newCDPSession(page);
  return { page, devtools, close: () => context.close() };
}

const mount = (page) => page.evaluate(() => globalThis.elementCost.mount());
const remove = (page) => page.evaluate(() => globalThis.removeAndLayOut());

/** ns per element, by variant: `plain` without the profiler, and what {@link attributeTime} returns. */
async function profileRemoval(browser, { url, nameOf, count, rounds }) {
  const random = generator(Date.now() >>> 0);
  const taken = Object.fromEntries(
    PAIR.map((variant) => [
      variant,
      { plain: 0, kinds: {}, self: {}, calls: { name: '', time: 0, calls: new Map() } },
    ])
  );
  const scale = 1000 / (count * rounds * REMOVALS);
  const add = (group, values) => {
    for (const [name, time] of Object.entries(values)) {
      group[name] = (group[name] ?? 0) + time * scale;
    }
  };
  for (let round = 0; round < rounds; round += 1) {
    for (const variant of shuffle(PAIR, random)) {
      const { page, devtools, close } = await openVariant(browser, url, variant, count);
      const result = taken[variant];
      await devtools.send('Profiler.enable');
      await devtools.send('Profiler.setSamplingInterval', { interval: INTERVAL });
      for (let at = -WARMUPS; at < REMOVALS; at += 1) {
        // Without and with the profiler in turn, so that both see the page equally warm.
        for (const profiled of [false, true]) {
          await mount(page);
          await devtools.send('HeapProfiler.collectGarbage');
          if (profiled) await devtools.send('Profiler.start');
          const ms = await remove(page);
          const profile = profiled ? (await devtools.send('Profiler.stop')).profile : undefined;
          if (at < 0) continue;
          if (profile === undefined) {
            result.plain += ms * 1000 * scale;
            continue;
          }
          const { kinds, self, calls } = attributeTime(profile, {
            isPage: (address) => address.startsWith(new URL('.', url).href),
            layoutIn: 'layOutPage',
            nameOf,
          });
          add(result.kinds, kinds);
          add(result.self, self);
          mergeCalls(result.calls, calls);
        }
      }
      await close();
    }
  }
  const scaleCalls = (call) => {
    call.time *= scale;
    for (const inner of call.calls.values()) scaleCalls(inner);
  };
  for (const { calls } of Object.values(taken)) scaleCalls(calls);
  return taken;
}

async function heapSnapshot(devtools) {
  const chunks = [];
  const take = ({ chunk }) => chunks.push(chunk);
  devtools.on('HeapProfiler.addHeapSnapshotChunk', take);
  await devtools.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  devtools.off('HeapProfiler.addHeapSnapshotChunk', take);
  return JSON.parse(chunks.join(''));
}

/** Bytes per element, by variant, as {@link attributeHeap} returns them. */
async function snapshotMemory(browser, { url, count }) {
  const taken = {};
  for (const variant of PAIR) {
    const { page, devtools, close } = await openVariant(browser, url, variant, count);
    // Makes what the first mounts of a page make once.
    for (let warmup = 0; warmup < 2; warmup += 1) {
      await mount(page);
      await remove(page);
    }
    const before = await heapSnapshot(devtools);
    await mount(page);
    const tag = await page.evaluate(
      () => globalThis.document.querySelector('.items > *')?.localName ?? ''
    );
    taken[variant] = attributeHeap(before, await heapSnapshot(devtools), tag);
    await close();
  }
  return taken;
}

const WIDTH = 12;
const number = (value) => value.toFixed(1).padStart(WIDTH);

/** Prints a table of both variants, the largest difference first. */
function table(title, unit, rows) {
  say(`\n${title}, ${unit} per element`);
  say(
    `${PAIR.map((variant) => variant.padStart(WIDTH)).join(' ')} ${'difference'.padStart(WIDTH)}`
  );
  for (const row of rows) {
    say(`${number(row.subject)} ${number(row.reference)} ${number(row.difference)}  ${row.name}`);
  }
}

function printCalls(call, least, depth = 0) {
  const calls = [...call.calls.values()].toSorted((a, b) => b.time - a.time);
  for (const inner of calls) {
    if (inner.time < least) continue;
    say(`${number(inner.time)}  ${'  '.repeat(depth)}${inner.name}`);
    printCalls(inner, least, depth + 1);
  }
}

function printRemoval(taken, all) {
  const [subject, reference] = PAIR.map((variant) => taken[variant]);
  const least = all ? 0 : 2;
  const total = ({ kinds }) => Object.values(kinds).reduce((sum, time) => sum + time, 0);
  table('removal', 'ns', [
    ...sideBySide(
      { 'without the profiler': subject.plain },
      { 'without the profiler': reference.plain }
    ),
    ...sideBySide({ 'in the profile': total(subject) }, { 'in the profile': total(reference) }),
  ]);
  table('removal: by kind', 'ns', sideBySide(subject.kinds, reference.kinds));
  table(
    'removal: by function, without its callees',
    'ns',
    sideBySide(subject.self, reference.self, least)
  );
  for (const variant of PAIR) {
    say(`\nremoval: calls of ${variant}, each with its callees, ns per element`);
    printCalls(taken[variant].calls, least);
  }
}

function printMemory(taken, all) {
  const [subject, reference] = PAIR.map((variant) => taken[variant]);
  const least = all ? 0 : 4;
  const totals = ({ total, shared }) => ({ total, 'of which in shared tables': shared });
  table('memory', 'bytes', sideBySide(totals(subject), totals(reference)));
  table('memory: by what holds it', 'bytes', sideBySide(subject.holders, reference.holders, least));
  table('memory: by type', 'bytes', sideBySide(subject.types, reference.types, least));
  table(
    'memory: by the way from the element',
    'bytes',
    sideBySide(subject.paths, reference.paths, least)
  );
}

async function main(argv) {
  const { all, count, metrics, rounds } = parseCommand(argv);
  if (collectFacts().ci)
    throw new UsageError('CI is set in the environment; this never runs in CI');
  const files = await bundleWorkingTree('element-cost', [readable]);
  const served = await serve([files]);
  const browser = await launch();
  const [url] = served.urls;
  try {
    if (metrics.includes('remove')) {
      const nameOf = namer(files);
      printRemoval(await profileRemoval(browser, { url, nameOf, count, rounds }), all);
    }
    if (metrics.includes('memory')) printMemory(await snapshotMemory(browser, { url, count }), all);
  } finally {
    await browser.close();
    await served.close();
  }
  return 0;
}

if (isEntryPoint(import.meta.url)) await runGuard(NAME, () => main(process.argv.slice(2)));
