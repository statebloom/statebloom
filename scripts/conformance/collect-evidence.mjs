#!/usr/bin/env node
// Repeats the screen reader evidence for some gallery sections, or all of them, in one command:
//
//   pnpm run conformance:evidence --section menu,select     drive these sections on hosted runners
//   pnpm run conformance:evidence                           drive every section
//   pnpm run conformance:evidence --run <run id>            read a run that already finished
//
// It dispatches .github/workflows/screen-reader-evidence.yml on the current branch, waits for it,
// downloads the transcripts, judges them with scripts/screen-reader/evaluate.mjs and puts the entries in
// packages/ui/conformance/<section>.json. It needs an authenticated `gh`. The branch must be pushed: the
// runners build the gallery from it, and a transcript of a commit whose sources differ from the
// working tree is refused.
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
import { entryKey, mergeEntries, readRecord, sectionIds } from './records.mjs';
import { createSourceIndex, sourceHash } from './source-files.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const REPOSITORY = 'statebloom/statebloom';
const WORKFLOW = 'screen-reader-evidence.yml';
const USAGE = 'Usage: pnpm run conformance:evidence [--section <id>[,<id>...]] [--run <run id>]';

const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: ROOT, encoding: 'utf8', ...options })?.trim();

/** Starts the workflow for `sections` and returns the id of its run, once it has finished. */
function drive(sections) {
  const branch = run('git', ['branch', '--show-current']);
  const url = run('gh', [
    'workflow',
    'run',
    WORKFLOW,
    ...['--repo', REPOSITORY, '--ref', branch],
    ...['--field', `sections=${sections.join(',')}`],
  ]);
  const id = /\/runs\/(\d+)/.exec(url)?.[1];
  if (id === undefined) throw new Error(`gh did not name the run it started: ${url}`);
  console.log(`Waiting for ${url}`);
  // `gh run watch` gives up on a run that has no jobs yet, so it is asked again until the run is over.
  // A red job means that a section could not be driven; what the others heard still counts.
  const status = () =>
    run('gh', ['run', 'view', id, '--repo', REPOSITORY, '--json', 'status', '--jq', '.status']);
  while (status() !== 'completed') {
    spawnSync('gh', ['run', 'watch', id, '--repo', REPOSITORY, '--interval', '30'], {
      stdio: 'ignore',
    });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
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

const { values } = parseCliArgsOrExit(
  { run: { type: 'string' }, section: { type: 'string' } },
  { usage: USAGE }
);
const known = sectionIds(ROOT);
const wanted = values.section?.split(',') ?? [];
const unknown = wanted.filter((id) => !known.includes(id));
if (unknown.length > 0) {
  console.error(`Unknown section ${unknown.join(', ')}.\n${USAGE}`);
  process.exit(2);
}

const id = values.run ?? drive(wanted);
const downloads = mkdtempSync(join(tmpdir(), 'statebloom-transcripts-'));
try {
  run('gh', [
    ...['run', 'download', id, '--repo', REPOSITORY],
    ...['--pattern', 'transcripts-*', '--dir', downloads],
  ]);
  const transcripts = readdirSync(downloads, { recursive: true })
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(downloads, name), 'utf8')))
    .filter(({ section }) => wanted.length === 0 || wanted.includes(section));
  const index = createSourceIndex(ROOT);
  for (const transcript of transcripts) {
    const { commit, date, environment, section } = transcript;
    assertSameSources(commit, section, index.filesOf(section));
    const earlier = new Map(
      (readRecord(ROOT, section)?.entries ?? []).map((entry) => [entryKey(entry), entry.issue])
    );
    const entries = evaluateSection(transcript).map(({ check, notes, result }) => {
      const entry = {
        check,
        method: 'automated',
        ...environment,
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
} finally {
  rmSync(downloads, { force: true, recursive: true });
}
