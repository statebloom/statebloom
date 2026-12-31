// The table of accessibility features (scripts/conformance/features.mjs): each status follows the
// records and the checks. A failing, stale, missing or `not-tested` record changes its row, and a row
// whose check is gone fails.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { readEvidence } from '../conformance/evidence.mjs';
import { featureRows, featureSection, readFeatureSources } from '../conformance/features.mjs';
import {
  type Entry,
  record,
  removeRepositories,
  repository,
  validEntries,
} from './conformance-fixture.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// Without the bugs that are open today, which come and go with the exceptions.
const sources = { ...readFeatureSources(REPO_ROOT), checkExceptions: [] };

afterAll(removeRepositories);

/** The evidence of a repository whose one record is `change` applied to a complete, passing one. */
function evidenceOf(change: (entries: Entry[]) => Entry[] = (entries) => entries) {
  const root = repository();
  record(root, change(validEntries(root)));
  return readEvidence(root);
}

const statuses = (evidence: ReturnType<typeof readEvidence>, from = sources) =>
  Object.fromEntries(featureRows(evidence, from).map(({ feature, status }) => [feature, status]));

const isVoiceOver = (entry: Entry) =>
  entry.check === 'sr-operation' && (entry.tool as { name: string }).name === 'VoiceOver';
const isVoiceOverTool = (entry: Entry) => (entry.tool as { name: string }).name === 'VoiceOver';
const changed = (matches: (entry: Entry) => boolean, fields: Entry) => (entries: Entry[]) =>
  entries.map((entry) => (matches(entry) ? { ...entry, ...fields } : entry));
const bug = (issue: number) =>
  `[#${issue}](https://github.com/statebloom/statebloom/issues/${issue})`;

const passing = statuses(evidenceOf());

describe('the table of accessibility features', () => {
  it('computes each status of a complete, passing record', () => {
    expect(passing).toEqual({
      'Captions and audio descriptions': 'not applicable',
      'Dark interface': 'tested',
      JAWS: 'not tested',
      Keyboard: 'tested',
      'Larger text': 'tested',
      'Meaning without color alone': 'tested',
      Narrator: 'not tested',
      'Narrow screens': 'tested',
      'NVDA with Firefox and Chrome': 'tested',
      'Reduced motion': 'tested',
      'Screen magnifiers': 'not tested',
      'Sufficient contrast': 'tested',
      'Switch Access': 'not tested',
      'Switch Control': 'not tested',
      TalkBack: 'not tested',
      'Target size': 'tested',
      'Voice Access': 'not tested',
      'Voice Control': 'not tested',
      'VoiceOver on iOS': 'not tested',
      'VoiceOver with Safari': 'tested',
      'Windows high contrast': 'tested',
    });
  });

  it('shows the bug of a failing record on its row only, and a new bug beside it', () => {
    const one = evidenceOf(changed(isVoiceOver, { issue: 12, result: 'fail' }));
    expect(statuses(one)).toEqual({
      ...passing,
      'VoiceOver with Safari': `tested with open bugs ${bug(12)}`,
    });
    const two = evidenceOf((entries) =>
      changed((entry) => entry.check === 'sr-reading' && isVoiceOverTool(entry), {
        issue: 34,
        result: 'fail',
      })(changed(isVoiceOver, { issue: 12, result: 'fail' })(entries))
    );
    expect(statuses(two)['VoiceOver with Safari']).toBe(
      `tested with open bugs ${bug(12)} ${bug(34)}`
    );
  });

  it.each([
    ['not tested', changed(isVoiceOver, { result: 'not-tested' })],
    ['missing', (entries: Entry[]) => entries.filter((entry) => !isVoiceOver(entry))],
  ])('changes the row of a %s record', (_name, change) => {
    expect(statuses(evidenceOf(change))).toEqual({
      ...passing,
      'VoiceOver with Safari': 'partly tested: some results are missing',
    });
  });

  it('keeps the whole table when every result is older than the code', () => {
    const old = evidenceOf(changed(() => true, { sourceHash: `sha256-${'0'.repeat(64)}` }));
    expect(featureRows(old, sources)).toEqual(featureRows(evidenceOf(), sources));
  });

  it('shows "not tested" when no section has a result', () => {
    const none = evidenceOf((entries) => entries.filter(({ check }) => check !== '1.4.1'));
    expect(statuses(none)['Meaning without color alone']).toBe('not tested');
  });

  it('shows the open bug of an excepted gallery check', () => {
    const excepted = {
      ...sources,
      checkExceptions: [{ check: 'target-size', issue: 56, section: 'badge' }],
    };
    expect(statuses(evidenceOf(), excepted as never)['Target size']).toBe(
      `tested with open bugs ${bug(56)}`
    );
  });

  it.each([
    [
      'a gallery check that is no longer listed',
      {
        gallery: {
          ...sources.gallery,
          checks: sources.gallery.checks.filter((name) => name !== 'target-size'),
        },
      },
      'no longer runs "target-size"',
    ],
    ['a test that is gone', { test: () => null }, 'has no test of'],
    ['shipped media', { media: ['packages/ui/src/player.ts'] }, 'ships audio or video'],
  ])('fails on %s', (_name, change, message) => {
    expect(() => featureRows(evidenceOf(), { ...sources, ...change })).toThrow(message);
  });

  it('shows who tried a technology on its row, and on no other', () => {
    const rows = featureRows(
      evidenceOf((entries) => [
        ...entries,
        {
          ...entries.find(isVoiceOver)!,
          device: 'iPhone 17',
          method: 'human',
          platform: 'iOS',
          run: undefined,
        },
      ]),
      sources
    );
    const row = (name: string) => rows.find(({ feature }) => feature === name);
    expect(row('VoiceOver on iOS')).toMatchObject({
      by: 'A person, 1 of 1 components',
      status: 'partly tested: some results are missing',
    });
    expect(row('VoiceOver with Safari')).toMatchObject({ by: 'Script driving VoiceOver' });
    expect(row('TalkBack')).toMatchObject({ by: '-', status: 'not tested' });
  });

  it('says whether a person has listened from the human entries', () => {
    const section = (evidence: ReturnType<typeof readEvidence>) =>
      featureSection(evidence, sources, { columns: 'short', results: '#components' });
    expect(section(evidenceOf())).toContain(
      'No person who uses a screen reader has reviewed them yet.'
    );
    const heard = evidenceOf((entries) => [
      ...entries,
      { ...entries.find(isVoiceOver)!, method: 'human' },
    ]);
    expect(section(heard)).toContain('A person has listened to 1 of 1 components');
    expect(section(heard)).not.toContain('No person who uses');
  });
});
