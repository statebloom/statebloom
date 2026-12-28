// A results file with made-up numbers, for the tests of the summary, the gates and the guards.
import {
  INTERACTION_UNITS,
  MEASURED as INTERACTIONS_MEASURED,
  settingsOf,
} from '../interactions/config.mjs';
import { CHROME_VERSION, LIBRARIES, MEASURED, SUBJECT, UNITS, UPSTREAM } from './config.mjs';

/**
 * `suite` is `timing` for a run beside the other libraries, or `interactions`.
 * @param {{ suite?: 'timing' | 'interactions', value: (library: string, benchmark: string, round: number, index: number) => number, rounds?: number }} options
 */
export function syntheticResults({ suite = 'timing', value, rounds = 5 }) {
  const isTiming = suite === 'timing';
  const libraries = isTiming ? Object.keys(LIBRARIES) : [SUBJECT];
  const samples = [];
  for (let round = 1; round <= rounds; round += 1) {
    for (const benchmark of Object.keys(isTiming ? UNITS : INTERACTION_UNITS)) {
      for (const library of libraries) {
        const values = [0, 1, 2].map((index) => value(library, benchmark, round, index));
        samples.push({ round, library, benchmark, values });
      }
    }
  }
  return {
    schema: 1,
    suite,
    kind: 'measured',
    startedAt: '2001-02-03T04:05:06.000Z',
    finishedAt: '2001-02-03T05:05:06.000Z',
    git: { sha: '0123456789abcdef0123456789abcdef01234567' },
    ...(isTiming && { upstream: UPSTREAM }),
    settings: isTiming ? { ...MEASURED, rounds } : settingsOf({ ...INTERACTIONS_MEASURED, rounds }),
    environment: { hardware: 'Test1,1', chrome: CHROME_VERSION, headless: false, os: 'macOS 1.0' },
    preflight: Array.from({ length: rounds }, (_, index) => ({ round: index + 1 })),
    libraries: Object.fromEntries(libraries.map((library) => [library, { version: '1.2.3' }])),
    samples,
  };
}
