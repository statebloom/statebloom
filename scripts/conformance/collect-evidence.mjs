#!/usr/bin/env node
// Repeats the screen reader evidence for some gallery sections, or all of them, in one command:
//
//   pnpm run conformance:evidence --section menu,select     drive these sections on hosted runners
//   pnpm run conformance:evidence                           drive every section
//   pnpm run conformance:evidence --run <run id>            read a run of every section that finished
//   pnpm run conformance:evidence --run <run id> --section menu   the same for a run of one section
//   pnpm run conformance:evidence --gallery-run <run id>    record the check:gallery jobs of a CI run
//
// It dispatches .github/workflows/screen-reader-evidence.yml on the current branch, waits for it,
// downloads the transcripts, judges them with scripts/screen-reader/evaluate.mjs and puts the entries in
// packages/ui/conformance/<section>.json. It needs an authenticated `gh`. The branch must be pushed: the
// runners build the gallery from it, and a transcript of a commit whose sources differ from the
// working tree is refused. It exits 1 and names every section and reader without a transcript. GitHub does
// not tell which sections a run was started for, so without `--section` that is all of them.
//
// With `--gallery-run` it records what the gallery jobs of a CI run decided, for every section, against
// the sources of the commit that run tested. When those are older than the working tree, the entries
// are stale, as they should be.
//
// A check that fails keeps the issue number of an earlier failure of the same check. A new failure has
// none, so `pnpm run check:conformance` fails until you have ruled out the harness, filed the bug and
// added its number.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from '../lib/cli-args.mjs';
import { evaluateSection } from '../screen-reader/evaluate.mjs';
import { downloadTranscripts } from './artifacts.mjs';
import { GALLERY_CHECK, READERS } from './criteria.mjs';
import { galleryDate, galleryJobProblems } from './gallery-jobs.mjs';
import { entryKey, mergeEntries, readRecord, sectionIds } from './records.mjs';
import { createSourceIndex, sourceHash } from './source-files.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const REPOSITORY = 'statebloom/statebloom';
const WORKFLOW = 'screen-reader-evidence.yml';
const USAGE =
  'Usage: pnpm run conformance:evidence [--section <id>[,<id>...]] [--run <run id> | --gallery-run <run id>]';

const execInRoot = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', ...options });

const run = (command, args) => execInRoot(command, args).trim();

const query = (id, field) =>
  JSON.parse(run('gh', ['run', 'view', id, '--repo', REPOSITORY, '--json', field]))[field];

const neverRan = ({ conclusion, steps }) => conclusion === 'cancelled' && steps.length === 0;

/**
 * Waits until run `id` is over. `gh run watch` gives up on a run that has no jobs yet, so it is asked
 * again. A red job means that a section could not be driven; what the others heard still counts.
 */
function waitFor(id) {
  do {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
    spawnSync('gh', ['run', 'watch', id, '--repo', REPOSITORY, '--interval', '30'], {
      stdio: 'ignore',
    });
  } while (query(id, 'status') !== 'completed');
}

/**
 * Starts the workflow for `sections`, comma-separated and empty for all, and returns the id of its run,
 * once it has finished.
 */
function drive(sections) {
  const branch = run('git', ['branch', '--show-current']);
  const url = run('gh', [
    'workflow',
    'run',
    WORKFLOW,
    '--repo',
    REPOSITORY,
    '--ref',
    branch,
    '--field',
    `sections=${sections}`,
  ]);
  const id = /\/runs\/(\d+)/.exec(url)?.[1];
  if (id === undefined) throw new Error(`gh did not name the run it started: ${url}`);
  // The runners check out the pushed branch, so a commit that is not pushed is not what they test.
  const tested = query(id, 'headSha');
  if (tested !== run('git', ['rev-parse', 'HEAD'])) {
    run('gh', ['run', 'cancel', id, '--repo', REPOSITORY]);
    throw new Error(
      `${url} tests ${tested.slice(0, 9)}, which is not the commit you are on. Push it and start again.`
    );
  }
  console.log(`Waiting for ${url}`);
  waitFor(id);
  // A macOS job can end cancelled without ever getting a runner (CONTRIBUTING.md); it says nothing, so
  // such jobs are asked for again.
  for (let again = 0; again < 3 && query(id, 'jobs').some(neverRan); again += 1) {
    run('gh', ['run', 'rerun', id, '--repo', REPOSITORY, '--failed']);
    waitFor(id);
  }
  return id;
}

/** The committed sources a transcript was made from must be the ones it is recorded against. */
function assertSameSources(commit, section, files) {
  const changed = run('git', ['diff', '--name-only', commit, '--', ...files]);
  if (changed !== '') {
    throw new Error(
      `${section}: these files changed since the run's commit ${commit.slice(0, 9)}, so it is evidence about other code:\n${changed}`
    );
  }
}

/** Records the gallery jobs of CI run `id` as the `check-gallery` entry of `sections`. */
function recordGalleryRun(id, sections) {
  const fields = 'headSha,jobs';
  const { headSha, jobs } = JSON.parse(
    run('gh', ['run', 'view', id, '--repo', REPOSITORY, '--json', fields])
  );
  const problems = galleryJobProblems(jobs);
  if (problems.length > 0) {
    throw new Error(`run ${id} is no pass of the gallery check: ${problems.join('; ')}`);
  }
  const tested = mkdtempSync(join(tmpdir(), 'statebloom-tested-'));
  try {
    const archive = join(tested, 'sources.tar');
    run('git', ['archive', '--output', archive, headSha, 'packages', 'examples/gallery']);
    run('tar', ['-xf', archive, '-C', tested]);
    const index = createSourceIndex(tested);
    const version = (name) =>
      JSON.parse(readFileSync(join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
    for (const section of sections) {
      const entry = {
        check: GALLERY_CHECK,
        method: 'automated',
        tool: { name: 'check:gallery with axe-core', version: version('@axe-core/playwright') },
        browser: {
          name: 'Chromium, Firefox and WebKit',
          version: `Playwright ${version('@playwright/test')}`,
        },
        os: 'Ubuntu (GitHub-hosted)',
        date: galleryDate(jobs),
        result: 'pass',
        notes:
          'The gallery jobs of this run passed in all three engines: axe in every theme (1.4.3 among its rules), reflow at 320 px (1.4.10), a root font size of 200% (1.4.4), text spacing (1.4.12), no keyboard trap (2.1.2), focus return, target size (2.5.8, with the exceptions listed in scripts/gallery-check-exceptions.json), forced colors and right to left.',
        run: `https://github.com/${REPOSITORY}/actions/runs/${id}`,
        sourceHash: sourceHash(tested, section, index),
      };
      mergeEntries(ROOT, section, [entry]);
    }
    console.log(
      `${GALLERY_CHECK} pass for ${sections.length} section(s) at ${headSha.slice(0, 9)}`
    );
  } finally {
    rmSync(tested, { force: true, recursive: true });
  }
}

const { values } = parseCliArgsOrExit(
  { 'gallery-run': { type: 'string' }, run: { type: 'string' }, section: { type: 'string' } },
  { usage: USAGE }
);
const known = sectionIds(ROOT);
const wanted = values.section?.split(',') ?? known;
const unknown = wanted.filter((id) => !known.includes(id));
if (unknown.length > 0) {
  console.error(`Unknown section ${unknown.join(', ')}.\n${USAGE}`);
  process.exit(2);
}

if (values['gallery-run'] !== undefined) {
  recordGalleryRun(values['gallery-run'], wanted);
  process.exit();
}
const id = values.run ?? drive(values.section ?? '');
const downloads = mkdtempSync(join(tmpdir(), 'statebloom-transcripts-'));
try {
  downloadTranscripts({ dir: downloads, id, repository: REPOSITORY, run: execInRoot });
  const transcripts = readdirSync(downloads, { encoding: 'utf8', recursive: true })
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(downloads, name), 'utf8')))
    .filter(({ section }) => wanted.includes(section));
  const index = createSourceIndex(ROOT);
  for (const transcript of transcripts) {
    const { commit, date, environment, repeat, section } = transcript;
    if (repeat !== undefined) {
      throw new Error(
        `${section}: run ${id} repeated it ${repeat} times, so one lucky try would pass`
      );
    }
    assertSameSources(commit, section, index.filesOf(section));
    const earlier = new Map(
      (readRecord(ROOT, section)?.entries ?? []).map((entry) => [entryKey(entry), entry.issue])
    );
    const entries = evaluateSection(transcript).map(({ check, notes, result }) => {
      const entry = {
        check,
        method: 'automated',
        ...environment,
        platform: READERS.find(
          ({ browser, tool }) =>
            browser === environment.browser.name && tool === environment.tool.name
        )?.platform,
        date: date.slice(0, 10),
        result,
        notes,
        run: `https://github.com/${REPOSITORY}/actions/runs/${id}`,
        sourceHash: sourceHash(ROOT, section, index),
      };
      const issue = result === 'fail' ? earlier.get(entryKey(entry)) : undefined;
      return issue === undefined ? entry : { ...entry, issue };
    });
    mergeEntries(ROOT, section, entries);
    const { browser, tool } = environment;
    const verdicts = entries.map(({ check, result }) => `${check} ${result}`).join(', ');
    console.log(`${section}, ${tool.name} with ${browser.name}: ${verdicts}`);
  }
  // A reader that did not start leaves its whole share of the sections out.
  const heard = new Set(
    transcripts.map(({ environment: { browser, tool }, section }) =>
      [section, tool.name, browser.name].join(', ')
    )
  );
  const missing = wanted.flatMap((section) =>
    READERS.map(({ browser, tool }) => [section, tool, browser].join(', ')).filter(
      (share) => !heard.has(share)
    )
  );
  if (missing.length > 0) {
    const again =
      values.section === undefined
        ? `${id}, and with --section when it was started for some sections only`
        : `${id} --section ${values.section}`;
    console.error(
      `Run ${id} has no transcript for these; run its failed jobs again, then read it with --run ${again}:\n${missing.join('\n')}`
    );
    process.exitCode = 1;
  }
} finally {
  rmSync(downloads, { force: true, recursive: true });
}
