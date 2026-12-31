// Turns a transcript of run.mjs into one verdict per check, using the expectations in scenarios.mjs.
// Pure: it reads nothing and drives nothing, so a downloaded transcript can be judged again.
import { CHECKS, SCENARIOS } from './scenarios.mjs';
import { audible } from './speech.mjs';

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

/** Whether the `all` or `heard` part of `texts` has a token: a role or state counts outside the name. */
const says = (text, part, token, reader) => {
  if (typeof token !== 'string') return token[reader].test(text.unnamed[part]);
  const said = text[part];
  const wanted = normalise(token);
  return said.includes(wanted) || withoutSigns(said).includes(withoutSigns(wanted));
};

/** VoiceOver's own usage hints, which come after a pause and say nothing about the component. */
const spoken = (phrases) => phrases.filter(({ text }) => !text.startsWith('You are currently on'));

const isCut = ({ cut }) => typeof cut === 'number';

const quote = (phrases) => {
  const text = phrases
    .map(({ cut, text }) => (isCut({ cut }) ? `[cut off after ${cut} ms] ${text}` : text))
    .join(' / ');
  return text === '' ? '(silence)' : `"${text.length > 160 ? `${text.slice(0, 157)}…` : text}"`;
};

/**
 * The two texts of some phrases: all that the reader began or queued, and the part that can have been
 * heard (`audible`). A cut-off phrase only ever counts against a step, so what is required must be in
 * both: in the second to have been heard, and in the first because a pattern such as "not followed by"
 * could otherwise pass on words that are missing. What must not be said is looked for in the first.
 *
 * `unnamed` holds both without `name`, the control's own: a switch named "Off" that is heard as "Off
 * switch on" is not off. A phrase says the name of its control once, so the same word said once more in
 * it is the state.
 */
const texts = (phrases, name) => {
  const all = phrases.map(({ text }) => normalise(text));
  const heard = phrases.map((phrase) => normalise(audible(phrase)));
  const own = normalise(name ?? '');
  const unnamed = (text) =>
    own === '' ? text : ` ${text} `.replace(` ${own} `, () => ' | ').trim();
  const join = (parts) => parts.filter((text) => text !== '').join(' ');
  return {
    all: join(all),
    heard: join(heard),
    unnamed: { all: join(all.map(unnamed)), heard: join(heard.map(unnamed)) },
  };
};

/** The name a list of tokens starts with, if it does. */
const nameIn = ([first]) => (typeof first === 'string' ? first : undefined);

/** A transcript from before the times were recorded holds each phrase as a bare string. */
const timed = (phrases) =>
  phrases.map((phrase) => (typeof phrase === 'string' ? { text: phrase } : phrase));

const UNTIMED = {
  kind: 'untimed',
  text: 'the transcript does not say how long each phrase was spoken, so one that was cut off cannot be told from one that was heard',
};

/** What the reader of the transcript leaves out in the step (`unsaid`), with every browser or with this one. */
const gapOf = ({ unsaid }, { environment, reader }) => {
  const gap = unsaid?.[reader];
  return gap?.browser === undefined || gap.browser === environment?.browser.name ? gap : undefined;
};

/**
 * The problems of one step: what it expected to hear and did not. `cut` marks the ones where the
 * reader did begin the words.
 */
function judge(expected, observed, transcript) {
  const { reader } = transcript;
  if (observed.error !== undefined) return [{ kind: 'undriven', text: observed.error }];
  const problems = [];
  const last = observed.actions.at(-1);
  const action = expected.at === undefined ? last : observed.actions[expected.at];
  const heard = spoken(timed(action.heard ?? []));
  const required = expected.hear || expected.once ? [...heard] : [];
  const unsaid = gapOf(expected, transcript)?.tokens ?? [];
  const missing = (text, tokens, parts = ['all', 'heard']) =>
    tokens.filter(
      (token) => !unsaid.includes(token) && !parts.every((part) => says(text, part, token, reader))
    );
  const begun = (text, tokens) => tokens.some((token) => says(text, 'all', token, reader));
  if (expected.dom && observed.dom === false) {
    problems.push({
      kind: 'page',
      text: `the page did not reach the expected state (${expected.dom})`,
    });
  }
  if (expected.hear) {
    // A step that hears only a state is about the control that has the focus.
    const text = texts(heard, nameIn(expected.hear) ?? action.active?.name);
    const lost = missing(text, expected.hear);
    if (lost.length > 0) {
      problems.push({
        cut: begun(text, lost),
        kind: 'speech',
        text: `expected ${lost.map((token) => wordFor(token, reader)).join(', ')}, heard ${quote(heard)}`,
      });
    }
  }
  if (expected.never) {
    // A walk hears at its stops.
    const all = action.stops ? action.stops.flatMap((stop) => timed(stop.heard)) : heard;
    for (const token of expected.never) {
      if (says(texts(all), 'all', token, reader)) {
        problems.push({
          kind: 'speech',
          text: `expected no ${wordFor(token, reader)}, heard ${quote(all)}`,
        });
      }
    }
  }
  if (expected.once) {
    // Begun once and heard once: a second start is a repetition even when it is cut off.
    const said = heard.map((phrase) => texts([phrase]));
    const count = (part) =>
      said.filter((text) => text[part].includes(normalise(expected.once))).length;
    if (count('all') !== 1 || count('heard') !== 1) {
      problems.push({
        cut: count('heard') < count('all'),
        kind: 'speech',
        text: `expected "${expected.once}" once, heard it ${count('heard')} times in ${quote(heard)}`,
      });
    }
  }
  for (const [name, ...tokens] of expected.stops ?? []) {
    const stop = last.stops.find(({ active }) => active.name.includes(name));
    if (!stop) {
      problems.push({ kind: 'page', text: `Tab did not reach "${name}"` });
      continue;
    }
    const phrases = timed(stop.heard);
    required.push(...phrases);
    const text = texts(phrases, name);
    const lost = missing(text, [name, ...tokens]);
    if (lost.length > 0) {
      problems.push({
        cut: begun(text, lost),
        kind: 'speech',
        text: `on "${name}" expected ${lost.map((token) => wordFor(token, reader)).join(', ')}, heard ${quote(phrases)}`,
      });
    }
  }
  if (expected.lines) {
    // A reader may split one element over two moves (its name, then its role), so a line is read
    // together with the one after it.
    const lines = last.lines.map(timed);
    required.push(...lines.flat());
    for (const tokens of expected.lines) {
      const windows = lines.map((line, index) =>
        texts([...line, ...(lines[index + 1] ?? [])], nameIn(tokens))
      );
      if (!windows.some((text) => missing(text, tokens).length === 0)) {
        const words = tokens.map((token) => wordFor(token, reader)).join(' with ');
        const cut = windows.some((text) => missing(text, tokens, ['all']).length === 0);
        problems.push({
          cut,
          kind: 'speech',
          text: `reading the demo ${cut ? `was cut off before the end of` : 'never said'} ${words}`,
        });
      }
    }
  }
  if (problems.length === 0 && required.some(({ cut }) => cut === undefined)) return [UNTIMED];
  return problems;
}

const actionKeys = (actions, reader) =>
  actions.flatMap(({ action, stops }) => {
    // The driver's `Alt` is the key a Mac calls Option.
    if (action[0] === 'press') {
      return [reader === 'voiceover' ? action[1].replace('Alt+', 'Option+') : action[1]];
    }
    if (action[0] === 'escape') return ['Escape'];
    if (action[0] === 'focusMode') return [];
    if (action[0] === 'type') return [`typing "${action[1]}"`];
    return stops ? ['Tab'] : [];
  });

/** Every phrase of an action, wherever the transcript holds it. */
const phrasesOf = ({ first = [], heard = [], lines = [], stops = [] }) => [
  ...first.flat(),
  ...heard,
  ...lines.flat(),
  ...stops.flatMap(phrasesOf),
];

/** What the times of a reader cannot tell, for the notes of every entry they decided. */
const TIMES = {
  nvda: 'NVDA tells when it queued a phrase and when it dropped it, not when it spoke it.',
};

/**
 * One entry per check of `CHECKS`: `{ check, result, notes, problems }`. A step the harness could not
 * drive, or a transcript that cannot tell a cut-off phrase, makes its check `not-tested`, never a pass
 * and never a component failure. What a reader leaves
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
    const cut = [];
    const problems = expected.flatMap((step) => {
      const attempts = steps.filter(({ title }) => title === step.title);
      const judged = attempts.map((observed) => judge(step, observed, transcript));
      // A page that hung on any attempt is no pass, whatever another attempt heard: the component
      // itself may be what froze it.
      const hung = attempts.find((observed) => observed.hung);
      const passed = hung ? -1 : judged.findIndex((found) => found.length === 0);
      if (passed > 0) second.push(step.title);
      for (const [index, found] of judged.entries()) {
        if (passed >= 0 && found.some((problem) => problem.cut)) {
          const what = found.map(({ text }) => text).join('; ');
          cut.push(`${step.title}, attempt ${index + 1} of ${judged.length} (${what})`);
        }
      }
      const found =
        passed >= 0
          ? []
          : [
              ...(judged.at(-1) ?? [
                { kind: 'undriven', text: 'this step is not in the transcript' },
              ]),
            ];
      if (hung && !found.some(({ kind }) => kind === 'undriven')) {
        found.push({ kind: 'undriven', text: hung.error });
      }
      return found.map((problem) => ({ ...problem, step: step.title }));
    });
    const driven = steps.filter(({ title }) => expected.some((step) => step.title === title));
    const keys = [...new Set(driven.flatMap(({ actions }) => actionKeys(actions, reader)))];
    const captions = new Set(
      driven
        .flatMap(({ actions }) => actions.flatMap(phrasesOf))
        .filter(({ caption }) => caption)
        .map(({ text }) => `"${text}"`)
    );
    const titles = expected.map(({ title }) => title);
    const notes = [
      problems.length === 0
        ? `Heard as expected: ${titles.join('; ')}.`
        : problems.map(({ step, text }) => `${step}: ${text}.`).join(' '),
      ...(second.length > 0 ? [`Heard only on the second attempt: ${second.join('; ')}.`] : []),
      ...(cut.length > 0 ? [`Cut off on another attempt: ${cut.join('; ')}.`] : []),
      ...(captions.size > 0
        ? [`Spoken, with the text read from the caption panel: ${[...captions].join(', ')}.`]
        : []),
      ...(TIMES[reader] ? [TIMES[reader]] : []),
      ...expected.flatMap((step) => gapOf(step, transcript)?.note ?? []),
      ...(keys.length > 0 ? [`Keys: ${keys.join(', ')}.`] : []),
    ].join(' ');
    const result =
      problems.length === 0
        ? 'pass'
        : problems.every(({ kind }) => kind !== 'speech' && kind !== 'page')
          ? 'not-tested'
          : 'fail';
    return { check, notes, problems, result };
  });
}
