// scripts/statebloom-guards/component-contract.mjs: each rule fails on a planted violation and passes
// without it. The guard itself runs on this repository in `check:component-contract`.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  contractProblems,
  driftProblems,
  firedEvents,
  htmlElementMembers,
  pageProblems,
  validatedAttributes,
  writtenAttributes,
} from './component-contract.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(resolve(ROOT, file), 'utf8');
const data = () => JSON.parse(read('scripts/component-contract.json'));
const adr = read('adrs/0041-component-contract.md');
const htmlMembers = await htmlElementMembers();

/** The vocabulary with a table of one element and no exception. */
const contract = () => ({
  ...data(),
  anyValue: [],
  exceptions: [],
  elements: { 'sb-thing': { attributes: ['heading', 'open'], events: ['thing-close'] } },
});

const attribute = (name: string, type = 'string', rest: object = {}) => ({
  name,
  type: { text: type },
  ...rest,
});
const property = (name: string, type = 'string', rest: object = {}) => ({
  kind: 'field',
  name,
  type: { text: type },
  ...rest,
});

interface Entry {
  default?: string;
  kind?: string;
  name: string;
  type?: { text: string };
}
interface Element {
  attributes: Entry[];
  events: Entry[];
  members: Entry[];
  tagName: string;
}

/** A compound element that keeps every rule. */
const part = (): Element => ({
  tagName: 'sb-part',
  attributes: [attribute('value'), attribute('disabled', 'boolean')],
  members: [property('value'), property('disabled', 'boolean')],
  events: [{ name: 'part-toggle' }],
});

/** An element of the table that keeps every rule. */
const thing = (): Element => ({
  tagName: 'sb-thing',
  attributes: [attribute('heading'), attribute('open', 'boolean'), attribute('test-id')],
  members: [property('heading'), property('open', 'boolean'), property('testId')],
  events: [{ name: 'thing-close' }],
});

const problemsOf = (
  change: {
    exceptions?: object[];
    fired?: string[];
    part?: (element: Element) => void;
    thing?: (element: Element) => void;
    validated?: string[];
    written?: string[];
  } = {}
): string[] => {
  const one = part();
  const two = thing();
  change.part?.(one);
  change.thing?.(two);
  return contractProblems({
    contract: { ...contract(), exceptions: change.exceptions ?? [] },
    htmlMembers,
    modules: [
      {
        path: 'part.ts',
        declarations: [one],
        fired: new Set(change.fired ?? ['part-toggle']),
        validated: new Set(change.validated ?? ['value']),
        written: new Set(change.written ?? ['disabled']),
      },
      { path: 'thing.ts', declarations: [two], fired: new Set(['thing-close']) },
    ],
  });
};

describe('component-contract rules', () => {
  it('passes elements that keep the contract', () => {
    expect(problemsOf()).toEqual([]);
  });

  const failing: ReadonlyArray<readonly [string, Parameters<typeof problemsOf>[0], RegExp]> = [
    [
      'an element with no attributes',
      { part: (e) => (e.attributes = []) },
      /<sb-part> \[attributes\]/,
    ],
    [
      'an event the source fires and the manifest lacks',
      { fired: ['part-toggle', 'part-open'] },
      /\[events\] part\.ts fires `part-open`/,
    ],
    [
      'a declared event the source never fires',
      { fired: [] },
      /\[events\] the manifest declares `part-toggle`/,
    ],
    [
      'an `on…` property',
      { part: (e) => e.members.push(property('onPick')) },
      /\[on-property\].*`onPick`/,
    ],
    [
      'a member of HTMLElement with another meaning',
      { part: (e) => e.members.push(property('popover')) },
      /\[html-member\].*`popover`/,
    ],
    [
      'a global attribute with another meaning',
      { part: (e) => e.attributes.push(attribute('title')) },
      /\[html-member\].*`title`/,
    ],
    [
      'a boolean that is on by default',
      {
        part: (e) => e.members.push(property('closable', 'boolean', { default: 'true' })),
      },
      /\[boolean-default\].*`closable`/,
    ],
    [
      'an attribute written that HTML does not reflect',
      { written: ['value'] },
      /<sb-part> \[reflects\].*`value`/,
    ],
    [
      'an attribute whose invalid value goes unreported',
      { validated: [] },
      /<sb-part> \[invalid-value\].*`value`/,
    ],
    [
      'an attribute without a property',
      { part: (e) => e.attributes.push(attribute('placement')) },
      /\[property\].*`placement`/,
    ],
    [
      'a retired name',
      { part: (e) => e.members.push(property('controlled', 'boolean')) },
      /\[vocabulary\].*`controlled`/,
    ],
    [
      'an attribute that is not kebab-case',
      { part: (e) => e.attributes.push(attribute('maxCount')) },
      /\[vocabulary\].*`maxCount`.*kebab-case/,
    ],
    [
      'an event without a hyphen',
      { part: (e) => e.events.push({ name: 'picked' }), fired: ['part-toggle', 'picked'] },
      /\[vocabulary\] fires `picked`/,
    ],
    [
      "a name the element's row does not list",
      { thing: (e) => e.members.push(property('selected')) },
      /<sb-thing> \[vocabulary\] has the property `selected`/,
    ],
    [
      "a name of the element's row that it lacks",
      { thing: (e) => e.attributes.shift() },
      /<sb-thing> \[vocabulary\] lacks the attribute `heading`/,
    ],
    [
      'an exception that matches nothing',
      { exceptions: [{ element: 'sb-part', rule: 'attributes', reason: 'A part.' }] },
      /exception for <sb-part> \[attributes\] matches nothing/,
    ],
  ];

  it.each(failing)('fails %s', (_what, change, message) => {
    expect(problemsOf(change)).toContainEqual(expect.stringMatching(message));
  });

  it('takes an exception that gives its reason', () => {
    const exceptions = [{ element: 'sb-part', rule: 'attributes', reason: 'A part.' }];
    expect(problemsOf({ exceptions, part: (e) => (e.attributes = []) })).toEqual([]);
  });

  it('reads the attributes a module writes and those it validates', () => {
    const code = `
      // this.setAttribute('not-this', '')
      reflectAttribute(this, 'a', next); this.toggleAttribute('b', on); item.setAttribute('c', '');
      const props = { largeStep: { validate: (n) => { return n > 0; }, reflect: true } };
      choiceValue(
        this,
        'd', value, CHOICES, 'x'); numberValue(host, 'e', value, 1);
    `;
    expect([...writtenAttributes(code)].sort()).toEqual(['a', 'b', 'large-step']);
    expect([...validatedAttributes(code)].sort()).toEqual(['d', 'e']);
  });

  it('reads the events a module fires, and none from its comments', () => {
    const code = `
      // this.emit('not-this')
      this.emit('a-b'); host.emit('c-d', detail); reportChoice(this);
      new CustomEvent<Detail<string>>('e-f', {});
    `;
    expect([...firedEvents(code)].sort()).toEqual(['a-b', 'c-d', 'change', 'e-f', 'input']);
  });
});

describe('the vocabulary and the ADR', () => {
  it('are the same', () => {
    expect(driftProblems(data(), adr)).toEqual([]);
  });

  it('fail when a table gains a name the data lacks', () => {
    const changed = adr.replace('`alt`, `src`, `initials`', '`alt`, `src`, `initials`, `ring`');
    expect(driftProblems(data(), changed)).toContainEqual(
      expect.stringContaining('the attributes of sb-avatar')
    );
  });

  it('fail when the data lists an event the ADR does not', () => {
    const changed = data();
    changed.elements['sb-pagination'].events.push('page-leave');
    expect(driftProblems(changed, adr)).toContainEqual(
      expect.stringContaining('the events of sb-pagination')
    );
  });

  it('will not read a cell that says something new', () => {
    const changed = adr.replace('`alt`, `src`, `initials`', 'whatever `alt` takes');
    expect(() => driftProblems(data(), changed)).toThrow(/cannot read/);
  });
});

describe('the conformance page', () => {
  const page = (change: { html?: string; properties?: object; rows?: object[] } = {}) =>
    pageProblems({
      contract: { elements: { 'sb-thing': { authored: true, properties: ['items'] } } },
      tags: new Set(['sb-thing']),
      html:
        change.html ??
        '<section id="sb-thing:attributes"><sb-thing></sb-thing></section>' +
          '<section id="sb-thing:authored"><sb-thing><input></sb-thing></section>',
      rows: change.rows ?? [
        { tag: 'sb-thing', form: 'attributes' },
        { tag: 'sb-thing', form: 'authored' },
      ],
      properties: change.properties ?? { 'sb-thing:attributes': { items: [] } },
    });

  it('passes with a row and markup for each form', () => {
    expect(page()).toEqual([]);
  });

  it('fails an element without a row for one of its forms', () => {
    expect(page({ rows: [{ tag: 'sb-thing', form: 'attributes' }] })).toContainEqual(
      expect.stringContaining('no conformance row for its authored form')
    );
  });

  it('fails a row without the element in its section', () => {
    expect(page({ html: '<section id="sb-thing:attributes"></section>' })).toContainEqual(
      expect.stringContaining('<section id="sb-thing:attributes">')
    );
  });

  it('fails a property set by script that HTML can set', () => {
    expect(page({ properties: { 'sb-thing:attributes': { label: 'x' } } })).toContainEqual(
      expect.stringContaining('sets `label` on <sb-thing>')
    );
  });
});
