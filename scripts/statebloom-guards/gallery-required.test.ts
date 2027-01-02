// The accessibility scans and record checks CI must keep (.github/workflows/ci.yml): the gallery jobs
// together run `check:gallery` in every engine and theme, on every pull request that changes more than
// documentation; its exceptions are judged; the one required check, "Browser conformance in real
// browsers", needs those and both macOS jobs, and fails when one did not succeed, or was skipped
// although the `changes` job did not say it is unaffected; each macOS job is skipped only when the
// `changes` job says so; and the guards job checks the conformance records and the published claims.
// Each rule must report a planted violation; the last cases hold the committed workflow to every
// rule, the step of the required check to its verdicts, and the script the `changes` job runs to
// what it prints.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { THEMES } from '../lib/gallery/config.mjs';
import { body, entries, lineAt } from './workflow-text.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CI = readFileSync(resolve(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');

const ENGINES = ['chromium', 'firefox', 'webkit'];
const SCAN = [
  '- env:',
  'THEMES: ${{ matrix.themes }}',
  'REPORT: ${{ runner.temp }}/gallery-report/${{ matrix.engine }}-${{ matrix.part }}.json',
  'run: pnpm run check:gallery --browser ${{ matrix.engine }} --theme "$THEMES" --jobs 3 --report "$REPORT"',
];
const JUDGE = /^- run: node scripts\/check-gallery-stale\.mjs --reports "[^"]+"$/;
/** The one condition that may skip the gallery jobs. */
const AFFECTED = "if: ${{ needs.changes.outputs.gallery == 'true' }}";
/** The condition of each macOS job. */
const ON_MACOS = {
  'macos-webkit-keyboard-on': "if: ${{ needs.changes.outputs.webkit_gallery == 'true' }}",
  'macos-webkit-keyboard-off': "if: ${{ needs.changes.outputs.webkit == 'true' }}",
};
/** The last step of the `changes` job, whose outputs those conditions read. */
const SCOPE = [
  '- id: scope',
  'env:',
  'EVENT: ${{ github.event_name }}',
  'BASE: ${{ github.event.pull_request.base.sha }}',
  'HEAD: ${{ github.event.pull_request.head.sha }}',
  'run: |',
  'if [ "$EVENT" = pull_request ]; then',
  'node scripts/ci-scope.mjs "$BASE" "$HEAD" | tee -a "$GITHUB_OUTPUT"',
  'else',
  String.raw`printf '%s\n' gallery=true webkit=true webkit_gallery=true store_tests=true component_tests=true >> "$GITHUB_OUTPUT"`,
  'fi',
];
/** The only step of the required check. */
const VERDICT = [
  '- name: Every conformance job passed',
  'env:',
  'RESULTS: ${{ toJSON(needs) }}',
  'run: |',
  String.raw`echo "$RESULTS" | jq -r 'to_entries[] | "\(.key): \(.value.result)"'`,
  `echo "$RESULTS" | jq -e '`,
  '.changes.outputs as $outputs',
  '| {',
  '"gallery": $outputs.gallery,',
  '"gallery-exceptions": $outputs.gallery,',
  '"macos-webkit-keyboard-on": $outputs.webkit_gallery,',
  '"macos-webkit-keyboard-off": $outputs.webkit',
  '} as $affected',
  '| to_entries',
  '| all(.value.result == "success"',
  'or (.value.result == "skipped" and $affected[.key] == "false"))',
  "' > /dev/null",
];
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
  /** The conditions of a job and its steps, and what lets one of them fail. */
  const conditions = (lines_: string[]) =>
    lines_.filter((line) => /^(?:- )?(?:if|continue-on-error):/.test(line));
  const endsWith = (lines_: string[], step: string[]) =>
    lines_.slice(-step.length).join('\n') === step.join('\n');
  const contains = (lines_: string[], step: string[]) =>
    `\n${lines_.join('\n')}\n`.includes(`\n${step.join('\n')}\n`);

  const on = lineAt(lines, /^on:$/, 0);
  const pullRequest = on === -1 ? -1 : lineAt(lines, /^pull_request:$/, 2, on);
  rule(
    pullRequest !== -1 && body(lines, pullRequest).length === 0,
    'CI must run on every `pull_request`, with no filter.'
  );

  const changes = job('changes');
  rule(
    ['gallery', 'webkit', 'webkit_gallery'].every((output) =>
      changes.lines.includes(`${output}: \${{ steps.scope.outputs.${output} }}`)
    ) &&
      endsWith(changes.lines, SCOPE) &&
      conditions(changes.lines).length === 0,
    'The changes job must take its outputs from scripts/ci-scope.mjs.'
  );

  const gallery = job('gallery');
  rule(
    contains(gallery.lines, SCAN),
    'The gallery job must run `check:gallery` for its engine and themes with no other filter.'
  );
  const matrixAt = lineAt(lines, /^matrix:$/, 6, lineAt(lines, /^gallery:$/, 2, jobs));
  const matrix = matrixAt === -1 ? [] : entries(lines, matrixAt);
  rule(
    /^engine: \[[^\]]*\],part: \[[^\]]*\],include:$/.test(matrix.join()),
    'The matrix of the gallery job must be `engine`, `part` and `include`, with nothing excluded.'
  );
  // Every engine runs every part. `include` holds pairs of lines, `- part: <part>` and
  // `themes: <themes>`, which give a part its themes in every engine.
  const listed = (key: string) => {
    const line = matrix.find((entry) => entry.startsWith(`${key}: `)) ?? '';
    return (/\[([^\]]*)\]$/.exec(line)?.[1] ?? '').split(',').map((value) => value.trim());
  };
  const includeAt = matrixAt === -1 ? -1 : lineAt(lines, /^include:$/, 8, matrixAt);
  const include = includeAt === -1 ? [] : body(lines, includeAt).map((line) => line.trim());
  const themesOf = new Map<string, string[]>();
  let paired = true;
  for (let at = 0; at < include.length; at += 2) {
    const part = /^- part: (\S+)$/.exec(include[at])?.[1];
    const themes = /^themes: (\S+)$/.exec(include[at + 1] ?? '')?.[1];
    if (part === undefined || themes === undefined || themesOf.has(part)) paired = false;
    else themesOf.set(part, themes.split(','));
  }
  rule(paired, 'Each `include` entry of the gallery matrix must only give one part its themes.');
  const engines = listed('engine');
  const run = new Set(listed('part').flatMap((part) => themesOf.get(part) ?? []));
  for (const engine of ENGINES) {
    const missing = THEMES.filter((theme) => !engines.includes(engine) || !run.has(theme));
    rule(
      missing.length === 0,
      `The gallery jobs must cover every theme in ${engine}; missing ${missing.join(', ')}.`
    );
  }
  rule(
    gallery.keys.includes('needs: changes') &&
      gallery.keys.includes(AFFECTED) &&
      conditions(gallery.lines).length === 1,
    'Only the `gallery` output of the changes job may make the gallery job optional.'
  );

  const judge = job('gallery-exceptions');
  rule(
    judge.keys.includes('needs: gallery') && judge.lines.some((line) => JUDGE.test(line)),
    'The gallery-exceptions job must judge the reports of the gallery job.'
  );
  rule(
    conditions(judge.lines).length === 0,
    'No part of the gallery-exceptions job may be optional.'
  );

  const required = job('browser-conformance');
  // `needs` is a flow sequence, on the key's line or on the lines under it.
  const needs = /(?:^|\n)needs:\s*\[([^\]]*)\]/.exec(required.lines.join('\n'))?.[1];
  const needed = needs?.split(',').map((id) => id.trim()) ?? [];
  for (const id of ['changes', 'gallery', 'gallery-exceptions', ...Object.keys(ON_MACOS)]) {
    rule(needed.includes(id), `browser-conformance must need the ${id} job.`);
  }
  rule(
    required.keys.includes(REQUIRED_NAME),
    `browser-conformance must keep \`${REQUIRED_NAME}\`.`
  );
  rule(
    required.keys.includes('if: ${{ always() }}') && conditions(required.lines).length === 1,
    'browser-conformance must always run, with no other condition and no ignored error.'
  );
  rule(
    endsWith(required.lines, ['steps:', ...VERDICT]),
    'browser-conformance must fail unless every job it needs succeeded, or was skipped although the changes job said `false` for it.'
  );

  for (const [id, condition] of Object.entries(ON_MACOS)) {
    const macos = job(id);
    rule(
      macos.keys.includes('needs: [changes, docs-build]') &&
        macos.keys.includes(condition) &&
        macos.lines.filter((line) => /^(?:- )?continue-on-error:/.test(line)).length === 0,
      `Only the changes job may make the ${id} job optional.`
    );
  }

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
  const scan = 'pnpm run check:gallery --browser ${{ matrix.engine }} --theme "$THEMES"';
  /** The line of `needs` of the required check that names `id`. */
  const needed = (id: string) => `        ${id},\n`;
  const secondShard =
    '          - part: 2\n            themes: system,dark-high-contrast,latte,frappe,macchiato,mocha\n';

  it.each([
    ['a dropped scan', `run: ${scan}`, 'run: echo', 'must run `check:gallery`'],
    ['a scan of one theme', scan, `${scan} --theme light`, 'must run `check:gallery`'],
    [
      'a scan whose themes are not those of its shard',
      'THEMES: ${{ matrix.themes }}',
      'THEMES: light',
      'must run `check:gallery`',
    ],
    ['a scan of some sections', scan, `${scan} --section menu`, 'must run `check:gallery`'],
    [
      'a dropped engine',
      'engine: [chromium, firefox, webkit]',
      'engine: [chromium, firefox]',
      'every theme in webkit',
    ],
    ['a dropped part', 'part: [1, 2]', 'part: [1]', 'every theme in firefox; missing system'],
    ['a dropped theme shard', secondShard, '', 'every theme in firefox; missing system'],
    ['a theme no shard has', ',frappe,', ',', 'every theme in firefox; missing frappe'],
    [
      'an engine narrowed to one theme',
      '          - part: 1\n',
      '          - engine: chromium\n            part: 1\n            themes: light\n          - part: 1\n',
      'must only give one part its themes',
    ],
    [
      'an excluded shard',
      '        part: [1, 2]\n',
      '        part: [1, 2]\n        exclude:\n          - part: 2\n',
      'nothing excluded',
    ],
    [
      'a gallery skipped by another condition too',
      AFFECTED,
      "if: ${{ needs.changes.outputs.gallery == 'true' && !github.event.pull_request.draft }}",
      'may make the gallery job optional',
    ],
    [
      'a gallery skipped by a condition that ignores the changes job',
      AFFECTED,
      "if: ${{ github.event_name == 'push' }}",
      'may make the gallery job optional',
    ],
    [
      'a changes job that does not ask the script',
      'node scripts/ci-scope.mjs "$BASE" "$HEAD"',
      'echo gallery=false',
      'must take its outputs',
    ],
    [
      'a changes job whose output is fixed',
      'gallery: ${{ steps.scope.outputs.gallery }}',
      "gallery: 'false'",
      'must take its outputs',
    ],
    [
      'a push that skips the macOS jobs',
      'webkit=true webkit_gallery=true store_tests=true component_tests=true >>',
      'webkit=false webkit_gallery=false store_tests=true component_tests=true >>',
      'must take its outputs',
    ],
    [
      'a macOS gallery job skipped by another condition',
      ON_MACOS['macos-webkit-keyboard-on'],
      "if: ${{ github.event_name == 'push' }}",
      'the macos-webkit-keyboard-on job optional',
    ],
    [
      'a macOS test job that reads the wrong output',
      ON_MACOS['macos-webkit-keyboard-off'],
      ON_MACOS['macos-webkit-keyboard-on'],
      'the macos-webkit-keyboard-off job optional',
    ],
    [
      'a scan that may fail',
      `        run: ${scan}`,
      `        continue-on-error: true\n        run: ${scan}`,
      'may make the gallery job optional',
    ],
    [
      'exceptions nobody judges',
      '- run: node scripts/check-gallery-stale.mjs',
      '- run: echo',
      'must judge the reports',
    ],
    ['a required check without the gallery', needed('gallery'), '', 'must need the gallery job'],
    [
      'a required check without the exceptions',
      needed('gallery-exceptions'),
      '',
      'must need the gallery-exceptions job',
    ],
    [
      'a required check that does not know what changed',
      needed('changes'),
      '',
      'must need the changes job',
    ],
    [
      'a required check without the macOS gallery job',
      needed('macos-webkit-keyboard-on'),
      '',
      'must need the macos-webkit-keyboard-on job',
    ],
    [
      'a required check without the macOS test job',
      needed('macos-webkit-keyboard-off'),
      '',
      'must need the macos-webkit-keyboard-off job',
    ],
    ['a renamed required check', REQUIRED_NAME, 'name: Browser checks', 'must keep'],
    [
      'a required check that ignores the results',
      '"false"))\n          \' > /dev/null\n',
      '"false"))\n          \' > /dev/null || true\n',
      'every job it needs succeeded',
    ],
    [
      'a required check that accepts any skip',
      '(.value.result == "skipped" and $affected[.key] == "false")',
      '(.value.result == "skipped")',
      'or was skipped although',
    ],
    [
      'a required check that accepts a skip of another job',
      '"gallery-exceptions": $outputs.gallery,',
      '"gallery-exceptions": $outputs.gallery, "smoke": $outputs.gallery,',
      'or was skipped although',
    ],
    [
      'a required check whose step is skipped',
      '- name: Every conformance job passed\n',
      '- name: Every conformance job passed\n        if: false\n',
      'no other condition',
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

  const all = { gallery: 'true', webkit: 'true', webkit_gallery: 'true' };
  const none = { gallery: 'false', webkit: 'false', webkit_gallery: 'false' };
  const gallery = ['gallery', 'gallery-exceptions'];
  const macos = Object.keys(ON_MACOS);

  it.each([
    ['passes when every job succeeded', all, {}, true],
    [
      'passes when the jobs skipped are unaffected',
      none,
      Object.fromEntries([...gallery, ...macos].map((id) => [id, 'skipped'])),
      true,
    ],
    [
      'passes a change of the docs site code, which skips one macOS job',
      { ...all, webkit_gallery: 'false' },
      { 'macos-webkit-keyboard-on': 'skipped' },
      true,
    ],
    [
      'fails when an affected macOS job was skipped',
      all,
      { 'macos-webkit-keyboard-off': 'skipped' },
      false,
    ],
    [
      'fails when a macOS job got no runner',
      all,
      { 'macos-webkit-keyboard-on': 'cancelled' },
      false,
    ],
    [
      'fails when what changed is unknown',
      {},
      Object.fromEntries([['changes', 'failure'], ...macos.map((id) => [id, 'skipped'])]),
      false,
    ],
  ])('the required check %s', (_name, outputs, results: Record<string, string>, passes) => {
    const needs = Object.fromEntries(
      ['changes', 'browser-checks', ...gallery, 'smoke', ...macos].map((id) => [
        id,
        { result: results[id] ?? 'success', outputs: id === 'changes' ? outputs : {} },
      ])
    );
    const script = VERDICT.slice(VERDICT.indexOf('run: |') + 1).join('\n');
    const run = () =>
      execFileSync('bash', ['-eo', 'pipefail', '-c', script], {
        env: { ...process.env, RESULTS: JSON.stringify(needs) },
        stdio: 'pipe',
      });
    if (passes) expect(run).not.toThrow();
    else expect(run).toThrow();
  });

  it('skips only what the commits cannot affect, and nothing when they cannot be compared', () => {
    const repo = mkdtempSync(join(tmpdir(), 'statebloom-gallery-scope-'));
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false']
          .concat('-c', 'core.hooksPath=/dev/null')
          .concat(args),
        { cwd: repo, encoding: 'utf8' }
      ).trim();
    /** Commits a change to `path` and returns the commit. */
    const commit = (path: string) => {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), path);
      git('add', '-A');
      git('commit', '-q', '-m', path);
      return git('rev-parse', 'HEAD');
    };
    const scope = (base: string, head: string) =>
      execFileSync(process.execPath, [resolve(REPO_ROOT, 'scripts/ci-scope.mjs'), base, head], {
        cwd: repo,
        encoding: 'utf8',
      });
    try {
      git('init', '-q');
      const base = commit('README.md');
      const docs = commit('site/src/pages/index.astro');
      const record = commit('packages/ui/conformance/menu.json');
      const source = commit('packages/view/src/signals.ts');
      // Here the gallery and the component tests are affected by the same changes.
      const lines = (gallery: boolean, webkit: boolean, storeTests: boolean) =>
        `gallery=${gallery}\nwebkit=${webkit}\nwebkit_gallery=${webkit}\nstore_tests=${storeTests}\ncomponent_tests=${gallery}\n`;
      expect(scope(base, docs)).toBe(lines(false, false, false));
      expect(scope(base, record)).toBe(lines(true, false, false));
      expect(scope(record, source)).toBe(lines(true, true, true));
      expect(scope('0'.repeat(40), docs)).toBe(lines(true, true, true));
      expect(scope('', '')).toBe(lines(true, true, true));
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });
});
