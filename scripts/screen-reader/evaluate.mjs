// Turns a transcript of run.mjs into one verdict per check, using the expectations in scenarios.mjs.
// Pure: it reads nothing and drives nothing, so a downloaded transcript can be judged again.
import { CHECKS, SCENARIOS } from './scenarios.mjs';

/** Lower case, punctuation removed, one space between words. */
export function normalise(text) {
  return text
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}%+]+/gu, ' ')
    .trim();
}

const wordFor = (token, reader) =>
  typeof token === 'string'
    ? `"${token}"`
    : String(token[reader].source).replaceAll(String.raw`\b`, '');

/** NVDA reads punctuation in a name aloud: "Notes dot txt", "Ctrl plus S". */
const withoutSigns = (text) =>
  text.replaceAll(/ (?:dot|plus|slash|at)(?= )/g, '').replaceAll('+', ' ');

const says = (text, token, reader) => {
  if (typeof token !== 'string') return token[reader].test(text);
  const wanted = normalise(token);
  return text.includes(wanted) || withoutSigns(text).includes(withoutSigns(wanted));
};

/** VoiceOver's own usage hints, which come after a pause and say nothing about the component. */
const spoken = (phrases) => phrases.filter((phrase) => !phrase.startsWith('You are currently on'));

const quote = (phrases) => {
  const text = phrases.join(' / ');
  return text === '' ? '(silence)' : `"${text.length > 160 ? `${text.slice(0, 157)}…` : text}"`;
};

/** The problems of one step: what it expected to hear and did not. */
function judge(expected, observed, reader) {
  if (observed.error !== undefined) return [{ kind: 'undriven', text: observed.error }];
  const problems = [];
  const last = observed.actions.at(-1);
  const heard = spoken(
    (expected.at === undefined ? last : observed.actions[expected.at]).heard ?? []
  );
  const unsaid = expected.unsaid?.[reader]?.tokens ?? [];
  const missing = (text, tokens) =>
    tokens.filter((token) => !unsaid.includes(token) && !says(text, token, reader));
  if (expected.dom && observed.dom === false) {
    problems.push({
      kind: 'page',
      text: `the page did not reach the expected state (${expected.dom})`,
    });
  }
  if (expected.hear) {
    const text = normalise(heard.join(' '));
    const lost = missing(text, expected.hear);
    if (lost.length > 0) {
      problems.push({
        kind: 'speech',
        text: `expected ${lost.map((token) => wordFor(token, reader)).join(', ')}, heard ${quote(heard)}`,
      });
    }
  }
  if (expected.never) {
    const text = normalise(heard.join(' '));
    for (const token of expected.never) {
      if (says(text, token, reader)) {
        problems.push({
          kind: 'speech',
          text: `expected no ${wordFor(token, reader)}, heard ${quote(heard)}`,
        });
      }
    }
  }
  if (expected.once) {
    const phrases = heard.map(normalise);
    const count = phrases.filter((phrase) => phrase.includes(normalise(expected.once))).length;
    if (count !== 1) {
      problems.push({
        kind: 'speech',
        text: `expected "${expected.once}" once, heard it ${count} times in ${quote(heard)}`,
      });
    }
  }
  for (const [name, ...tokens] of expected.stops ?? []) {
    const stop = last.stops.find(({ active }) => active.name.includes(name));
    if (!stop) {
      problems.push({ kind: 'page', text: `Tab did not reach "${name}"` });
      continue;
    }
    const lost = missing(normalise(stop.heard.join(' ')), [name, ...tokens]);
    if (lost.length > 0) {
      problems.push({
        kind: 'speech',
        text: `on "${name}" expected ${lost.map((token) => wordFor(token, reader)).join(', ')}, heard ${quote(stop.heard)}`,
      });
    }
  }
  if (expected.lines) {
    // A reader may split one element over two moves (its name, then its role), so a line is read
    // together with the one after it.
    const lines = last.lines.map((heard) => normalise(heard.join(' ')));
    const windows = lines.map((line, index) => `${line} ${lines[index + 1] ?? ''}`);
    for (const tokens of expected.lines) {
      if (!windows.some((text) => missing(text, tokens).length === 0)) {
        problems.push({
          kind: 'speech',
          text: `reading the demo never said ${tokens.map((token) => wordFor(token, reader)).join(' with ')}`,
        });
      }
    }
  }
  return problems;
}

const actionKeys = (actions) =>
  actions.flatMap(({ action, stops }) => {
    if (action[0] === 'press') return [action[1]];
    if (action[0] === 'escape') return ['Escape'];
    if (action[0] === 'focusMode') return [];
    if (action[0] === 'type') return [`typing "${action[1]}"`];
    return stops ? ['Tab'] : [];
  });

/**
 * One entry per check of `CHECKS`: `{ check, result, notes, problems }`. A step the harness could not
 * drive makes its check `not-tested`, never a pass and never a component failure. What a reader leaves
 * out of a plain ARIA control too (`unsaid` in a scenario) is left out of the verdict and named in the
 * notes.
 */
export function evaluateSection(transcript) {
  const { reader, section, steps } = transcript;
  const scenario = (SCENARIOS[section] ?? []).filter(
    ({ comparison, only }) => comparison !== true && (only === undefined || only === reader)
  );
  return Object.keys(CHECKS).map((check) => {
    const expected = scenario.filter((step) => step.check === check);
    if (expected.length === 0) {
      return { check, notes: CHECKS[check].absent, problems: [], result: 'not-applicable' };
    }
    const second = [];
    const problems = expected.flatMap((step) => {
      const attempts = steps.filter(({ title }) => title === step.title);
      const judged = attempts.map((observed) => judge(step, observed, reader));
      const passed = judged.findIndex((found) => found.length === 0);
      if (passed > 0) second.push(step.title);
      const found =
        passed >= 0
          ? []
          : (judged.at(-1) ?? [{ kind: 'undriven', text: 'this step is not in the transcript' }]);
      return found.map((problem) => ({ ...problem, step: step.title }));
    });
    const driven = steps.filter(({ title }) => expected.some((step) => step.title === title));
    const keys = [...new Set(driven.flatMap(({ actions }) => actionKeys(actions)))];
    const titles = expected.map(({ title }) => title);
    const notes = [
      problems.length === 0
        ? `Heard as expected: ${titles.join('; ')}.`
        : problems.map(({ step, text }) => `${step}: ${text}.`).join(' '),
      ...(second.length > 0 ? [`Heard only on the second attempt: ${second.join('; ')}.`] : []),
      ...expected.flatMap(({ unsaid }) => (unsaid?.[reader] ? [unsaid[reader].note] : [])),
      ...(keys.length > 0 ? [`Keys: ${keys.join(', ')}.`] : []),
    ].join(' ');
    const result =
      problems.length === 0
        ? 'pass'
        : problems.every(({ kind }) => kind === 'undriven')
          ? 'not-tested'
          : 'fail';
    return { check, notes, problems, result };
  });
}
