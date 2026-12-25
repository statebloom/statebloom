// The conformance record checker: it fails on a missing record, a malformed entry, an unanswered
// question and a `fail` without an issue, and it reports stale evidence. Each case is a small
// repository with one gallery section, run through the guard as a process.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { GALLERY_CHECK } from '../conformance/criteria.mjs';
import { readEvidence, releaseFindings } from '../conformance/evidence.mjs';
import { normaliseSource } from '../conformance/normalise-source.mjs';
import { sourceHash } from '../conformance/source-files.mjs';
import {
  type Entry,
  record,
  removeRepositories,
  repository,
  validEntries,
  write,
} from './conformance-fixture.ts';

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'conformance-records.mjs');

const APPROVAL = { link: 'https://example.com/decision', reason: 'No runner has this reader.' };

afterAll(removeRepositories);

function guard(root: string, ...args: string[]) {
  const { status, stderr, stdout } = spawnSync(process.execPath, [GUARD, '--root', root, ...args], {
    encoding: 'utf8',
  });
  return { out: stdout + stderr, status };
}

/** The guard's verdict on a valid record whose 1.1.1 entry has `change` applied. */
function withEntry(change: Entry) {
  const root = repository();
  record(
    root,
    validEntries(root).map((entry) => (entry.check === '1.1.1' ? { ...entry, ...change } : entry))
  );
  return guard(root);
}

describe('conformance-records', () => {
  it('passes a complete record', () => {
    const root = repository();
    record(root, validEntries(root));
    expect(guard(root)).toMatchObject({ status: 0 });
  });

  it('fails a gallery section without a record, and a record without a section', () => {
    const root = repository();
    expect(guard(root)).toMatchObject({
      out: expect.stringContaining('"badge" has no conformance record'),
      status: 1,
    });
    record(root, validEntries(root));
    record(root, [], 'removed');
    expect(guard(root)).toMatchObject({
      out: expect.stringContaining('removed.json belongs to no gallery section'),
      status: 1,
    });
  });

  it('fails a fail without an issue number, and passes one that has it', () => {
    expect(withEntry({ result: 'fail' })).toMatchObject({
      out: expect.stringContaining('is a fail without an issue number'),
      status: 1,
    });
    expect(withEntry({ issue: 12, result: 'fail' })).toMatchObject({ status: 0 });
    expect(withEntry({ issue: 12 })).toMatchObject({ status: 1 });
  });

  it.each([
    ['an unknown result', { result: 'ok' }, 'needs a result'],
    ['an unknown method', { method: 'manual' }, 'needs a method'],
    ['an impossible date', { date: '2026-02-30' }, 'needs a date'],
    ['empty notes', { notes: ' ' }, 'needs notes'],
    ['a tool without a version', { tool: { name: 'probe' } }, 'needs a tool'],
    ['a malformed hash', { sourceHash: 'abc' }, 'needs a sourceHash'],
    ['a misspelled field', { note: 'x' }, 'unknown field "note"'],
    ['an automated entry without its run', { method: 'automated' }, 'needs the URL of its CI run'],
    [
      'a criterion judged by a script',
      { method: 'automated', run: 'https://github.com/statebloom/statebloom/actions/runs/1' },
      'its method is agent-review or human',
    ],
    [
      'a screen reader check judged by an agent',
      { check: 'sr-reading', method: 'agent-review' },
      'its method is automated or human',
    ],
    ['an approval of a passing entry', { approval: APPROVAL }, 'has an approval but its result'],
    ['an approved failure without its issue', { approval: APPROVAL, result: 'fail' }, 'issue'],
    [
      'an approval without a reason',
      { approval: { link: APPROVAL.link }, result: 'not-tested' },
      'needs an approval',
    ],
    [
      'an approval without a link',
      { approval: { ...APPROVAL, link: 'the owner said so' }, result: 'not-tested' },
      'needs an approval',
    ],
  ])('fails %s', (_name, change, message) => {
    expect(withEntry(change)).toMatchObject({ out: expect.stringContaining(message), status: 1 });
  });

  it('fails a record that leaves a criterion or a screen reader out', () => {
    const root = repository();
    const entries = validEntries(root);
    record(
      root,
      entries.filter(({ check }) => check !== '2.1.1')
    );
    expect(guard(root)).toMatchObject({
      out: expect.stringContaining('has no entry for 2.1.1'),
      status: 1,
    });
    record(
      root,
      entries.filter(({ tool }) => (tool as { name: string }).name !== 'VoiceOver')
    );
    expect(guard(root)).toMatchObject({
      out: expect.stringContaining('entry for VoiceOver with Safari'),
      status: 1,
    });
  });

  it('fails a recorded failure only for a release', () => {
    const root = repository();
    record(
      root,
      validEntries(root).map((entry) =>
        entry.check === '1.4.1' ? { ...entry, issue: 7, result: 'fail' } : entry
      )
    );
    expect(guard(root)).toMatchObject({ status: 0 });
    expect(guard(root, '--release', 'true')).toMatchObject({
      out: expect.stringContaining('1.4.1 (#7)'),
      status: 1,
    });
  });

  it('lists evidence about older code as stale, and fails it only for a release', () => {
    const root = repository();
    record(root, validEntries(root));
    expect(guard(root, '--release', 'true')).toMatchObject({ status: 0 });
    write(root, 'packages/ui/src/tone.ts', "export const tone = 'warning';\n");
    expect(guard(root)).toMatchObject({ out: expect.stringContaining('stale: '), status: 0 });
    expect(guard(root, '--release', 'true')).toMatchObject({
      out: expect.stringContaining('conformance of badge: 12 screen reader entries'),
      status: 1,
    });
  });
});

it('lists what was not tested, and fails it only for a release', () => {
  const root = repository();
  record(
    root,
    validEntries(root).map((entry) =>
      entry.check === '4.1.3' ? { ...entry, result: 'not-tested' } : entry
    )
  );
  const out = expect.stringContaining('not tested: packages/ui/conformance/badge.json: 4.1.3');
  expect(guard(root)).toMatchObject({ out, status: 0 });
  expect(guard(root, '--release', 'true')).toMatchObject({ out, status: 1 });
});

describe('the conformance gate of a release', () => {
  const findings = (change: (root: string, entries: Entry[]) => Entry[] | null) => {
    const root = repository();
    const entries = change(root, validEntries(root));
    if (entries !== null) record(root, entries);
    return releaseFindings(readEvidence(root));
  };
  const old = (entry: Entry): Entry => ({ ...entry, sourceHash: `sha256-${'0'.repeat(64)}` });

  it('passes a complete and current record', () => {
    expect(findings((_root, entries) => entries)).toEqual([]);
  });

  it('refuses a section without a record or without a screen reader entry', () => {
    expect(findings(() => null)).toEqual([expect.stringContaining('has no conformance record')]);
    expect(
      findings((_root, entries) => entries.filter(({ check }) => check !== 'sr-overlay'))
    ).toEqual([expect.stringContaining('has no sr-overlay entry')]);
  });

  it('refuses a stale screen reader or review entry', () => {
    const stale = (wanted: string) =>
      findings((_root, entries) =>
        entries.map((entry) => (entry.check === wanted ? old(entry) : entry))
      );
    expect(stale('sr-reading')).toEqual([
      'conformance of badge: 3 screen reader entries are about older code',
    ]);
    expect(stale('1.4.1')).toEqual(['conformance of badge: reviews of older code: 1']);
  });

  const untested = (wanted: string, change: Entry = {}) =>
    findings((_root, entries) =>
      entries.map((entry) =>
        entry.check === wanted ? { ...entry, ...change, result: 'not-tested' } : entry
      )
    );

  it('refuses a screen reader or review entry that was not tested', () => {
    expect(untested('sr-reading')).toEqual([
      "conformance of badge: not tested, without the owner's approval: sr-reading by NVDA with Firefox, sr-reading by NVDA with Chrome, sr-reading by VoiceOver with Safari",
    ]);
    expect(untested('4.1.3')).toEqual([
      "conformance of badge: not tested, without the owner's approval: 4.1.3",
    ]);
  });

  it('accepts one the owner approved, and one a person has answered', () => {
    expect(untested('sr-reading', { approval: APPROVAL })).toEqual([]);
    const answered = (result: string) =>
      findings((_root, entries) =>
        entries.flatMap((entry) =>
          entry.check === '4.1.3'
            ? [
                { ...entry, result: 'not-tested' },
                { ...entry, method: 'human', result },
              ]
            : entry
        )
      );
    expect(answered('pass')).toEqual([]);
    expect(answered('not-tested')).toHaveLength(1);
  });

  it('does not take the answer of one screen reader for another', () => {
    const found = findings((_root, entries) =>
      entries.map((entry) =>
        entry.check === 'sr-reading' && (entry.tool as { name: string }).name === 'VoiceOver'
          ? { ...entry, result: 'not-tested' }
          : entry
      )
    );
    expect(found).toEqual([expect.stringMatching(/: sr-reading by VoiceOver with Safari$/)]);
  });

  const failed = (wanted: string, change: Entry = {}) =>
    findings((_root, entries) =>
      entries.map((entry) =>
        entry.check === wanted ? { ...entry, issue: 7, result: 'fail', ...change } : entry
      )
    );

  it('refuses a failed entry of any method, and names it', () => {
    expect(failed('1.4.1')).toEqual([
      "conformance of badge: failed, without the owner's approval: 1.4.1 (#7)",
    ]);
    expect(failed(GALLERY_CHECK, { sourceHash: `sha256-${'0'.repeat(64)}` })).toEqual([
      "conformance of badge: failed, without the owner's approval: check-gallery (#7)",
    ]);
  });

  it('accepts a failure the owner approved', () => {
    expect(failed('1.4.1', { approval: APPROVAL })).toEqual([]);
  });

  it('does not wait for check:gallery, which runs again on every pull request', () => {
    expect(
      findings((_root, entries) =>
        entries.map((entry) => (entry.check === GALLERY_CHECK ? old(entry) : entry))
      )
    ).toEqual([]);
  });
});

describe('sourceHash', () => {
  it('ignores layout, comments and modules the section does not use', () => {
    const root = repository();
    const before = sourceHash(root, 'badge');
    write(root, 'packages/ui/src/tone.ts', "// The tone.\nexport const tone =\n  'info';\n");
    write(root, 'packages/ui/src/other.ts', 'export const other = 2;\n');
    write(root, 'packages/view/src/signals.ts', 'export const signal = 2;\n');
    expect(sourceHash(root, 'badge')).toBe(before);
  });
});

describe('normaliseSource', () => {
  it('drops comments, layout and a trailing comma', () => {
    expect(normaliseSource('f(\n  a, // one\n  b,\n);\nreturn x;')).toBe('f(a,b);return x;');
  });

  it('keeps what a string, a template and a regular expression hold', () => {
    const source = "const a='x  // y';const b=`p  ${ q( `r  s` ) }  /* t */`;const c=/[/]  '/;";
    expect(normaliseSource(source)).toBe(
      "const a='x  // y';const b=`p  ${q(`r  s`)}  /* t */`;const c=/[/]  '/;"
    );
  });

  it('keeps apart signs and words that would join', () => {
    expect(normaliseSource('a + +b; c - -d; typeof e')).toBe('a+ +b;c- -d;typeof e');
  });
});
