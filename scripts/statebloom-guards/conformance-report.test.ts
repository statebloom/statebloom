// The accessibility conformance report: what level the records give, when they give none, and the check that
// holds the committed files to them. The command and the checks run as processes in a small repository.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  conformanceIndex,
  conformanceReportPage,
} from '../../site/scripts/lib/conformance-pages.mjs';
import { readEvidence } from '../conformance/evidence.mjs';
import { buildReport, REPORT_HTML, REPORT_SOURCE } from '../conformance/report.mjs';
import {
  type Entry,
  record,
  removeRepositories,
  repository,
  validEntries,
  write,
} from './conformance-fixture.ts';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '..');

afterAll(removeRepositories);

function run(script: string, root: string, ...args: string[]) {
  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    [join(SCRIPTS, script), '--root', root, ...args],
    { encoding: 'utf8' }
  );
  return { out: stdout + stderr, status };
}

const generate = (root: string) =>
  run('conformance/gen-report.mjs', root, '--contact', 'a11y@example.com');
const check = (root: string, ...args: string[]) =>
  run('statebloom-guards/conformance-report.mjs', root, ...args);

/** A repository whose record has the valid entries, each passed through `change`. */
function recorded(change: (entry: Entry) => Entry = (entry) => entry): string {
  const root = repository();
  record(root, validEntries(root).map(change));
  return root;
}

const reported = (): string => {
  const root = recorded();
  expect(generate(root)).toMatchObject({ status: 0 });
  return root;
};

/** The level and the remarks of 2.1.1, where the first `failing` of four components fail it. */
function keyboard(failing: number, others = 'pass') {
  const root = recorded();
  const [badge] = readEvidence(root);
  const evidence = [1, 2, 3, 4].map((at) => ({
    ...badge,
    entries: badge!.entries.map((entry) =>
      entry.check !== '2.1.1'
        ? entry
        : at <= failing
          ? { ...entry, approval: {}, issue: at, result: 'fail', stale: at === 1 }
          : { ...entry, result: others }
    ),
    id: `part-${at}`,
  }));
  // A failure of older code is a gap still, beside a current answer.
  if (failing > 0) {
    evidence[0]!.entries.push({
      ...badge!.entries.find((entry) => entry.check === '2.1.1'),
      method: 'human',
    });
  }
  const { report } = buildReport(root, evidence, 'a11y@example.com');
  return report!.chapters.success_criteria_level_a.criteria.find(({ num }) => num === '2.1.1')!
    .components[0]!.adherence;
}

describe('the level of a criterion', () => {
  it.each([
    [0, 'pass', 'supports'],
    [1, 'pass', 'partially-supports'],
    [2, 'pass', 'partially-supports'],
    [3, 'pass', 'does-not-support'],
    // Of the components it applies to, all fail.
    [1, 'not-applicable', 'does-not-support'],
    [0, 'not-applicable', 'not-applicable'],
  ])('with %i of 4 components failing and the others %s is %s', (failing, others, level) => {
    expect(keyboard(failing, others).level).toBe(level);
  });

  it('names the gaps with their issues and the evidence of the rest', () => {
    const { notes } = keyboard(1);
    expect(notes).toContain('Met by 3 of the 4 components it applies to.');
    expect(notes).toContain('the review of a coding agent (3)');
    expect(notes).toMatch(/Known gaps: \[part-1\]\(\S+\) \(\[#1\]\(\S+\/issues\/1\)\)\./);
  });
});

describe('conformance:report', () => {
  it('writes a report OpenACR accepts, whose text claims no more than the records', () => {
    const root = reported();
    const html = readFileSync(join(root, REPORT_HTML), 'utf8');
    expect(html).toContain('No person who uses a screen reader has reviewed the components.');
    expect(html).toContain('It says nothing about an application built with them.');
    expect(check(root, '--release', 'true')).toMatchObject({ status: 0 });
    expect(run('statebloom-guards/accessibility-claims.mjs', root)).toMatchObject({ status: 0 });
    // The guard reads the report: the same text with a claim fails.
    write(root, REPORT_HTML, html.replace('<main>', '<main><p>Tested with a screen reader.</p>'));
    expect(run('statebloom-guards/accessibility-claims.mjs', root)).toMatchObject({
      out: expect.stringContaining(REPORT_HTML),
      status: 1,
    });
  });

  it('stops at a criterion without current evidence and names it, approved or not', () => {
    const approval = { link: 'https://example.com/decision', reason: 'Later.' };
    const root = recorded((entry) => {
      if (entry.check === '1.4.11') return { ...entry, approval, result: 'not-tested' };
      return entry.check === 'check-gallery'
        ? { ...entry, sourceHash: `sha256-${'0'.repeat(64)}` }
        : entry;
    });
    const { out, status } = generate(root);
    expect(status).toBe(1);
    expect(out).toContain(
      '1.4.11 Non-text Contrast: no current result for 1 of 1 components (badge)'
    );
    expect(out).toContain('2.1.2 No Keyboard Trap: no current check-gallery result');
    expect(out).toContain('7 problem(s)');
    expect(existsSync(join(root, REPORT_SOURCE))).toBe(false);
  });

  it('lists the screen reader checks that failed or that a release goes on without', () => {
    const root = recorded((entry) => {
      if (entry.check === 'sr-reading') return { ...entry, issue: 7, result: 'fail' };
      return entry.check === 'sr-overlay' ? { ...entry, result: 'not-tested' } : entry;
    });
    const { report } = buildReport(root, readEvidence(root), 'a11y@example.com');
    expect(report!.notes).toMatch(/NVDA with Firefox, \[#7\]\(\S+\)/);
    expect(report!.notes).toContain('VoiceOver with Safari, no result');
  });

  it('counts a session with a person who uses a screen reader', () => {
    const root = recorded();
    write(
      root,
      'packages/ui/conformance/sessions/2027-01-31-form.json',
      JSON.stringify({ technology: [{ name: 'TalkBack' }] })
    );
    const { report } = buildReport(root, readEvidence(root), 'a11y@example.com');
    expect(report!.notes).not.toContain('No person who uses');
    expect(report!.notes).toContain('people who use a screen reader: 1.');
  });
});

describe('the check of the committed report', () => {
  it('passes without a report, and a release does not', () => {
    const root = recorded();
    expect(check(root)).toMatchObject({ status: 0 });
    expect(check(root, '--release', 'true')).toMatchObject({ status: 1 });
  });

  it.each([REPORT_SOURCE, REPORT_HTML])('fails on an edit of %s by hand', (file) => {
    const root = reported();
    const text = readFileSync(join(root, file), 'utf8');
    write(root, file, text.replace('Met by 1 of the 1', 'Met by 2 of the 2'));
    expect(check(root)).toMatchObject({ out: expect.stringContaining(file), status: 1 });
  });

  it('fails when the records say something else', () => {
    const root = reported();
    record(
      root,
      validEntries(root).map((entry) =>
        entry.check === '2.1.1' ? { ...entry, issue: 5, result: 'fail' } : entry
      )
    );
    expect(check(root)).toMatchObject({
      out: expect.stringContaining('is not what the records say now'),
      status: 1,
    });
  });

  it('lets a component change, and holds the release back', () => {
    const root = reported();
    write(root, 'packages/ui/src/tone.ts', "export const tone = 'warning';\n");
    expect(check(root)).toMatchObject({ status: 0 });
    expect(check(root, '--release', 'true')).toMatchObject({
      out: expect.stringContaining('1.1.1 Non-text Content: no current result'),
      status: 1,
    });
  });
});

describe('the report on the docs site', () => {
  it('is one HTML block, and the index links it only when there is one', () => {
    const root = reported();
    const page = conformanceReportPage(readFileSync(join(root, REPORT_HTML), 'utf8'), '0.1.0');
    const block = page.slice(page.indexOf('<div class="grid-container">')).trimEnd();
    expect(block).not.toMatch(/\n\s*\n/);
    expect(block).not.toMatch(/<(?:h1|svg|style|script)\b/);
    expect(block).toContain('Focus Not Obscured (Minimum)');

    const sections = [{ id: 'badge', title: 'Badge' }];
    const link = '](/conformance/report/) of version 0.1.0';
    expect(conformanceIndex(sections, readEvidence(root), '0.1.0')).toContain(link);
    expect(conformanceIndex(sections, readEvidence(root))).not.toContain('/conformance/report/');
  });
});
