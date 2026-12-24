// The conformance record checker: it fails on a missing record, a malformed entry, an unanswered
// question and a `fail` without an issue, and it reports stale evidence. Each case is a small
// repository with one gallery section, run through the guard as a process.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { GALLERY_CHECK, READERS, REVIEW_CRITERIA } from '../conformance/criteria.mjs';
import { normaliseSource } from '../conformance/normalise-source.mjs';
import { sourceHash } from '../conformance/source-files.mjs';
import { CHECKS } from '../screen-reader/scenarios.mjs';

const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'conformance-records.mjs');
const RUN = 'https://github.com/statebloom/statebloom/actions/runs/1';
const scratch = mkdtempSync(join(tmpdir(), 'conformance-records-'));
let count = 0;

afterAll(() => rmSync(scratch, { force: true, recursive: true }));

type Entry = Record<string, unknown>;

const write = (root: string, file: string, text: string): void => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};

/** A repository with the section `badge`, whose component imports a helper by name from a barrel. */
function repository(): string {
  count += 1;
  const root = join(scratch, String(count));
  const manifest = JSON.stringify({ exports: { './*': { default: './dist/*.js' } } });
  write(root, 'packages/ui/package.json', manifest);
  write(root, 'packages/view/package.json', manifest);
  write(root, 'packages/view/src/view.ts', "export { signal } from './signals.js';\n");
  write(root, 'packages/view/src/signals.ts', 'export const signal = 1;\n');
  write(
    root,
    'packages/ui/src/badge.ts',
    "import { tone } from './parts.js';\nexport const badge = () => tone;\nexport const badgeClass = badge;\nexport interface BadgeOptions {}\n"
  );
  write(
    root,
    'packages/ui/src/parts.ts',
    "export { tone } from './tone.js';\nexport { other } from './other.js';\n"
  );
  write(root, 'packages/ui/src/tone.ts', "export const tone = 'info';\n");
  write(root, 'packages/ui/src/other.ts', 'export const other = 1;\n');
  write(
    root,
    'examples/gallery/src/sections/badge.ts',
    "import { badge } from '@statebloom/ui/badge';\nexport const section = { id: 'badge', render: badge };\n"
  );
  return root;
}

function validEntries(root: string): Entry[] {
  const base = {
    browser: { name: 'Chromium', version: '1' },
    date: '2026-01-31',
    notes: 'Observed.',
    os: 'Linux',
    result: 'pass',
    sourceHash: sourceHash(root, 'badge'),
    tool: { name: 'probe', version: '1' },
  };
  return [
    { ...base, check: GALLERY_CHECK, method: 'automated', run: RUN },
    ...Object.keys(REVIEW_CRITERIA).map((check) => ({ ...base, check, method: 'agent-review' })),
    ...Object.keys(CHECKS).flatMap((check) =>
      READERS.map(({ browser, tool }) => ({
        ...base,
        browser: { name: browser, version: '1' },
        check,
        method: 'automated',
        run: RUN,
        tool: { name: tool, version: '1' },
      }))
    ),
  ];
}

const record = (root: string, entries: unknown, section = 'badge'): void =>
  write(root, `packages/ui/conformance/${section}.json`, JSON.stringify({ entries, section }));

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

  it('lists evidence about older code as stale, and fails it only when asked to', () => {
    const root = repository();
    record(root, validEntries(root));
    write(root, 'packages/ui/src/tone.ts', "export const tone = 'warning';\n");
    expect(guard(root)).toMatchObject({ out: expect.stringContaining('stale: '), status: 0 });
    expect(guard(root, '--stale', 'fail')).toMatchObject({ status: 1 });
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
