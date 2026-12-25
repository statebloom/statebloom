// Drives the steps of a section through a screen reader and a page, and writes down what came back.
// run.mjs gives it the real reader and page server; the guards' tests give it fakes.
import { evaluateSection } from './evaluate.mjs';
import { SCENARIOS } from './scenarios.mjs';
import { inTranscript } from './speech.mjs';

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
export async function runSection(section, context, repeat) {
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
  // The page that stopped answering. The steps that would go on from its state are not driven.
  let lost = null;
  for (const step of SCENARIOS[section]) {
    if (step.only !== undefined && step.only !== reader.id) continue;
    const url = step.page ?? `/index.html?theme=light&section=${section}`;
    const record = { check: step.check, title: step.title, actions: [] };
    if (url === lost && !step.fresh) {
      record.error = 'not driven: the page stopped answering in an earlier step';
      steps.push(record);
      continue;
    }
    lost = null;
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
      if (error?.hung) {
        record.hung = true;
        lost = url;
        console.error(`${section}, "${step.title}": ${record.error}; starting a new browser`);
        // Should this fail, the next step finds the page silent and tries again.
        await reader.restart().catch((failed) => console.error(`restart: ${failed.message}`));
      }
    }
    steps.push(record);
  }
  await reader.readTimes();
  return steps.map((step) => ({ ...step, actions: step.actions.map(withTimes) }));
}
