#!/usr/bin/env node
// Drives a real screen reader through the component gallery and writes down what it said.
//
//   node scripts/screen-reader/run.mjs --browser firefox|chrome|safari --out <dir>
//        [--section <id>[,<id>...]] [--shard <n>/<of>] [--gallery <dir>] [--repeat <times>]
//
// NVDA drives Firefox or Chrome on Windows, and VoiceOver drives Safari on macOS. The scenarios are in
// scenarios.mjs. For each section it writes `<out>/<reader>-<browser>-<section>.json`: the steps, the
// phrases heard after each action with how long each was spoken before it was cut off (speech.mjs), and
// what the page showed. That file is the raw transcript; the verdict is reached from it by
// evaluate.mjs, which can be run again on a downloaded transcript, so a changed expectation needs no
// new run. `<out>/<reader>-<browser>.log` is the reader's own log, which the times come from.
// A page that stops answering (server.mjs) leaves its step not driven, so `not-tested` and never a pass,
// and the run goes on in a new browser (drive.mjs).
// `--repeat` drives every section that many times, to tell a steady failure from chance. Such a
// transcript is no evidence for the records.
//
// It takes over the keyboard and starts a screen reader, so it refuses to run outside GitHub Actions.
// .github/workflows/screen-reader-evidence.yml runs it. Exit code: 0 when every section was driven
// (whatever was heard), 1 when a section could not be driven, 2 for a usage or setup error.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCliArgsOrExit } from '../lib/cli-args.mjs';
import { runSection } from './drive.mjs';
import { evaluateSection } from './evaluate.mjs';
import { startReader } from './readers.mjs';
import { SCENARIOS } from './scenarios.mjs';
import { startPageServer } from './server.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const USAGE =
  'Usage: node scripts/screen-reader/run.mjs --browser firefox|chrome|safari --out <dir> [--section <ids>] [--shard <n>/<of>] [--gallery <dir>] [--repeat <times>]';

async function main() {
  const { values } = parseCliArgsOrExit(
    {
      browser: { type: 'string' },
      gallery: { type: 'string' },
      out: { type: 'string' },
      repeat: { type: 'string' },
      section: { type: 'string' },
      shard: { type: 'string' },
    },
    { usage: USAGE }
  );
  const known = Object.keys(SCENARIOS);
  let sections = values.section === undefined ? known : values.section.split(',');
  const unknown = sections.filter((id) => !known.includes(id));
  const repeat = values.repeat === undefined ? undefined : Number(values.repeat);
  const shard = /^(\d+)\/(\d+)$/.exec(values.shard ?? '1/1');
  if (
    !['chrome', 'firefox', 'safari'].includes(values.browser) ||
    values.out === undefined ||
    unknown.length > 0 ||
    (repeat !== undefined && !(Number.isInteger(repeat) && repeat > 0)) ||
    shard === null
  ) {
    console.error(
      `${unknown.length > 0 ? `Unknown section ${unknown.join(', ')}.\n` : ''}${USAGE}`
    );
    process.exit(2);
  }
  if (process.env.GITHUB_ACTIONS !== 'true') {
    console.error(
      'This starts a screen reader and takes over the keyboard. Run it on a hosted runner: pnpm run conformance:evidence --section <ids>'
    );
    process.exit(2);
  }
  sections = sections.filter((_, index) => index % Number(shard[2]) === Number(shard[1]) - 1);
  if (sections.length === 0) return;

  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  const page = await startPageServer(
    resolve(values.gallery ?? join(REPO, 'examples/gallery/dist'))
  );
  const reader = await startReader(values.browser, page, `${page.url}/index.html?theme=light`);
  console.log(JSON.stringify(reader.environment));
  let undriven = 0;
  try {
    await reader.activate();
    for (const section of sections) {
      const started = Date.now();
      const steps = await runSection(section, { page, reader }, repeat);
      const transcript = {
        date: new Date().toISOString(),
        environment: reader.environment,
        reader: reader.id,
        run: process.env.GITHUB_RUN_ID ?? null,
        commit: process.env.GITHUB_SHA ?? null,
        section,
        ...(repeat !== undefined && { repeat }),
        steps,
      };
      await writeFile(
        join(out, `${reader.id}-${values.browser}-${section}.json`),
        `${JSON.stringify(transcript, null, 1)}\n`
      );
      undriven += steps.filter((step) => step.error !== undefined).length;
      console.log(`\n== ${section} (${Math.round((Date.now() - started) / 1000)} s)`);
      for (const { check, notes, result } of evaluateSection(transcript)) {
        console.log(`${result.padEnd(14)} ${check}: ${notes}`);
      }
    }
  } finally {
    await writeFile(join(out, `${reader.id}-${values.browser}.log`), reader.speechLog());
    await reader.stop().catch((error) => console.error(`stop: ${error.message}`));
    await page.close();
  }
  if (undriven > 0) {
    console.error(`${undriven} step(s) could not be driven; see the transcripts.`);
    process.exitCode = 1;
  }
}

await main();
// The browser this script started keeps running; the hosted runner is thrown away after the job.
process.exit();
