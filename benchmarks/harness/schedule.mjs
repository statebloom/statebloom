// benchmarks/harness/schedule.mjs — the order a run measures in, and how long it will take.

import { MEMORY, OPERATIONS, PAGE_LOAD } from './config.mjs';

/** A seeded generator (mulberry32), so an interrupted run resumes in the order it started with. */
export function generator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** `items` in an order drawn from `random`. */
export function shuffle(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Every item once per round, in an order shuffled for that round.
 * @template Item
 * @param {{ seed: number, rounds: number, items: Item[] }} plan
 * @returns {{ item: Item, round: number }[]}
 */
export function shuffledRounds({ seed, rounds, items }) {
  const random = generator(seed);
  return Array.from({ length: rounds }, (_, index) =>
    shuffle(items, random).map((item) => ({ item, round: index + 1 }))
  ).flat();
}

/** Upstream takes 15 samples of an operation and adds more to a noisy one; keep that proportion. */
export const iterationsOf = (cpuIterations, additionalRuns = 0) =>
  cpuIterations + Math.ceil((additionalRuns * cpuIterations) / 15);

/**
 * Every unit of a run, in order: per round the benchmarks are shuffled, and within each benchmark
 * the libraries are, so no library is always measured first or on a warmer machine.
 * @param {{ seed: number, settings: { rounds: number, cpuIterations: number, pageLoads: number }, libraries: string[], additionalRuns?: Record<string, number> }} plan
 */
export function schedule({ seed, settings, libraries, additionalRuns = {} }) {
  const random = generator(seed);
  const pageLoads = Array.from({ length: settings.pageLoads }, () => PAGE_LOAD);
  const units = [];
  for (let round = 1; round <= settings.rounds; round += 1) {
    for (const benchmark of shuffle([...OPERATIONS, ...MEMORY, ...pageLoads], random)) {
      const iterations = OPERATIONS.includes(benchmark)
        ? iterationsOf(settings.cpuIterations, additionalRuns[benchmark])
        : 1;
      for (const library of shuffle(libraries, random)) {
        units.push({ id: units.length + 1, round, benchmark, library, iterations });
      }
    }
  }
  return units;
}

/**
 * Milliseconds the `planned` units take, from units already timed with one iteration each
 * (`{ benchmark, durationMs }`). An upper bound: starting the browser is counted once per iteration.
 */
export function estimateDuration(planned, timed) {
  const perIteration = new Map();
  for (const { benchmark, durationMs } of timed) {
    perIteration.set(benchmark, [...(perIteration.get(benchmark) ?? []), durationMs]);
  }
  return planned.reduce((total, { benchmark, iterations }) => {
    const durations = perIteration.get(benchmark);
    if (durations === undefined) throw new Error(`${benchmark} was not timed`);
    const mean = durations.reduce((sum, value) => sum + value, 0) / durations.length;
    return total + mean * iterations;
  }, 0);
}
