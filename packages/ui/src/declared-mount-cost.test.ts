// What mounting one declared element costs, counted and not timed: DOM nodes in the tag, observers,
// listeners the element adds, and attribute writes. A page can hold a thousand buttons, so a count
// that grows here is a decision, not a detail.
import './test-setup.js';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { defineButton } from './button.js';
import { defineCheckbox } from './checkbox.js';
import { taskEnd } from './declared.test.support.js';
import { defineSlider } from './slider.js';
import { defineDatePicker } from './date-picker.js';
import { defineInput } from './input.js';
import { defineSwitch } from './switch.js';

// The development check for a missing stylesheet (SB415) runs once per page and adds a probe element, at a time
// that can fall into any count. It is no cost of an element.
vi.mock('./stylesheet-check-gate.js', () => ({ stylesheetCheck: undefined }));

const ELEMENTS = 100;

beforeAll(() => {
  defineButton();
  defineCheckbox();
  defineDatePicker();
  defineInput();
  defineSlider();
  defineSwitch();
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** Per-element counts of mounting `markup`. The first element is left out: it pays for the template. */
async function costOf(markup: string): Promise<Record<string, number>> {
  document.body.innerHTML = markup;
  await taskEnd();
  const container = document.createElement('div');
  const spies = {
    attributeWrites: vi.spyOn(Element.prototype, 'setAttribute'),
    internals: vi.spyOn(HTMLElement.prototype, 'attachInternals'),
    listeners: vi.spyOn(EventTarget.prototype, 'addEventListener'),
    observers: vi.spyOn(MutationObserver.prototype, 'observe'),
  };
  container.innerHTML = markup.repeat(ELEMENTS);
  document.body.append(container);
  await taskEnd();
  const counts = Object.fromEntries(
    Object.entries(spies).map(([name, spy]) => [name, spy.mock.calls.length / ELEMENTS])
  );
  vi.restoreAllMocks();
  return { ...counts, elements: container.querySelectorAll('*').length / ELEMENTS };
}

it.each([
  [
    'an authored button',
    '<sb-button tone="info"><button>Save</button></sb-button>',
    { attributeWrites: 2, elements: 2, internals: 0, listeners: 2, observers: 1 },
  ],
  [
    'a rendered button',
    '<sb-button tone="info" label="Save"></sb-button>',
    { attributeWrites: 3, elements: 2, internals: 0, listeners: 2, observers: 1 },
  ],
  [
    'an authored switch',
    '<sb-switch><label>A <input type="checkbox"></label></sb-switch>',
    { attributeWrites: 4, elements: 3, internals: 1, listeners: 1, observers: 1 },
  ],
  [
    'a rendered switch',
    '<sb-switch name="a" label="Alerts"></sb-switch>',
    { attributeWrites: 10, elements: 4, internals: 1, listeners: 3, observers: 1 },
  ],
  [
    'an authored checkbox',
    '<sb-checkbox><label>A <input type="checkbox"></label></sb-checkbox>',
    { attributeWrites: 3, elements: 3, internals: 1, listeners: 1, observers: 1 },
  ],
  [
    'a rendered checkbox',
    '<sb-checkbox name="a" label="Terms"></sb-checkbox>',
    { attributeWrites: 9, elements: 3, internals: 1, listeners: 3, observers: 1 },
  ],
  [
    'an authored text field',
    '<sb-input hint="Help"><label>A <input></label></sb-input>',
    { attributeWrites: 5, elements: 4, internals: 1, listeners: 1, observers: 1 },
  ],
  [
    'a rendered text field',
    '<sb-input name="a" label="Name" hint="Help"></sb-input>',
    { attributeWrites: 9, elements: 5, internals: 1, listeners: 5, observers: 1 },
  ],
  [
    'a slider',
    '<sb-slider name="a" label="Level"></sb-slider>',
    { attributeWrites: 13, elements: 5, internals: 1, listeners: 9, observers: 1 },
  ],
  [
    'a date picker',
    '<sb-date-picker name="a" label="Due"></sb-date-picker>',
    { attributeWrites: 12, elements: 6, internals: 1, listeners: 5, observers: 0 },
  ],
])('mounts %s', async (_name, markup, expected) => {
  expect(await costOf(markup)).toEqual(expected);
});
