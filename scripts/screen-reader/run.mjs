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
import { evaluateSection } from './evaluate.mjs';
import { startReader } from './readers.mjs';
import { SCENARIOS } from './scenarios.mjs';
import { startPageServer } from './server.mjs';
import { inTranscript } from './speech.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../..');
const USAGE =
  'Usage: node scripts/screen-reader/run.mjs --browser firefox|chrome|safari --out <dir> [--section <ids>] [--shard <n>/<of>] [--gallery <dir>] [--repeat <times>]';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The phrases of an action that started then and is over now. */
const during = (started, phrases) => ({ phrases, started, until: Date.now() });

/** An action's result with its phrases as the transcript holds them, once the reader knows their times. */
const withTimes = (result) => ({
  ...result,
  ...(result.heard && { heard: inTranscript(result.heard) }),
  ...(result.first && { first: result.first.map(inTranscript) }),
  ...(result.lines && { lines: result.lines.map(inTranscript) }),
  ...(result.stops && { stops: result.stops.map(withTimes) }),
});

/** Runs one action of a scenario and returns what was heard, with the page's state after it. */
async function act(action, { page, reader }) {
  const [kind, ...args] = action;
  const from = reader.log.phrases.length;
  const started = Date.now();
  const settle = (wait) =>
    reader.log.settled(from, { ...reader.timing, ...(wait && { atLeast: wait, first: wait }) });
  const observe = async (options) => ({
    action,
    heard: during(started, await settle(options?.wait)),
    active: await page.evaluate('return window.__sr.active()'),
    ...(await page.evaluate('return window.__sr.received()')),
  });
  switch (kind) {
    case 'press': {
      await reader.press(args[0]);
      return observe(args[1]);
    }
    case 'escape': {
      const first = [];
      for (;;) {
        await reader.press('Escape');
        const heard = await observe();
        if (heard.keys.includes('Escape') || first.length === 2) return { ...heard, first };
        first.push(heard.heard);
      }
    }
    case 'focusMode': {
      await reader.focusMode();
      return observe();
    }
    case 'type': {
      await reader.type(args[0]);
      return observe(args[1]);
    }
    case 'focus': {
      await page.evaluate(
        `const el = window.__sr.find(${JSON.stringify(args[0])}); document.activeElement?.blur(); el.scrollIntoView({ block: 'center' }); el.focus();`
      );
      return observe();
    }
    // A click the harness makes for the user, where the result matters and the way to it does not.
    case 'click': {
      await page.evaluate(`window.__sr.find(${JSON.stringify(args[0])}).click()`);
      return observe(args[1]);
    }
    // TEMPORARY (#467, #470): changes the page before the step.
    case 'run': {
      await page.evaluate(args[0]);
      await sleep(600);
      return observe();
    }
    case 'wait': {
      await sleep(args[0]);
      return observe();
    }
    case 'reload': {
      await page.open(() => page.evaluate('setTimeout(() => location.reload(), 50)'));
      return observe(args[0]);
    }
    // Tab from the start of the demo to its end.
    case 'tour': {
      await act(['focus', '[data-sr-end]|Start of demo'], { page, reader });
      // Option+Tab is Safari's key for every control while its own setting for that is off.
      const key = reader.id === 'voiceover' ? 'Alt+Tab' : 'Tab';
      const stops = [];
      for (let stop = 0; stop < (args[0] ?? 40); stop += 1) {
        const heard = await act(['press', key], { page, reader });
        if (heard.active === null || !heard.active.inDemo) break;
        stops.push(heard);
      }
      return { action, stops };
    }
    // Move the reader's own cursor through the demo, item by item.
    case 'read': {
      await act(['focus', '[data-sr-end]|Start of demo'], { page, reader });
      const lines = [];
      let silent = 0;
      for (let move = 0; move < (args[0] ?? 90) && silent < 4; move += 1) {
        const at = reader.log.phrases.length;
        const asked = Date.now();
        await reader.next();
        const heard = await reader.log.settled(at, { ...reader.timing, first: 1000, quiet: 350 });
        if (heard.some(({ text }) => text.includes('End of demo'))) break;
        silent = heard.length === 0 ? silent + 1 : 0;
        lines.push(during(asked, heard));
      }
      return { action, lines };
    }
    default: {
      throw new Error(`unknown action ${kind}`);
    }
  }
}

/**
 * Drives a section, and drives it once more when something was not as expected: a reader now and then
 * drops a phrase. Both attempts stay in the transcript, and evaluate.mjs says when it took the second.
 * With `repeat` it drives the section that many times, whatever was heard.
 */
async function runSection(section, context, repeat) {
  const attempts = [await attemptSection(section, context)];
  const transcript = (steps) => ({ reader: context.reader.id, section, steps });
  const missed = () =>
    evaluateSection(transcript(attempts[0])).some(({ problems }) => problems.length > 0);
  const times = repeat ?? (missed() ? 2 : 1);
  while (attempts.length < times) attempts.push(await attemptSection(section, context));
  return attempts.flatMap((steps, index) => steps.map((step) => ({ ...step, attempt: index + 1 })));
}

async function attemptSection(section, context) {
  const { page, reader } = context;
  const steps = [];
  let shown = null;
  for (const step of SCENARIOS[section]) {
    if (step.only !== undefined && step.only !== reader.id) continue;
    const url = step.page ?? `/index.html?theme=light&section=${section}`;
    const record = { check: step.check, title: step.title, actions: [] };
    try {
      if (shown !== url || step.fresh) {
        await page.open(() =>
          page.evaluate(`setTimeout(() => location.assign(${JSON.stringify(url)}), 50)`)
        );
        shown = url;
        await sleep(400);
        await reader.log.settled(reader.log.phrases.length, { first: 500, max: 4000, quiet: 400 });
      }
      if (!(await page.evaluate('return document.hasFocus()'))) await reader.activate();
      for (const action of step.actions) record.actions.push(await act(action, context));
      if (step.dom) record.dom = await page.evaluate(`return Boolean(${step.dom})`);
    } catch (error) {
      record.error = String(error?.message ?? error);
      shown = null;
    }
    steps.push(record);
  }
  await reader.readTimes();
  return steps.map((step) => ({ ...step, actions: step.actions.map(withTimes) }));
}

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
