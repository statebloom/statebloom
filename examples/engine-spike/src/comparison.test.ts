import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { report } from './harness/report';
import { PGLITE, SQLITE, TANSTACK } from './engines';
import { newTally, runSequence } from './harness/sequence';

// `SPIKE_SEEDS=1-100 SPIKE_STEPS=60` runs more.
const [first = 1, last = 6] = (process.env['SPIKE_SEEDS'] ?? '1-6').split('-').map(Number);
const steps = Number(process.env['SPIKE_STEPS'] ?? 40);
const seeds = Array.from({ length: last - first + 1 }, (_, at) => first + at);

beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {}); // the refused requests of a sequence
});

describe('SQLite and TanStack DB give the rows PGlite gives', () => {
  const tally = newTally();
  it.each(seeds)('after each step of sequence %i', (seed) =>
    runSequence([PGLITE, SQLITE, TANSTACK], { seed, steps, tally })
  );
  afterAll(() => report(`compared ${JSON.stringify({ seeds: seeds.length, ...tally })}`));

  it('and the sequences had conflicts, refusals, revocations and optimistic rows', () => {
    for (const [name, count] of Object.entries(tally)) expect(count, name).toBeGreaterThan(0);
  });
});
