// The accessibility scans and record checks CI must keep (.github/workflows/ci.yml): `check:gallery`
// runs in every engine, unfiltered, on every pull request; its exceptions are judged; the one required
// check, "Browser conformance in real browsers", needs both and fails when either did not succeed; and
// the guards job checks the conformance records and the published claims. Each rule must report a
// planted violation; the last case holds the committed workflow to every rule.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { body, entries, lineAt } from './workflow-text.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CI = readFileSync(resolve(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');

const SCAN =
  /^- run: pnpm run check:gallery --browser \$\{\{ matrix\.engine \}\} --report "[^"]+"$/;
const JUDGE = /^- run: node scripts\/check-gallery-stale\.mjs --reports "[^"]+"$/;
const ALL_SUCCEEDED = `echo "$RESULTS" | jq -e 'all(.[]; .result == "success")' > /dev/null`;
/** The ruleset of `main` requires the check by this name. */
const REQUIRED_NAME = 'name: Browser conformance in real browsers';

/** Every rule `text` (the CI workflow) breaks, each a sentence naming the rule. */
function findings(text: string): string[] {
  const lines = text.split('\n');
  const found: string[] = [];
  const rule = (kept: boolean, message: string) => {
    if (!kept) found.push(message);
  };
  const jobs = lineAt(lines, /^jobs:$/, 0);
  const job = (id: string) => {
    const at = lineAt(lines, new RegExp(`^${id}:$`), 2, jobs);
    return at === -1
      ? { keys: [], lines: [] }
      : { keys: entries(lines, at), lines: body(lines, at).map((line) => line.trim()) };
  };
  const optional = (lines_: string[]) =>
    lines_.some((line) => /^(?:- )?(?:if|continue-on-error):/.test(line));

  const on = lineAt(lines, /^on:$/, 0);
  const pullRequest = on === -1 ? -1 : lineAt(lines, /^pull_request:$/, 2, on);
  rule(
    pullRequest !== -1 && body(lines, pullRequest).length === 0,
    'CI must run on every `pull_request`, with no filter.'
  );

  const gallery = job('gallery');
  rule(
    gallery.lines.some((line) => SCAN.test(line)),
    'The gallery job must run `check:gallery` for its engine with no other filter.'
  );
  rule(
    gallery.lines.includes('engine: [chromium, firefox, webkit]'),
    'The gallery job must run in chromium, firefox and webkit.'
  );
  rule(!optional(gallery.lines), 'No part of the gallery job may be optional.');

  const judge = job('gallery-exceptions');
  rule(
    judge.keys.includes('needs: gallery') && judge.lines.some((line) => JUDGE.test(line)),
    'The gallery-exceptions job must judge the reports of the gallery job.'
  );
  rule(!optional(judge.lines), 'No part of the gallery-exceptions job may be optional.');

  const required = job('browser-conformance');
  const needs = /^needs: \[([^\]]*)\]$/.exec(
    required.keys.find((key) => key.startsWith('needs:')) ?? ''
  )?.[1];
  const needed = needs?.split(',').map((id) => id.trim()) ?? [];
  for (const id of ['gallery', 'gallery-exceptions']) {
    rule(needed.includes(id), `browser-conformance must need the ${id} job.`);
  }
  rule(
    required.keys.includes(REQUIRED_NAME),
    `browser-conformance must keep \`${REQUIRED_NAME}\`.`
  );
  rule(
    required.keys.includes('if: ${{ always() }}') && required.lines.includes(ALL_SUCCEEDED),
    'browser-conformance must always run and fail unless every job it needs succeeded.'
  );
  rule(
    !required.lines.some((line) => line.startsWith('continue-on-error:')),
    'browser-conformance must not continue on an error.'
  );

  const guards = job('guards');
  for (const script of ['check:conformance', 'check:accessibility-claims', 'test:guards']) {
    rule(
      guards.lines.includes(`- run: pnpm run ${script}`),
      `The guards job must run \`pnpm run ${script}\`.`
    );
  }
  return found;
}

/** The committed workflow with `from` replaced, which must be there to replace. */
function planted(from: string, to: string): string[] {
  expect(CI).toContain(from);
  return findings(CI.replace(from, () => to));
}

describe('the required accessibility checks of CI', () => {
  const scan = 'pnpm run check:gallery --browser ${{ matrix.engine }}';
  const needs = 'needs: [browser-checks, gallery, gallery-exceptions, smoke]';

  it.each([
    ['a dropped scan', `- run: ${scan}`, '- run: echo', 'must run `check:gallery`'],
    ['a scan of one theme', scan, `${scan} --theme light`, 'must run `check:gallery`'],
    ['a scan of some sections', scan, `${scan} --section menu`, 'must run `check:gallery`'],
    [
      'a dropped engine',
      'engine: [chromium, firefox, webkit]',
      'engine: [chromium]',
      'chromium, firefox and webkit',
    ],
    [
      'a scan that may fail',
      `- run: ${scan}`,
      `- continue-on-error: true\n        run: ${scan}`,
      'may be optional',
    ],
    [
      'exceptions nobody judges',
      '- run: node scripts/check-gallery-stale.mjs',
      '- run: echo',
      'must judge the reports',
    ],
    [
      'a required check without the gallery',
      needs,
      'needs: [browser-checks, gallery-exceptions, smoke]',
      'must need the gallery job',
    ],
    [
      'a required check without the exceptions',
      needs,
      'needs: [browser-checks, gallery, smoke]',
      'must need the gallery-exceptions job',
    ],
    ['a renamed required check', REQUIRED_NAME, 'name: Browser checks', 'must keep'],
    [
      'a required check that ignores the results',
      ALL_SUCCEEDED,
      'true',
      'every job it needs succeeded',
    ],
    [
      'a filtered trigger',
      '  pull_request:\n',
      '  pull_request:\n    paths: [packages/**]\n',
      'filter',
    ],
    ['no record check', '- run: pnpm run check:conformance', '- run: echo', 'check:conformance'],
    [
      'no claim check',
      '- run: pnpm run check:accessibility-claims',
      '- run: echo',
      'check:accessibility-claims',
    ],
  ])('reports %s', (_name, from, to, message) => {
    expect(planted(from, to).join('\n')).toContain(message);
  });

  it('holds the committed workflow and `pnpm check`', () => {
    expect(findings(CI)).toEqual([]);
    const { scripts } = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
    expect(scripts['check:gallery']).toBe('node scripts/check-gallery.mjs');
    for (const script of ['check:conformance', 'check:accessibility-claims', 'test:guards']) {
      expect(scripts.check.split(' && ')).toContain(`pnpm run ${script}`);
    }
  });
});
