#!/usr/bin/env node
// scripts/statebloom-guards/benchmark-published.mjs — fail when published text states a benchmark
// number that is not the current timing baseline's.
//
// Usage: node scripts/statebloom-guards/benchmark-published.mjs [--root <dir>] [--write]
//   (pnpm run check:benchmark-published)
//   --write  restamp every region from the baseline
// Exit: 0 every published number is current; 1 one is not; 2 the check could not run.
//
// A page publishes a number in a region, which this script fills from the timing baseline
// (benchmarks/baselines/timing.json, see benchmarks/README.md):
//
//   <!-- generated:benchmark.update.statebloom -->…<!-- /generated:benchmark.update.statebloom -->
//
// The name is `benchmark.<what>.<library>`: <what> is `update` (geometric mean of the operations),
// `startup`, `memory`, `transferred` or a benchmark id such as `01_run1k`; <library> is a library or
// `vs-median` (StateBloom relative to the median of the others). `benchmark.stamp` is the date,
// version, browser and machine, and a page with any number must have it. Before a run is adopted
// there is no value for any region, so a page that has one fails.
//
// Outside a region, a paragraph that names js-framework-benchmark may not state a measurement: a number
// with a unit of time or size, a percentage or x, or a comparison such as "twice as fast" and "three
// times the memory". A number in a paragraph that does not name the benchmark is not recognized.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readResultsBaseline } from '../../benchmarks/baselines.mjs';
import { summarize } from '../../benchmarks/harness/summary.mjs';
import { isEntryPoint } from '../lib/entry-point.mjs';
import { stampRegions } from '../lib/statebloom-generated.mjs';
import { lineOf, listFiles, parseOptions, rootFrom, runGuard, UsageError } from './lib.mjs';

const DIRS = ['adrs', 'examples', 'guides', 'packages', 'site/public', 'site/src'];
const FILES = ['README.md', 'CONTRIBUTING.md', 'benchmarks/README.md'];
const REGION = /<!-- generated:(benchmark\.[\w.-]+) -->([\s\S]*?)<!-- \/generated:\1 -->/g;
const MARKER = /<!-- \/?generated:benchmark\./g;
const STAMP = 'benchmark.stamp';
const NAMES_BENCHMARK = /js-framework-benchmark/i;
const MEASUREMENT = new RegExp(
  [
    String.raw`\b\d[\d,.]*(?:\s|&nbsp;|-)?(?:[mµn]?s|(?:milli|micro)?sec(?:ond)?s?|[kKMG]i?B|(?:kilo|mega)?bytes?|x|×|%|per ?cent)(?!\w)`,
    // "Twice" and "10 times" alone also count runs, so these need what they compare.
    String.raw`\b(?:(?:[\d,.]+|two|three|four|five|six|seven|eight|nine|ten)[\s-]times|twice|half|double|triple)\s+(?:as|the|that|faster|slower|quicker|smaller|larger|lighter|less|fewer|more)\b`,
  ].join('|'),
  'i'
);

const FORMAT = {
  ms: (value) => `${value.toFixed(1)} ms`,
  MiB: (value) => `${value.toFixed(1)} MiB`,
  bytes: (value) => `${(value / 1024).toFixed(1)} KiB`,
};
const METRIC_UNITS = { update: 'ms', startup: 'ms', memory: 'MiB', transferred: 'bytes' };

/** Every region name with its text, from the baseline's results. */
export function publishedValues(results) {
  const { libraries, verdict, statebloom, measured, chrome, hardware } = summarize(results);
  const values = {
    [STAMP]: `Measured ${measured} with StateBloom ${statebloom.version} (${statebloom.commit.slice(0, 7)}) in Chrome ${chrome} on ${hardware}`,
  };
  for (const [library, { metrics, benchmarks }] of Object.entries(libraries)) {
    for (const [name, value] of Object.entries(metrics)) {
      values[`benchmark.${name}.${library}`] = FORMAT[METRIC_UNITS[name]](value);
    }
    for (const [id, { median, unit }] of Object.entries(benchmarks)) {
      values[`benchmark.${id}.${library}`] = FORMAT[unit](median);
    }
  }
  const compared = { ...verdict?.metrics, ...verdict?.operations.byOperation };
  for (const [name, { ratio }] of Object.entries(compared)) {
    values[`benchmark.${name}.vs-median`] = `${ratio.toFixed(2)}x`;
  }
  return values;
}

/** What is wrong in one file; `values` is `null` while no run is the baseline. */
export function auditText(text, values) {
  const problems = [];
  const report = (index, message) => problems.push(`${lineOf(text, index)}: ${message}`);
  const regions = [...text.matchAll(REGION)];
  if ([...text.matchAll(MARKER)].length !== regions.length * 2) {
    report(text.search(MARKER), 'a generated:benchmark region is not closed under its own name');
  }
  for (const { 1: name, 2: content, index } of regions) {
    if (values === null) {
      report(index, `${name} is published, but no measured run is the timing baseline yet`);
    } else if (!(name in values)) report(index, `${name} is not a number the baseline has`);
    else if (content !== values[name]) {
      report(index, `${name} says "${content}"; the baseline says "${values[name]}"`);
    }
  }
  if (regions.length > 0 && !regions.some(([, name]) => name === STAMP)) {
    report(regions[0].index, `numbers are published without a ${STAMP} region (date and version)`);
  }
  let offset = 0;
  const outside = text.replaceAll(REGION, (region) => region.replaceAll(/[^\n]/g, ' '));
  for (const paragraph of outside.split(/(\n[ \t]*\n)/)) {
    const number = NAMES_BENCHMARK.test(paragraph) ? MEASUREMENT.exec(paragraph) : null;
    if (number !== null) {
      report(offset + number.index, `"${number[0]}" is a benchmark number outside a region`);
    }
    offset += paragraph.length;
  }
  return problems;
}

function main(argv) {
  const write = argv.includes('--write');
  const root = rootFrom(
    parseOptions(
      argv.filter((arg) => arg !== '--write'),
      ['root']
    )
  );
  const baseline = readResultsBaseline(root, 'timing');
  const values = baseline === null ? null : publishedValues(baseline.results);
  const files = [
    ...FILES.filter((rel) => existsSync(join(root, rel))),
    ...listFiles(root, DIRS, (rel) => /\.(?:astro|mdx?|txt)$/.test(rel)),
  ];
  if (files.length === 0) throw new UsageError(`no published text found under ${root}`);
  let failed = 0;
  let published = 0;
  for (const rel of files) {
    const file = join(root, rel);
    let text = readFileSync(file, 'utf8');
    const names = [...text.matchAll(REGION)].map(([, name]) => name);
    published += names.length;
    if (write && values !== null) {
      const known = Object.fromEntries(
        names.filter((name) => name in values).map((name) => [name, values[name]])
      );
      const stamped = stampRegions(text, known, rel);
      if (stamped !== text) writeFileSync(file, stamped);
      text = stamped;
    }
    for (const problem of auditText(text, values)) {
      failed += 1;
      console.error(`benchmark-published: ${rel}:${problem}`);
    }
  }
  if (failed > 0) {
    console.error(
      'State a number only in a region, and restamp with: node scripts/statebloom-guards/benchmark-published.mjs --write'
    );
    return 1;
  }
  console.log(
    `benchmark-published: ${published} published number(s) in ${files.length} files, ${baseline === null ? 'no timing baseline yet' : `all from ${baseline.path}`}.`
  );
  return 0;
}

if (isEntryPoint(import.meta.url))
  await runGuard('benchmark-published', () => main(process.argv.slice(2)));
