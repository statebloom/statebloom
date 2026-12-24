// `conformance:evidence --gallery-run` records a pass only when every gallery job of the CI run, each
// part of a split engine included, is there and succeeded.
import { describe, expect, it } from 'vitest';
import { galleryDate, galleryJobProblems } from '../conformance/gallery-jobs.mjs';

const job = (name: string, conclusion = 'success') => ({ conclusion, name });
const RUN = [
  job('Gallery in chromium'),
  job('Gallery in firefox (1 of 2)'),
  job('Gallery in firefox (2 of 2)'),
  job('Gallery in webkit'),
  job('Gallery in macOS WebKit, keyboard navigation on', 'cancelled'),
];
const without = (name: string) => RUN.filter((entry) => entry.name !== name);

describe('galleryDate', () => {
  it('is the day the last part finished, whatever the other jobs did', () => {
    const at = (name: string, completedAt: string) => ({ completedAt, name });
    expect(
      galleryDate([
        at('Gallery in chromium (1 of 2)', '2026-01-02T23:50:00Z'),
        at('Gallery in chromium (2 of 2)', '2026-01-03T00:05:00Z'),
        at('Gallery in macOS WebKit, keyboard navigation on', '2026-01-04T00:00:00Z'),
      ])
    ).toBe('2026-01-03');
  });
});
describe('galleryJobProblems', () => {
  it('accepts a run whose every engine and part passed', () => {
    expect(galleryJobProblems(RUN)).toEqual([]);
    expect(
      galleryJobProblems([...RUN.slice(0, 1), job('Gallery in firefox'), ...RUN.slice(3)])
    ).toEqual([]);
  });

  it.each(['Gallery in firefox (1 of 2)', 'Gallery in firefox (2 of 2)'])(
    'names the missing part %s',
    (name) => {
      expect(galleryJobProblems(without(name))).toEqual([`no job "${name}"`]);
    }
  );

  it('names a missing engine, as when CI skipped the gallery', () => {
    expect(galleryJobProblems(without('Gallery in webkit'))).toEqual([
      'no job "Gallery in webkit"',
    ]);
  });

  it('names a part that did not succeed', () => {
    const jobs = [
      ...without('Gallery in firefox (2 of 2)'),
      job('Gallery in firefox (2 of 2)', ''),
    ];
    expect(galleryJobProblems(jobs)).toEqual([
      '"Gallery in firefox (2 of 2)" ended without a result',
    ]);
  });
});
