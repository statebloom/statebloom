// A copy of an upgraded element, made with `cloneNode(true)` or from its `innerHTML`, carries the ARIA
// the original wrote. It reports its own state, and an attribute of the author stays the author's.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { type AccordionElement, defineAccordion } from './accordion.js';
import { defineRadioGroup, type RadioGroupElement } from './radio-group.js';
import { defineToggleGroup } from './toggle-group.js';

beforeAll(() => {
  defineAccordion('sb');
  defineRadioGroup('sb');
  defineToggleGroup('sb');
});
afterEach(() => document.body.replaceChildren());

const COPIES: Record<string, (original: HTMLElement) => HTMLElement> = {
  'cloneNode(true)': (original) => original.cloneNode(true) as HTMLElement,
  'an innerHTML round trip': (original) => {
    const holder = document.createElement('div');
    holder.innerHTML = original.outerHTML;
    return holder.firstElementChild as HTMLElement;
  },
};

/** Render `markup`, let `change` alter it, and put a copy in the place of the original. */
function copyOf<E extends HTMLElement>(
  how: string,
  markup: string,
  change?: (original: E) => void
): E {
  document.body.innerHTML = markup;
  const original = document.body.firstElementChild as E;
  change?.(original);
  const copy = COPIES[how]!(original) as E;
  original.replaceWith(copy);
  return copy;
}

const read = (root: ParentNode, selector: string, attribute: string): (string | null)[] =>
  [...root.querySelectorAll(selector)].map((el) => el.getAttribute(attribute));

const RADIOS = `<sb-radio-group aria-label="Plan" value="a">
  <sb-radio value="a">A</sb-radio><sb-radio value="b">B</sb-radio></sb-radio-group>`;
const TOGGLES = `<sb-toggle-group aria-label="Align">
  <sb-toggle value="l">Left</sb-toggle><sb-toggle value="r">Right</sb-toggle></sb-toggle-group>`;
const SECTIONS = `<sb-accordion value="a">
  <sb-accordion-item value="a"><sb-accordion-trigger>A</sb-accordion-trigger>
    <sb-accordion-panel>One</sb-accordion-panel></sb-accordion-item>
  <sb-accordion-item value="b"><sb-accordion-trigger>B</sb-accordion-trigger>
    <sb-accordion-panel>Two</sb-accordion-panel></sb-accordion-item></sb-accordion>`;

describe.each(Object.keys(COPIES))('%s', (how) => {
  it('a radio group reports the radio chosen in the copy, and its own disabled state', async () => {
    const copy = copyOf<RadioGroupElement>(how, RADIOS);
    await userEvent.click(copy.querySelectorAll('sb-radio')[1]!);
    expect(copy.value).toBe('b');
    expect(read(copy, 'sb-radio', 'aria-checked')).toEqual(['false', 'true']);
    expect(page.getByRole('radio', { checked: true }).elements()).toEqual([
      copy.querySelectorAll('sb-radio')[1],
    ]);
    copy.disabled = true;
    expect(read(copy, 'sb-radio', 'aria-disabled')).toEqual(['true', 'true']);
  });

  it('a toggle group reports a toggle disabled in the copy', () => {
    const copy = copyOf(how, TOGGLES);
    copy.querySelector('sb-toggle')!.setAttribute('disabled', '');
    expect(read(copy, 'sb-toggle', 'aria-disabled')).toEqual(['true', 'false']);
    copy.setAttribute('orientation', 'vertical');
    expect(copy.getAttribute('aria-orientation')).toBe('vertical');
  });

  it('an accordion reports the section opened in the copy', async () => {
    const copy = copyOf<AccordionElement>(how, SECTIONS);
    await userEvent.click(copy.querySelectorAll('sb-accordion-trigger')[1]!);
    expect(read(copy, 'sb-accordion-trigger', 'aria-expanded')).toEqual(['false', 'true']);
    expect(read(copy, 'sb-accordion-trigger', 'aria-disabled')).toEqual(['false', 'true']);
    const open = page.getByRole('region').elements();
    expect(open).toEqual([copy.querySelectorAll('sb-accordion-panel')[1]]);
  });

  it('a copy of a copy still tells its own values', () => {
    const copy = COPIES[how]!(copyOf<RadioGroupElement>(how, RADIOS)) as RadioGroupElement;
    document.body.replaceChildren(copy);
    copy.value = 'b';
    expect(read(copy, 'sb-radio', 'aria-checked')).toEqual(['false', 'true']);
  });

  it('an attribute authored before the first sync stays, on the original and on the copy', () => {
    const copy = copyOf<RadioGroupElement>(
      how,
      RADIOS.replace(
        '<sb-radio value="b"',
        '<sb-radio aria-checked="mixed" role="option" value="b"'
      ),
      (original) => {
        original.value = 'b';
        expect(read(original, 'sb-radio', 'aria-checked')).toEqual(['false', 'mixed']);
      }
    );
    copy.value = 'a';
    copy.value = 'b';
    expect(read(copy, 'sb-radio', 'aria-checked')).toEqual(['false', 'mixed']);
    expect(read(copy, 'sb-radio', 'role')).toEqual(['radio', 'option']);
  });

  it('an attribute the author overwrote later stays, on the original and on the copy', () => {
    const copy = copyOf<RadioGroupElement>(how, RADIOS, (original) => {
      original.querySelector('sb-radio')!.setAttribute('aria-disabled', 'true');
      original.value = 'b';
      expect(read(original, 'sb-radio', 'aria-disabled')).toEqual(['true', 'false']);
    });
    copy.disabled = true;
    copy.disabled = false;
    expect(read(copy, 'sb-radio', 'aria-disabled')).toEqual(['true', 'false']);
    expect(read(copy, 'sb-radio', 'aria-checked')).toEqual(['true', 'false']);
  });

  it('an attribute the author overwrote and copied before any sync stays', () => {
    const copy = copyOf<RadioGroupElement>(how, RADIOS, (original) => {
      original.querySelector('sb-radio')!.setAttribute('aria-checked', 'mixed');
    });
    copy.value = 'b';
    expect(read(copy, 'sb-radio', 'aria-checked')).toEqual(['mixed', 'true']);
  });
});

describe('an element refreshed in place', () => {
  /** What a DOM morph does: make the attributes of `el` those of `markup`, and leave the element. */
  function refresh(el: Element, markup: string): void {
    const holder = document.createElement('template');
    holder.innerHTML = markup;
    const next = holder.content.firstElementChild!;
    for (const name of el.getAttributeNames())
      if (!next.hasAttribute(name)) el.removeAttribute(name);
    for (const { name, value } of next.attributes) el.setAttribute(name, value);
  }

  it('from server markup without the written attributes writes them again', () => {
    document.body.innerHTML = RADIOS;
    const group = document.body.firstElementChild as RadioGroupElement;
    const [first, second] = [...group.querySelectorAll('sb-radio')];
    refresh(second!, '<sb-radio value="b"></sb-radio>');
    group.value = 'b';
    expect([first, second].map((el) => el!.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
    ]);
    const copy = group.cloneNode(true) as RadioGroupElement;
    group.replaceWith(copy);
    copy.value = 'a';
    expect(read(copy, 'sb-radio', 'aria-checked')).toEqual(['true', 'false']);
  });

  it('from a snapshot of an earlier state follows the state of the element', () => {
    document.body.innerHTML = RADIOS;
    const group = document.body.firstElementChild as RadioGroupElement;
    const second = group.querySelectorAll('sb-radio')[1]!;
    const snapshot = second.outerHTML;
    group.value = 'b';
    refresh(second, snapshot);
    group.value = 'a';
    group.value = 'b';
    expect(read(group, 'sb-radio', 'aria-checked')).toEqual(['false', 'true']);
  });
});
