// How the screen reader harness tells a phrase that was heard from one that was cut off, on excerpts of
// real runs (screen-reader-excerpts.json: the phrases, and the lines of the reader's own log). The
// openings are of a dialog on a filled field, before and after #461 was fixed.
import { describe, expect, it } from 'vitest';
import { evaluateSection } from '../screen-reader/evaluate.mjs';
import { SCENARIOS } from '../screen-reader/scenarios.mjs';
import { SpeechLog } from '../screen-reader/readers.mjs';
import { audible, inTranscript, timeNvda, timeVoiceOver } from '../screen-reader/speech.mjs';
import excerpts from './screen-reader-excerpts.json' with { type: 'json' };

interface Phrase {
  at: number;
  cut?: number | null;
  text: string;
}

/** The phrases of an excerpt's last action, as a transcript holds them. */
function heardIn(name: Exclude<keyof typeof excerpts, 'run'>): Phrase[] {
  const excerpt = excerpts[name];
  const phrases = excerpt.phrases.map((phrase) => ({ ...phrase }));
  if ('log' in excerpt) timeNvda(phrases, excerpt.log.join('\n'));
  else {
    timeVoiceOver(
      phrases,
      excerpt.lines.map((line) => JSON.stringify(line))
    );
  }
  const { started, until } = excerpt;
  return inTranscript({ phrases: phrases.filter(({ at }) => at >= started), started, until });
}

const cuts = (phrases: Phrase[]) => phrases.map(({ cut }) => cut);

/** The verdict on one step of a section, whose last action was heard as each of `attempts`. */
function judge(section: string, title: string, attempts: unknown[], reader = 'voiceover') {
  const steps = attempts.map((heard, index) => ({
    actions: [{ action: ['press', 'Enter'], heard }],
    attempt: index + 1,
    title,
  }));
  const scenario = SCENARIOS[section as keyof typeof SCENARIOS];
  const { check } = scenario.find((step) => step.title === title)!;
  const entry = evaluateSection({ reader, section, steps }).find((one) => one.check === check)!;
  // The other steps of the check are not in this transcript.
  const problems = entry.problems.filter((problem) => 'step' in problem && problem.step === title);
  return { kinds: problems.map(({ kind }) => kind), notes: entry.notes };
}

const OPENING = 'the dialog is announced with its title and description';
const TOAST = 'a success toast is heard once';
const RERENDER = 'rendering it again says nothing';

describe('what VoiceOver said', () => {
  it('knows that the opening of #461 was cut off before it could be heard', () => {
    const heard = heardIn('before');
    expect(heard[0]!.text).toMatch(/^Rename project web dialog/);
    expect(heard[0]!.cut).toBeLessThan(10);
    expect(audible(heard[0]!)).toBe('');
    expect(judge('dialog', OPENING, [heard]).kinds).toEqual(['speech']);
  });

  it('fails an opening whose phrase was gone before the harness saw it', () => {
    const heard = heardIn('beforeMissed');
    expect(heard[0]).toMatchObject({ cut: null, text: 'report' });
    expect(judge('dialog', OPENING, [heard]).kinds).toEqual(['speech']);
  });

  it('passes the opening after the fix', () => {
    const heard = heardIn('after');
    expect(cuts(heard)).toEqual([null]);
    expect(judge('dialog', OPENING, [heard]).kinds).toEqual([]);
  });

  it('keeps a message that waits for the one before it, however soon it came', () => {
    const heard = heardIn('queued');
    expect(heard[1]!.at - heard[0]!.at).toBeLessThan(200);
    expect(cuts(heard)).toEqual([null, null, null]);
  });

  it('knows that an urgent message removed a waiting one', () => {
    const [waiting, urgent] = heardIn('dropped');
    expect(waiting).toMatchObject({ cut: 0 });
    expect(urgent).toMatchObject({ cut: null, text: 'Zulu alert 20' });
  });

  it('takes an utterance the harness stopped for the phrase it began with, not for a later one', () => {
    const [first, , row, position] = heardIn('stoppedByHarness');
    expect(first!.cut).toBeLessThan(100);
    expect(row).toMatchObject({ cut: null, text: expect.stringMatching(/^Review schedule 2/) });
    expect(position).toMatchObject({ cut: null, text: 'Row 2 of 500' });
  });

  it('takes a phrase that starts again at once as heard', () => {
    expect(heardIn('repeated')).toMatchObject([{ cut: null, text: 'France selected (2 of 5)' }]);
  });

  it('refuses a log without a single utterance', () => {
    expect(() => timeVoiceOver([{ at: 1, text: 'a' }], [])).toThrow(/synthesizer/);
  });
});

describe('a phrase VoiceOver spoke and did not give out', () => {
  const LABEL = 'Password, secure text field with autofill menu';
  const wait = { first: 900, max: 2000, quiet: 100 };
  /** A log whose reader began to speak `ago` ms before now and shows the label in its caption panel. */
  const speakingSince = (ago: number) => {
    const begun = Date.now() - ago;
    return {
      begun,
      log: Object.assign(new SpeechLog(), { lastBegun: () => begun, shown: async () => LABEL }),
    };
  };

  it('is what its caption panel shows, at the time the utterance began (#478)', async () => {
    const { begun, log } = speakingSince(0);
    const phrases = await log.settled(0, { ...wait, since: begun - 10 });
    expect(phrases).toEqual([{ at: begun, caption: true, text: LABEL }]);
  });

  it('is not looked for when a phrase was given out', async () => {
    const { begun, log } = speakingSince(0);
    log.add('Password');
    const phrases = await log.settled(0, { ...wait, quiet: 500, since: begun - 10 });
    expect(phrases.map(({ text }) => text)).toEqual(['Password']);
  });

  it('stays silence when the utterance is older than the action', async () => {
    const { begun, log } = speakingSince(1000);
    expect(await log.settled(0, { ...wait, since: begun + 500 })).toEqual([]);
  });

  it('is quoted in the notes', () => {
    const heard = [{ at: 0, caption: true, cut: null, text: 'Changes saved.' }];
    const { kinds, notes } = judge('toast', TOAST, [heard]);
    expect(kinds).toEqual([]);
    expect(notes).toContain('caption panel: "Changes saved."');
  });
});

describe('what NVDA said', () => {
  it('drops what a cancel removed and keeps what was queued after it', () => {
    const heard = heardIn('nvdaCancelled');
    expect(heard[0]!.cut).toBeLessThan(10);
    expect(cuts(heard).slice(1)).toEqual([null, null]);
    expect(judge('dialog', OPENING, [heard], 'nvda').kinds).toEqual([]);
    expect(judge('dialog', OPENING, [heard.slice(0, 1)], 'nvda').kinds).toEqual(['speech']);
  });

  it('sees a phrase dropped because its control lost the focus, which only the log tells', () => {
    const { log, phrases } = excerpts.nvdaExpired;
    const timed: (Phrase & { dropped?: number | null })[] = phrases.map((phrase) => ({
      ...phrase,
    }));
    timeNvda(timed, log.join('\n'));
    expect(timed.at(-1)!.dropped! - timed.at(-1)!.at).toBe(721);
  });

  it('leaves a phrase that is not in the log without a time', () => {
    const [phrase] = excerpts.nvdaCancelled.phrases;
    const later = { ...phrase!, at: phrase!.at + 3_600_000 };
    timeNvda([later], excerpts.nvdaCancelled.log.join('\n'));
    expect(inTranscript({ phrases: [later], started: 0, until: Infinity })[0]).not.toHaveProperty(
      'cut'
    );
  });
});

describe('the verdict', () => {
  it('keeps the words that were spoken before the cut', () => {
    const text = 'Move task web dialog with 2 items';
    expect(audible({ cut: 281, text })).toBe('Move');
    expect(audible({ cut: 1500, text })).toBe('Move task web dialog with 2');
    expect(audible({ cut: null, text })).toBe(text);
  });

  it('says in the notes that another attempt was cut off', () => {
    const [before, after] = [heardIn('before'), heardIn('after')];
    for (const attempts of [
      [before, after],
      [after, before],
    ]) {
      const { kinds, notes } = judge('dialog', OPENING, attempts);
      expect(kinds).toEqual([]);
      expect(notes).toMatch(/Cut off on another attempt: .*attempt [12] of 2/);
    }
  });

  it('does not take a transcript without times for a pass', () => {
    const texts = heardIn('after').map(({ text }) => text);
    expect(judge('dialog', OPENING, [texts]).kinds).toEqual(['untimed']);
    expect(judge('dialog', OPENING, [['report']]).kinds).toEqual(['speech']);
  });

  it('counts a cut-off phrase against "once" and "never", and never for them', () => {
    const said = (...times: (number | null)[]) =>
      times.map((cut, at) => ({ at, cut, text: 'Changes saved.' }));
    expect(judge('toast', TOAST, [said(null)]).kinds).toEqual([]);
    expect(judge('toast', TOAST, [said(5)]).kinds).toEqual(['speech']);
    expect(judge('toast', TOAST, [said(5, null)]).kinds).toEqual(['speech']);
    const again = [{ at: 0, cut: 5, text: 'No matches' }];
    expect(judge('empty-state', RERENDER, [again]).kinds).toEqual(['speech']);
  });

  it('does not ask one reader for a message it leaves out of plain text too', () => {
    const title = 'a written error state that was in the page is heard once when its script runs';
    const silent = (reader: string) =>
      evaluateSection({
        reader,
        section: 'error-state',
        steps: [{ actions: [{ action: ['press', 'Enter'], heard: [] }], dom: true, title }],
      }).flatMap(({ problems }) => problems.filter(({ step }) => step === title));
    expect(silent('voiceover')).toEqual([]);
    expect(silent('nvda')).toHaveLength(1);
  });

  it('applies to each Tab stop and to each line that is read', () => {
    const transcript = (cut: number | null) => {
      const phrase = (text: string) => [{ at: 0, cut, text }];
      return {
        reader: 'voiceover',
        section: 'item',
        steps: [
          {
            actions: [
              {
                action: ['read'],
                lines: [
                  'Maya Okafor',
                  'Owns the release checklist',
                  'Edit button',
                  'Annual calibration summary for the northern facility heading level 4',
                  'Weekly reconciliation of the regional accounts heading level 4',
                  'Sent to the finance team every Friday',
                  'Open the report link',
                ].map(phrase),
              },
            ],
            title: 'title, description and actions are read in order',
          },
          {
            actions: [
              {
                action: ['tour'],
                stops: [
                  ['Edit', 'button'],
                  ['Open', 'button'],
                  ['Open the report', 'link'],
                ].map(([name, role]) => ({
                  active: { name },
                  heard: phrase(`${name} ${role}`),
                })),
              },
            ],
            title: 'Tab reaches the actions',
          },
        ],
      };
    };
    const results = (cut: number | null) =>
      evaluateSection(transcript(cut))
        .filter(({ result }) => result !== 'not-applicable')
        .map(({ result }) => result);
    expect(results(null)).toEqual(['pass', 'pass']);
    expect(results(20)).toEqual(['fail', 'fail']);
  });
});
