// What of a phrase can have been heard. A reader begins a phrase, or queues it behind the one it is
// speaking, and may drop it again when the focus moves or something urgent comes. This module turns
// what each reader tells about that into one number per phrase: `cut`, the time in ms it had been spoken
// when it was dropped (0: it never began), or null when it was not dropped. `undefined` means the reader
// did not tell. Pure: it reads and drives nothing.
//
// The numbers were measured on the hosted runners (packages/ui/conformance/README.md has them).

/**
 * How fast a phrase can be spoken: nothing is audible for `lead` ms after it began, then at most one
 * character per `character` ms. Measured on VoiceOver at its default rate: audio started 30 ms or more
 * after an utterance began (433 of them), and the fastest took 56 ms a character (168 of them). So a
 * cut-off phrase keeps every word that can have been heard, and what is taken from it was not.
 */
const PACE = { character: 50, lead: 30 };

const speakingTime = (text) => PACE.lead + text.length * PACE.character;

/**
 * The whole words of a phrase that can have been spoken before it was cut off.
 *
 * @param {{ cut?: number | null, text: string }} phrase
 */
export function audible({ cut, text }) {
  if (typeof cut !== 'number') return text;
  const spoken = Math.max(0, Math.floor((cut - PACE.lead) / PACE.character));
  if (spoken >= text.length) return text;
  return text.slice(0, Math.max(0, text.slice(0, spoken + 1).lastIndexOf(' ')));
}

/**
 * The phrases of one action as the transcript holds them. A phrase dropped only after the harness had
 * ended the action, at `until`, was cut off by that and not by the page.
 */
export const inTranscript = ({ phrases, started, until }) =>
  phrases.map(({ at, begun, caption, dropped, text }) => {
    const phrase = { at: Math.round(at - started), ...(caption && { caption }), text };
    if (dropped === undefined) return phrase;
    if (dropped === null || dropped > until) return { ...phrase, cut: null };
    return { ...phrase, cut: begun === null ? 0 : Math.max(0, Math.round(dropped - begun)) };
  });

const DAY = 86_400_000;
/** `a - b` for two times of day, across midnight too. */
const between = (a, b) => ((((a - b + DAY / 2) % DAY) + DAY) % DAY) - DAY / 2;

/**
 * What NVDA's log says of each phrase, in order: `queued` and `dropped`, as times of day in ms. The
 * relay that sends the text tells only of the drops a key press causes. NVDA also drops a phrase about
 * a control that has lost the focus, and only its log says so: at once when that phrase is being
 * spoken, else when its turn comes.
 */
function readNvdaLog(log) {
  const phrases = [];
  let time = 0;
  let last = null;
  const drop = (some) => {
    for (const phrase of some) phrase.dropped ??= time;
  };
  for (const line of log.split('\n')) {
    const at = /^[A-Z]+ - \S+ \((\d\d):(\d\d):(\d\d)\.(\d{3})\)/.exec(line);
    if (at) {
      const [hours, minutes, seconds, ms] = at.slice(1).map(Number);
      time = ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
      continue;
    }
    if (!line.startsWith('SpeechManager- ')) continue;
    const message = line.slice('SpeechManager- '.length);
    if (message.startsWith('speak (')) {
      phrases.push({ dropped: null, indexes: [], queued: time });
    } else if (message.startsWith('Out Seq: ')) {
      phrases.at(-1).indexes = [...message.matchAll(/IndexCommand\((\d+)\)/g)].map(([, n]) => n);
    } else if (message.startsWith('Last index: ')) {
      last = message.slice('Last index: '.length).trim();
    } else if (message.startsWith('Cancel and push speech')) {
      drop(phrases.slice(0, phrases.findLastIndex(({ indexes }) => indexes.includes(last)) + 1));
    } else if (message.trim() === 'Cancel') {
      drop(phrases);
    } else if (message.startsWith('current queue: ')) {
      for (const sequence of message.split('EndUtteranceCommand')) {
        if (!sequence.includes('CancellableSpeech (cancelled')) continue;
        const [, index] = /IndexCommand\((\d+)\)/.exec(sequence) ?? [];
        drop(phrases.filter(({ indexes }) => indexes.includes(index)).slice(-1));
      }
    }
  }
  return phrases;
}

/**
 * Adds `begun` and `dropped` to NVDA's phrases, which carry the text and time the relay gave. The hosted
 * Windows runners have no audio device, so NVDA never learns there that it finished a phrase. `begun` is
 * therefore the earliest time it can have been: once the phrases before it can have been spoken.
 */
export function timeNvda(phrases, log) {
  const logged = readNvdaLog(log);
  let next = 0;
  let free = -Infinity;
  for (const phrase of phrases) {
    const near = (entry) => between(phrase.at, entry.queued);
    while (next < logged.length && near(logged[next]) > 100) next += 1;
    if (next === logged.length || near(logged[next]) < -100) continue;
    const { dropped, queued } = logged[next];
    next += 1;
    phrase.begun = Math.max(phrase.at, free);
    const end = phrase.begun + speakingTime(phrase.text);
    const droppedAt = dropped === null ? Infinity : phrase.at + between(dropped, queued);
    phrase.dropped = droppedAt < end ? droppedAt : null;
    free = Math.min(end, droppedAt);
  }
}

/** When a line of the system log was written. `2026-12-24 18:50:40.587235+0000` is no date to Date.parse. */
export const logTime = ({ timestamp }) =>
  Date.parse(`${timestamp.slice(0, 10)}T${timestamp.slice(11, 23)}${timestamp.slice(26)}`);

/** Matches the message that VoiceOver's synthesizer begins an utterance; the group is its id. */
export const BEGINS = /^Run Item => Utterance \[ id: (\w+)/;

/**
 * What VoiceOver had the synthesizer say, in order: when each utterance `begun`, when it `ended` or was
 * `stopped`, and the earliest time a phrase can have been `waitedSince` to become it.
 */
function readSynthesizerLog(lines) {
  const utterances = [];
  for (const line of lines) {
    if (!line.startsWith('{')) continue;
    const entry = JSON.parse(line);
    const { eventMessage: message } = entry;
    const time = logTime(entry);
    const run = BEGINS.exec(message);
    const completed = /^Completed utterance with id (\w+)/.exec(message);
    const last = utterances.at(-1);
    if (run) {
      utterances.push({ begun: time, ended: null, id: run[1], stopped: null });
    } else if (completed) {
      const utterance = utterances.findLast(({ id }) => id === completed[1]);
      if (utterance) utterance.ended ??= time;
    } else if (message === 'Stop speaking' && last && last.ended === null) {
      last.stopped ??= time;
    }
  }
  // A phrase waits only while the one before it is spoken to its end; an interruption empties the queue.
  for (const [index, utterance] of utterances.entries()) {
    const before = utterances[index - 1];
    const follows =
      before && before.stopped === null && before.ended && utterance.begun - before.ended < 100;
    utterance.waitedSince = follows ? before.waitedSince : utterance.begun;
  }
  return utterances;
}

/** The harness sees a new phrase at most this long before or after VoiceOver hands it on, in ms. */
const SEEN_WITHIN = 150;

/** Whether an utterance can be a phrase: it began in time for it, and lasted neither too short nor too long. */
function fits({ at, text }, { begun, ended, stopped, waitedSince }) {
  if (at > begun + SEEN_WITHIN || at < waitedSince - SEEN_WITHIN) return false;
  const spoken = (stopped ?? ended ?? begun) - begun;
  const whole = stopped === null && ended !== null;
  return (!whole || spoken >= speakingTime(text)) && spoken <= 2000 + text.length * 200;
}

/** What leaving out an utterance costs: less when it was so short that the harness can have missed it. */
const missed = ({ begun, stopped }) => (stopped !== null && stopped - begun < 50 ? 0.5 : 1);

/**
 * Adds `begun` and `dropped` to VoiceOver's phrases. VoiceOver gives out a phrase when it queues it and
 * keeps the queue to itself: the synthesizer gets one utterance at a time, and the log hides its text.
 * Both come in the same order, so they are matched like two versions of a list, with as few left over as
 * possible and each utterance with the phrase nearest to its begin. A phrase left over was dropped before it
 * began, by the next one that did begin. An utterance left over is the phrase before it said again, which
 * does not show as a new phrase, or one so short that the harness missed it.
 */
export function timeVoiceOver(phrases, lines) {
  const utterances = readSynthesizerLog(lines);
  if (utterances.length === 0) throw new Error('the system log has nothing of the synthesizer');
  const width = utterances.length + 1;
  // cost[i * width + j]: of the best match of the phrases from i on with the utterances from j on.
  const cost = new Float64Array((phrases.length + 1) * width);
  const noUtterance = (i, j) => (i < phrases.length ? 1 + cost[(i + 1) * width + j] : Infinity);
  const noPhrase = (i, j) =>
    j < utterances.length ? missed(utterances[j]) + cost[i * width + j + 1] : Infinity;
  const matched = (i, j) =>
    i < phrases.length && j < utterances.length && fits(phrases[i], utterances[j])
      ? cost[(i + 1) * width + j + 1] + Math.abs(utterances[j].begun - phrases[i].at) * 1e-7
      : Infinity;
  for (let i = phrases.length; i >= 0; i -= 1) {
    for (let j = utterances.length; j >= 0; j -= 1) {
      const over = i === phrases.length && j === utterances.length;
      cost[i * width + j] = over ? 0 : Math.min(noUtterance(i, j), noPhrase(i, j), matched(i, j));
    }
  }
  const waiting = [];
  let j = 0;
  /** @type {any} */
  let last = null;
  const leaveOut = () => {
    const { begun, stopped } = utterances[j];
    if (last?.dropped && missed(utterances[j]) === 1)
      Object.assign(last, { begun, dropped: stopped });
    j += 1;
  };
  for (const [i, phrase] of phrases.entries()) {
    while (noPhrase(i, j) <= Math.min(noUtterance(i, j), matched(i, j))) leaveOut();
    if (noUtterance(i, j) < matched(i, j)) {
      phrase.begun = null;
      // What was said before the log began is not known.
      phrase.dropped = phrase.at < utterances[0].begun - SEEN_WITHIN ? undefined : null;
      if (phrase.dropped === null) waiting.push(phrase);
      continue;
    }
    phrase.begun = utterances[j].begun;
    phrase.dropped = utterances[j].stopped;
    for (const before of waiting.splice(0)) before.dropped = phrase.at;
    last = phrase;
    j += 1;
  }
  while (j < utterances.length) leaveOut();
}
