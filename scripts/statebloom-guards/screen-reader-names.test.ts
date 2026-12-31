// A control named after a state or a type ("Off", "Password"): its name is no evidence of the state.
// The phrases that pass are the ones recorded screen reader runs hold.
import { expect, it } from 'vitest';
import { evaluateSection } from '../screen-reader/evaluate.mjs';

const phrase = (text: string) => ({ at: 0, cut: null, text });

/** The problems of one step, which heard `action`. */
function problemsOf(reader: string, section: string, title: string, action: object): string[] {
  const steps = [{ actions: [action], title }];
  return evaluateSection({ reader, section, steps })
    .flatMap(({ problems }) => problems)
    .filter((problem) => 'step' in problem && problem.step === title)
    .map(({ text }) => text);
}

const SWITCHES = 'Tab reads each switch with its state';
const CHECKBOXES = 'Tab reads each checkbox with its state';
const FIELDS = 'Tab reads each field with label, type, hint and state';

it.each([
  ['nvda', 'switch', SWITCHES, 'Off', 'clickable Off switch off', 'Off switch on'],
  ['nvda', 'switch', SWITCHES, 'On', 'clickable On switch on', 'On switch off'],
  ['voiceover', 'switch', SWITCHES, 'Off', 'Off off switch Switch region', 'Off on switch'],
  ['voiceover', 'switch', SWITCHES, 'On', 'On on switch', 'On off switch'],
  [
    'nvda',
    'checkbox',
    CHECKBOXES,
    'Unchecked',
    'main landmark Checkbox region clickable Unchecked check box not checked',
    'Unchecked check box checked',
  ],
  [
    'voiceover',
    'checkbox',
    CHECKBOXES,
    'Unchecked',
    'Unchecked unchecked checkbox Checkbox region',
    'Unchecked checked checkbox Checkbox region',
  ],
  [
    'nvda',
    'input',
    FIELDS,
    'Password',
    'Password edit protected Use at least 12 characters. blank',
    'Password edit Use at least 12 characters. blank',
  ],
  [
    'voiceover',
    'input',
    FIELDS,
    'Password',
    'Password Use at least 12 characters., secure text field with autofill menu',
    'Password Use at least 12 characters., edit text',
  ],
])('%s, %s: "%s" stop "%s" needs its state besides its name', (...row) => {
  const [reader, section, title, name, right, wrong] = row;
  const about = (text: string) =>
    problemsOf(reader, section, title, {
      action: ['tour'],
      stops: [{ active: { name }, heard: [phrase(text)] }],
    }).filter((problem) => problem.startsWith(`on "${name}"`));
  expect(about(right)).toEqual([]);
  expect(about(wrong)).toHaveLength(1);
});

it.each([
  ['nvda', ['clickable Disabled, checked', 'check box unavailable checked']],
  ['voiceover', ['Disabled, checked', 'Disabled, checked dimmed checked checkbox']],
])('%s: the disabled checkbox needs its state besides its name and its label', (reader, right) => {
  const read = (lines: string[]) =>
    problemsOf(reader, 'checkbox', 'a disabled checkbox is read as unavailable', {
      action: ['read'],
      lines: lines.map((text) => [phrase(text)]),
    });
  const opposite = reader === 'nvda' ? 'not checked' : 'unchecked';
  const wrong = right.with(1, right[1]!.replace(/(?<!, )\bchecked/, opposite));
  expect(read(right)).toEqual([]);
  expect(read(wrong)).toHaveLength(1);
});

it('leaves a gap of one browser out of the verdict and names it for that browser alone', () => {
  const title = 'Escape returns to the button';
  const overlay = (browser: string) => {
    const heard = [phrase('Share button expanded opens dialog')];
    const steps = [{ actions: [{ action: ['escape'], heard }], dom: true, title }];
    const environment = { browser: { name: browser } };
    const entry = evaluateSection({ environment, reader: 'nvda', section: 'popover', steps }).find(
      ({ check }) => check === 'sr-overlay'
    )!;
    const missed = entry.problems.some((problem) => 'step' in problem && problem.step === title);
    return { missed, named: entry.notes.includes('approved gap') };
  };
  expect(overlay('Firefox')).toEqual({ missed: false, named: true });
  expect(overlay('Chrome')).toEqual({ missed: true, named: false });
});

it('takes the name of the focused control where the step hears only a state', () => {
  const clear = (text: string) =>
    problemsOf('voiceover', 'checkbox', 'Space clears it again', {
      action: ['press', 'Space'],
      active: { name: 'Unchecked' },
      heard: [phrase(text)],
    });
  expect(clear('unchecked Unchecked checkbox')).toEqual([]);
  expect(clear('checked Unchecked checkbox')).toHaveLength(1);
});
