// A results file with made-up numbers, for the tests of the summary, the gates and the guards.
import { CHROME_VERSION, LIBRARIES, MEASURED, UNITS, UPSTREAM } from './config.mjs';

/**
 * @param {{ value: (library: string, benchmark: string, round: number, index: number) => number, rounds?: number }} options
 */
export function syntheticResults({ value, rounds = 5 }) {
  const libraries = Object.keys(LIBRARIES);
  const samples = [];
  for (let round = 1; round <= rounds; round += 1) {
    for (const benchmark of Object.keys(UNITS)) {
      for (const library of libraries) {
        const values = [0, 1, 2].map((index) => value(library, benchmark, round, index));
        samples.push({ round, library, benchmark, values });
      }
    }
  }
  return {
    schema: 1,
    kind: 'measured',
    startedAt: '2001-02-03T04:05:06.000Z',
    finishedAt: '2001-02-03T05:05:06.000Z',
    git: { sha: '0123456789abcdef0123456789abcdef01234567' },
    upstream: UPSTREAM,
    settings: { ...MEASURED, rounds },
    environment: { hardware: 'Test1,1', chrome: CHROME_VERSION, headless: false, os: 'macOS 1.0' },
    preflight: Array.from({ length: rounds }, (_, index) => ({ round: index + 1 })),
    libraries: Object.fromEntries(libraries.map((library) => [library, { version: '1.2.3' }])),
    samples,
  };
}
