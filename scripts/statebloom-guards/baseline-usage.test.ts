// baseline-usage.mjs and baseline-changes.mjs as real processes against fixture trees. The statuses
// are those of the installed `web-features`, judged on a fixed day.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'statebloom-baseline-'));
let fixtureCount = 0;

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function fixture(files: Record<string, string>): string {
  fixtureCount += 1;
  const root = join(scratch, `f${fixtureCount}`);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  return root;
}

function run(script: string, args: string[]) {
  const result = spawnSync(process.execPath, [join(HERE, `${script}.mjs`), ...args], {
    encoding: 'utf8',
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const usage = (files: Record<string, string>) =>
  run('baseline-usage', ['--root', fixture(files), '--today', '2026-12-27']);

const LISTS = 'scripts/statebloom-guards/baseline';
const tsv = (...rows: string[][]) => rows.map((row) => `${row.join('\t')}\n`).join('');
const ledgerRow = (feature: string) => [feature, '2026-01-01', '2028-07-01', 'x', 'y'];

const MODULE = 'packages/view/src/a.ts';
const SHEET = 'packages/ui/styles.css';
const newly = {
  [MODULE]: [
    "import { html } from '@statebloom/view';",
    'export const reload = () => window.navigation.reload();',
    'export const tip = () => html`<div',
    '  popover></div>`;',
    'export const week = (locale: { getWeekInfo(): unknown }) => locale.getWeekInfo();',
    '',
  ].join('\n'),
  [SHEET]: '.a {\n  field-sizing: content;\n}\n',
  [`${LISTS}-watch.tsv`]: tsv(['intl-locale-info', 'getWeekInfo', 'untyped']),
};

describe('baseline-usage', () => {
  it('fails a newly API, CSS property, attribute and watched name, each at its line', () => {
    const result = usage(newly);
    expect(result.status).toBe(1);
    expect(result.out).toContain(`${MODULE}:2: 'navigation' is Baseline \`newly\``);
    expect(result.out).toContain(`${SHEET}:2: 'field-sizing' is Baseline \`newly\``);
    expect(result.out).toContain(`${MODULE}:4: 'popover' is Baseline \`newly\``);
    expect(result.out).toContain(`${MODULE}:5: 'intl-locale-info' is Baseline \`newly\``);
  });

  it('passes them with their ledger rows', () => {
    const result = usage({
      ...newly,
      [`${LISTS}-fallback-expiries.tsv`]: tsv(
        ...['navigation', 'field-sizing', 'popover', 'intl-locale-info'].map(ledgerRow)
      ),
    });
    expect(result.out).toContain('OK baseline-usage');
    expect(result.status).toBe(0);
  });

  it('judges mixin members, events and rules written in a string', () => {
    const result = usage({
      [MODULE]: [
        'export const styles = `.a { field-sizing: content; }`;',
        "export const watch = (el: HTMLElement) => el.addEventListener('beforematch', () => {});",
        'export const move = (to: ParentNode, node: Node) => to.moveBefore(node, null);',
        '',
      ].join('\n'),
    });
    expect(result.out).toContain(`${MODULE}:1: 'field-sizing'`);
    expect(result.out).toContain(`${MODULE}:2: 'hidden-until-found'`);
    expect(result.out).toContain(`${MODULE}:3: 'move-before'`);
  });

  it('fails a ledger row, a watch entry and an exception that match no use', () => {
    const result = usage({
      [SHEET]: '.a {\n  color: red;\n}\n',
      [`${LISTS}-fallback-expiries.tsv`]: tsv(ledgerRow('navigation')),
      [`${LISTS}-watch.tsv`]: tsv(['intl-locale-info', 'getWeekInfo', 'untyped']),
      [`${LISTS}-exceptions.tsv`]: tsv(['resize', 'ignored-css', SHEET, 'nothing']),
    });
    expect(result.status).toBe(1);
    expect(result.out).toContain(`nothing uses 'navigation'`);
    expect(result.out).toContain(`'getWeekInfo' is in no source file`);
    expect(result.out).toContain(`${SHEET} does not use 'resize'`);
  });

  it('allows ignored CSS only in the listed files, and no ledger row for a limited feature', () => {
    const files = {
      [SHEET]: '.a {\n  resize: both;\n}\n',
      'packages/ui/tokens.css': '.b {\n  resize: none;\n}\n',
    };
    const listed = usage({
      ...files,
      [`${LISTS}-exceptions.tsv`]: tsv(['resize', 'ignored-css', SHEET, 'no handle']),
    });
    expect(listed.out).toContain("packages/ui/tokens.css:2: 'resize' is Baseline `limited`");
    expect(listed.out).not.toContain(`${SHEET}:2`);
    const ledgered = usage({
      ...files,
      [`${LISTS}-fallback-expiries.tsv`]: tsv(ledgerRow('resize')),
    });
    expect(ledgered.out).toContain(`${SHEET}:2: 'resize' is Baseline \`limited\``);
  });

  it('does not excuse an API with the class for ignored CSS', () => {
    const result = usage({
      [MODULE]: 'export const reload = () => window.navigation.reload();\n',
      [`${LISTS}-exceptions.tsv`]: tsv(['navigation', 'ignored-css', MODULE, 'nothing']),
    });
    expect(result.status).toBe(1);
    expect(result.out).toContain(`${MODULE}:1: 'navigation'`);
  });
});

describe('baseline-changes', () => {
  const installed = createRequire(import.meta.url).resolve('web-features/data.json');

  it('reports anchor positioning against data from before it was newly', () => {
    const data = JSON.parse(readFileSync(installed, 'utf8'));
    data.features['anchor-positioning'].status = { baseline: false, support: {} };
    const older = join(fixture({ 'older.json': JSON.stringify(data) }), 'older.json');
    const result = run('baseline-changes', ['--pinned', older, '--newest', installed]);
    expect(result.status).toBe(1);
    expect(result.out).toContain('CHANGED anchor-positioning: limited -> newly since 2026-12-08');
    expect(result.out.match(/^CHANGED /gm)).toHaveLength(1);
  });

  it('passes when the data says the same', () => {
    const result = run('baseline-changes', ['--newest', installed]);
    expect(result.status).toBe(0);
  });
});
