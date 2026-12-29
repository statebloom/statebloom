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
import { mergeEntries } from '../conformance/records.mjs';
import { createSourceIndex, sourceHash } from '../conformance/source-files.mjs';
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
    [
      'a tool of a technology without its platform',
      { tool: { name: 'TalkBack', version: '16' } },
      'needs a platform',
    ],
    [
      'a platform the technology is not on',
      { platform: 'iOS', device: 'iPhone 17', tool: { name: 'TalkBack', version: '16' } },
      'is not on',
    ],
    ['a touch platform without its device', { platform: 'Android' }, 'needs a device on Android'],
    ['a device on a desktop', { device: 'iPad', platform: 'macOS' }, 'is not on iOS or Android'],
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
      "conformance of badge: not tested, without the owner's approval: sr-reading by NVDA on Windows with Firefox, sr-reading by NVDA on Windows with Chrome, sr-reading by VoiceOver on macOS with Safari",
    ]);
    expect(untested('4.1.3')).toEqual([
      "conformance of badge: not tested, without the owner's approval: 4.1.3",
    ]);
  });

  it('accepts one the owner approved, and one a person has answered', () => {
    expect(untested('sr-reading', { approval: APPROVAL })).toEqual([]);
    const answered = (result: string) =>
      findings((_root, entries) =>
        entries.flatMap((entry): Entry[] =>
          entry.check === '4.1.3'
            ? [
                { ...entry, result: 'not-tested' },
                { ...entry, method: 'human', result },
              ]
            : [entry]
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
    expect(found).toEqual([
      expect.stringMatching(/: sr-reading by VoiceOver on macOS with Safari$/),
    ]);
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

describe('a technology that is not required', () => {
  const phone = (entries: Entry[], fields: Entry = {}): Entry => ({
    ...entries.find(
      (entry) =>
        entry.check === 'sr-reading' && (entry.tool as { name: string }).name === 'VoiceOver'
    )!,
    device: 'iPhone 17',
    method: 'human',
    platform: 'iOS',
    run: undefined,
    ...fields,
  });

  it('is recorded next to the same reader on a Mac, and both stay', () => {
    const root = repository();
    const entries = validEntries(root);
    record(root, entries);
    mergeEntries(root, 'badge', [
      phone(entries),
      phone(entries, { device: undefined, platform: 'macOS' }),
    ]);
    const [found] = readEvidence(root);
    expect(found?.problems).toEqual([]);
    expect(
      found?.entries
        .filter(
          (entry) =>
            entry.check === 'sr-reading' && (entry.tool as { name: string }).name === 'VoiceOver'
        )
        .map(({ method, platform }) => `${method} ${platform}`)
    ).toEqual(['automated macOS', 'human iOS', 'human macOS']);
  });

  it.each([
    ['not tested', { result: 'not-tested' }],
    ['older than the code', { sourceHash: `sha256-${'0'.repeat(64)}` }],
  ])('holds no release back when it is %s', (_name, fields) => {
    const root = repository();
    const entries = validEntries(root);
    record(root, [...entries, phone(entries, fields)]);
    expect(releaseFindings(readEvidence(root))).toEqual([]);
  });

  it('holds a release back when it fails', () => {
    const root = repository();
    const entries = validEntries(root);
    record(root, [...entries, phone(entries, { issue: 7, result: 'fail' })]);
    expect(releaseFindings(readEvidence(root))).toEqual([
      expect.stringContaining('sr-reading by VoiceOver on iOS, iPhone 17 with Safari (#7)'),
    ]);
  });
});

describe('conformance-sessions', () => {
  const SESSIONS = join(dirname(GUARD), 'conformance-sessions.mjs');
  const session = {
    commit: 'a'.repeat(40),
    date: '2026-01-31',
    findings: [{ issue: 3, text: 'Read twice.' }],
    tasks: ['Send the form.'],
    technology: [{ device: 'Pixel 9', name: 'TalkBack', platform: 'Android', version: '16' }],
    way: 'Screen reader and touch.',
  };
  const check = (change: Entry) => {
    const root = repository();
    write(
      root,
      'packages/ui/conformance/sessions/2026-01-31-form.json',
      JSON.stringify({ ...session, ...change })
    );
    const { status, stderr, stdout } = spawnSync(process.execPath, [SESSIONS, '--root', root], {
      encoding: 'utf8',
    });
    return { out: stdout + stderr, status };
  };

  it('passes a session in the format', () => {
    expect(check({})).toMatchObject({ status: 0 });
  });

  it.each([
    ['an unknown field', { name: 'A person' }, 'unknown field "name"'],
    [
      'an unknown field of a finding',
      { findings: [{ issue: 3, quote: 'x', text: 'Read twice.' }] },
      'unknown field "quote"',
    ],
    [
      'a finding with neither an issue nor a reason',
      { findings: [{ text: 'Read twice.' }] },
      'needs an issue, or a reason',
    ],
  ])('fails %s', (_name, change, message) => {
    expect(check(change)).toMatchObject({ out: expect.stringContaining(message), status: 1 });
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

  // The runtime of #480: `defineView` stands on the signals and on `aria-defaults.ts`. A picker
  // imports `aria-defaults.ts` itself, a panel reaches it through `defineView`, and a badge not at all.
  const withRuntime = () => {
    const root = repository();
    const view = 'packages/view/src';
    write(
      root,
      `${view}/index.ts`,
      "export { signal } from './signals.js';\nexport { defineView } from './define-view.js';\n"
    );
    write(
      root,
      `${view}/define-view.ts`,
      "import { AriaDefaults } from './aria-defaults.js';\nimport { signal } from './signals.js';\nexport const defineView = () => [AriaDefaults, signal];\n"
    );
    write(
      root,
      `${view}/signals.ts`,
      "import { HELP } from './help.js';\nexport const signal = HELP;\n"
    );
    write(root, `${view}/help.ts`, "export const HELP = 'Set aria-label or a role.';\n");
    write(root, `${view}/aria-defaults.ts`, ariaDefaults('internals.role = value;'));
    write(
      root,
      `${view}/picker.ts`,
      "import { AriaDefaults } from './aria-defaults.js';\nimport { signal } from './signals.js';\nexport const picker = [AriaDefaults, signal];\n"
    );
    const section = (id: string, code: string) =>
      write(root, `examples/gallery/src/sections/${id}.ts`, code);
    section(
      'badge',
      "import { badge } from '@statebloom/ui/badge';\nimport { signal } from '@statebloom/view';\nexport const section = [badge, signal];\n"
    );
    section(
      'picker',
      "import { picker } from '@statebloom/view/picker';\nexport const section = picker;\n"
    );
    section(
      'panel',
      "import { defineView } from '@statebloom/view';\nexport const section = defineView();\n"
    );
    return root;
  };
  const ariaDefaults = (body: string) =>
    `export class AriaDefaults {\n  set(internals, value) {\n    ${body}\n  }\n}\n`;

  /** The sections whose evidence is stale once `file` of the runtime holds `text`. */
  const staleAfter = (file: string, text: string) => {
    const root = withRuntime();
    const ids = ['badge', 'panel', 'picker'];
    const before = ids.map((id) => sourceHash(root, id));
    write(root, `packages/view/src/${file}`, text);
    return ids.filter((id, index) => sourceHash(root, id) !== before[index]);
  };

  it('covers the runtime that sets roles and states, for the sections that use it', () => {
    const changed = ariaDefaults('if (internals.role !== value) internals.role = value;');
    expect(staleAfter('aria-defaults.ts', changed)).toEqual(['panel', 'picker']);
  });

  it('leaves out the runtime that sets none, and one that only names them in a message', () => {
    expect(staleAfter('signals.ts', 'export const signal = 2;\n')).toEqual([]);
    expect(staleAfter('help.ts', "export const HELP = 'Set aria-labelledby.';\n")).toEqual([]);
  });

  it('counts aria-defaults.ts for the select of this repository and not for its badge', () => {
    const index = createSourceIndex(join(dirname(GUARD), '../..'));
    const file = 'packages/view/src/aria-defaults.ts';
    expect(index.filesOf('select')).toContain(file);
    expect(index.filesOf('badge')).not.toContain(file);
    expect(index.filesOf('select')).not.toContain('packages/view/src/signals.ts');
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
