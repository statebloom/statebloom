// `pnpm run conformance:record`: a person's result becomes a valid entry, and the conformance pages
// show it with no other change.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { conformanceIndex, conformancePage } from '../../site/scripts/lib/conformance-pages.mjs';
import { readEvidence } from '../conformance/evidence.mjs';
import { record, removeRepositories, repository, validEntries } from './conformance-fixture.ts';

const COMMAND = join(dirname(fileURLToPath(import.meta.url)), '../conformance/record-human.mjs');
const BADGE = { id: 'badge', title: 'Badge' };

afterAll(removeRepositories);

const RESULT = {
  browser: 'Safari 26.2',
  check: 'sr-reading,sr-operation',
  notes: 'I heard | each <b>item</b> once.',
  os: 'macOS 26.2',
  platform: 'macOS',
  result: 'pass',
  section: 'badge',
  tool: 'VoiceOver 26.2',
};

function recordHuman(root: string, change: Record<string, string> = {}) {
  const { status, stderr } = spawnSync(
    process.execPath,
    [
      COMMAND,
      ...Object.entries({ ...RESULT, root, ...change }).map(
        ([name, value]) => `--${name}=${value}`
      ),
    ],
    { encoding: 'utf8' }
  );
  return { status, stderr };
}

function fixture(): string {
  const root = repository();
  record(root, validEntries(root));
  return root;
}

describe('conformance:record', () => {
  it('writes valid, current entries that the pages then show', () => {
    const root = fixture();
    const before = readEvidence(root);
    expect(conformancePage(BADGE, before[0])).toContain(
      'No person has done the screen reader pass'
    );
    expect(recordHuman(root)).toEqual({ status: 0, stderr: '' });

    const evidence = readEvidence(root);
    expect(evidence[0]?.problems).toEqual([]);
    const added = evidence[0]?.entries.filter(({ method }) => method === 'human');
    expect(added).toHaveLength(2);
    expect(added?.[0]).toMatchObject({
      browser: { name: 'Safari', version: '26.2' },
      stale: false,
      tool: { name: 'VoiceOver', version: '26.2' },
    });
    const page = conformancePage(BADGE, evidence[0]);
    expect(page).toContain('A person has listened to it with a screen reader.');
    expect(page).toContain(String.raw`I heard \| each &lt;b>item&lt;/b> once.`);
    const index = conformanceIndex([BADGE], evidence);
    expect(index).toContain('| 2 pass | none |');
    expect(index).not.toContain('No person has done');
  });

  it('keeps a result on a phone apart from the one on a Mac, and names it', () => {
    const root = fixture();
    expect(recordHuman(root).status).toBe(0);
    expect(recordHuman(root, { device: 'iPhone 17', platform: 'iOS' }).status).toBe(0);

    const added = readEvidence(root)[0]?.entries.filter(({ method }) => method === 'human');
    expect(added).toHaveLength(4);
    expect(conformancePage(BADGE, readEvidence(root)[0])).toContain('VoiceOver on iOS with Safari');
  });

  it('shows a failure as a known gap with its issue', () => {
    const root = fixture();
    expect(recordHuman(root, { issue: '12', result: 'fail' }).status).toBe(0);
    const page = conformancePage(BADGE, readEvidence(root)[0]);
    const link = '[#12](https://github.com/statebloom/statebloom/issues/12)';
    expect(page).toContain(`- Reading, VoiceOver with Safari, ${link}: I heard`);
    expect(conformanceIndex([BADGE], readEvidence(root))).toContain(link);
  });

  it.each([
    ['a failure without its issue', { result: 'fail' }, 'fail without an issue'],
    ['an unknown section', { section: 'bagde' }, 'is not a gallery section'],
    ['an unknown check', { check: 'reading' }, 'unknown check'],
    ['a tool without a version', { tool: 'VoiceOver' }, 'needs a tool'],
    ['a touch result without its device', { platform: 'iOS' }, 'needs a device'],
  ])('refuses %s and writes nothing', (_name, change, message) => {
    const root = fixture();
    const before = readEvidence(root);
    const { status, stderr } = recordHuman(root, change);
    expect(status).toBe(2);
    expect(stderr).toContain(message);
    expect(readEvidence(root)).toEqual(before);
  });
});
