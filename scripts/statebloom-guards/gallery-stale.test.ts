// scripts/lib/gallery-stale.mjs: the gallery's exception lists are judged for staleness after a
// sharded CI run (one check:gallery process per engine) exactly as after a single full run.
import { describe, expect, it } from 'vitest';
import { coverageGaps, mergeReports, staleFailures } from '../lib/gallery-stale.mjs';

const UNIVERSE = { engines: ['chromium', 'firefox', 'webkit'], themes: ['light', 'dark'] };

interface Entry {
  [key: string]: unknown;
  matched: number;
}

function report(engine: string, matched: { axe: number[]; check: number[] }, extra = {}) {
  return {
    universe: UNIVERSE,
    engines: [engine],
    themes: UNIVERSE.themes,
    everySection: true,
    conditions: [] as string[],
    exceptions: [
      { rule: 'color-contrast', section: 'badge', reason: 'a', matched: matched.axe[0] },
      { rule: 'label', section: 'input', reason: 'b', matched: matched.axe[1] },
    ] as Entry[],
    checkExceptions: [
      { check: 'keyboard', section: 'menu', issue: 7, reason: 'c', matched: matched.check[0] },
      {
        check: 'keyboard',
        section: 'tooltip',
        issue: 8,
        when: 'macos-default-tab',
        reason: 'd',
        matched: matched.check[1],
      },
    ] as Entry[],
    ...extra,
  };
}

const none = { axe: [0, 0], check: [0, 0] };

describe('staleFailures', () => {
  it('does not fail an entry that matched in only one engine of a full set of reports', () => {
    const merged = mergeReports([
      report('chromium', none),
      report('firefox', { axe: [0, 2], check: [0, 0] }),
      report('webkit', { axe: [1, 0], check: [3, 0] }),
    ]);
    expect(coverageGaps(merged)).toEqual([]);
    expect(staleFailures(merged)).toEqual([]);
  });

  it('fails an axe entry and a check entry that no engine matched', () => {
    const merged = mergeReports([
      report('chromium', { axe: [1, 0], check: [0, 0] }),
      report('firefox', { axe: [1, 0], check: [0, 0] }),
      report('webkit', { axe: [1, 0], check: [0, 0] }),
    ]);
    const failures = staleFailures(merged);
    expect(failures).toHaveLength(2);
    expect(failures[0]).toContain('"rule":"label"');
    expect(failures[0]).toContain('gallery-axe-exceptions.json');
    expect(failures[1]).toContain('issue #7');
    expect(failures[1]).toContain('gallery-check-exceptions.json');
  });

  it('judges nothing from one engine, since the entry may match in another', () => {
    const single = report('chromium', none);
    expect(coverageGaps(single)).toEqual(['engine firefox', 'engine webkit']);
    expect(staleFailures(single)).toEqual([]);
  });

  it('reports a theme that one engine skipped, though another engine ran it', () => {
    const merged = mergeReports([
      report('chromium', none),
      report('firefox', none, { themes: ['light'] }),
      report('webkit', none),
    ]);
    expect(coverageGaps(merged)).toEqual(['theme dark in firefox']);
    const sharded = mergeReports([merged, report('firefox', none, { themes: ['dark'] })]);
    expect(coverageGaps(sharded)).toEqual([]);
  });

  it('judges a `when` entry only in a run under that condition', () => {
    const full = [report('chromium', none), report('firefox', none), report('webkit', none)];
    expect(staleFailures(mergeReports(full)).join('\n')).not.toContain('issue #8');
    const mac = report(
      'webkit',
      { axe: [0, 0], check: [0, 0] },
      { conditions: ['macos-default-tab'] }
    );
    expect(staleFailures(mac).join('\n')).toContain('issue #8');
    const matched = report(
      'webkit',
      { axe: [0, 0], check: [0, 1] },
      { conditions: ['macos-default-tab'] }
    );
    expect(staleFailures(matched)).toEqual([]);
  });

  it('does not judge check entries on a run without the light theme or without every section', () => {
    const merged = mergeReports([
      report('chromium', none),
      report('firefox', none),
      report('webkit', none),
    ]);
    expect(staleFailures({ ...merged, themes: ['dark'] })).toEqual([]);
    expect(staleFailures({ ...merged, everySection: false })).toEqual([]);
  });
});

describe('mergeReports', () => {
  it('sums the counts and takes the union of what ran', () => {
    const merged = mergeReports([
      report('chromium', { axe: [1, 0], check: [0, 0] }),
      report('firefox', { axe: [2, 0], check: [0, 0] }, { themes: ['light'] }),
    ]);
    expect(merged.engines).toEqual(['chromium', 'firefox']);
    expect(merged.themes).toEqual(['light', 'dark']);
    expect(merged.exceptions[0].matched).toBe(3);
  });

  it('rejects reports made from different exception lists', () => {
    const other = report('firefox', none);
    other.exceptions.pop();
    expect(() => mergeReports([report('chromium', none), other])).toThrow(/disagree/);
  });

  it('reports a run missing a theme or sections as incomplete', () => {
    const merged = mergeReports([
      report('chromium', none, { themes: ['light'], everySection: false }),
    ]);
    expect(coverageGaps(merged)).toEqual([
      'engine firefox',
      'engine webkit',
      'theme dark',
      'some sections',
    ]);
  });
});
