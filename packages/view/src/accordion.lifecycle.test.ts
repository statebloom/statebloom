// Lifecycle coverage for the Accordion: re-insertion keeps user state, and a re-keyed item re-syncs
// trigger, panel and item.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AccordionElement,
  AccordionItemElement,
  AccordionPanelElement,
  AccordionTriggerElement,
  defineAccordion,
} from './accordion.js';
import type { CompoundHostElement } from './compound-host-element.js';

beforeAll(() => {
  defineAccordion('zy');
});
afterEach(() => document.body.replaceChildren());

const item = (value: string, open = false): string =>
  `<zy-accordion-item value="${value}"${open ? ' open' : ''}><zy-accordion-trigger>${value}</zy-accordion-trigger><zy-accordion-panel>${value}</zy-accordion-panel></zy-accordion-item>`;

function mount(attrs: Record<string, string>): AccordionElement {
  const el = document.createElement('zy-accordion') as AccordionElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.innerHTML = item('a') + item('b');
  document.body.append(el);
  return el;
}

describe('re-insertion', () => {
  it('keeps a panel the user collapsed', () => {
    const el = mount({ collapsible: '', value: 'a' });
    const trigger = el.querySelector<HTMLElement>('zy-accordion-trigger')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('true'); // first connect
    trigger.click();
    expect(el.value).toBe('');

    const other = document.createElement('div');
    document.body.append(other);
    other.append(el);

    expect(el.value).toBe('');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('a later setAttribute still wins', () => {
    const el = mount({ collapsible: '', value: 'a' });
    el.querySelector<HTMLElement>('zy-accordion-trigger')!.click();
    el.setAttribute('value', 'b');
    expect(el.value).toBe('b');
  });
});

describe('an accordion item whose `value` attribute changes', () => {
  it('re-syncs trigger, panel and item open state ', () => {
    const el = mount({ value: 'a' });
    const items = [...el.querySelectorAll<CompoundHostElement>('zy-accordion-item')];
    const panels = [...el.querySelectorAll<CompoundHostElement>('zy-accordion-panel')];
    const triggers = [...el.querySelectorAll<CompoundHostElement>('zy-accordion-trigger')];
    expect(panels[0]!.hasAttribute('hidden')).toBe(false);
    expect(items[0]!.hasCustomState('open')).toBe(true);

    items[0]!.setAttribute('value', 'c');
    items[1]!.setAttribute('value', 'a');

    expect(triggers[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(panels[0]!.hasAttribute('hidden')).toBe(true);
    expect(triggers[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(panels[1]!.hasAttribute('hidden')).toBe(false);
    expect(triggers[1]!.hasCustomState('open')).toBe(true);
    expect(panels[1]!.hasCustomState('open')).toBe(true);
    expect(items[1]!.hasCustomState('open')).toBe(true);
    expect(triggers[0]!.hasCustomState('open')).toBe(false);
    expect(panels[0]!.hasCustomState('open')).toBe(false);
    expect(items[0]!.hasCustomState('open')).toBe(false);
  });
});

// A property set on the tag before its definition exists is an own data property that would shadow
// the prototype accessor after the in-place upgrade. One constructor can back only one tag and the
// `zy-*` tags are already defined, so each case registers fresh subclasses under a fresh prefix, in
// `defineAccordion`'s order.
describe('a property assigned before the tag is defined', () => {
  let prefixCount = 0;
  const freshPrefix = (): string => `zy-upgrade-${(prefixCount += 1)}`;
  function defineFresh(prefix: string): void {
    customElements.define(`${prefix}-accordion`, class extends AccordionElement {});
    customElements.define(`${prefix}-accordion-item`, class extends AccordionItemElement {});
    customElements.define(`${prefix}-accordion-trigger`, class extends AccordionTriggerElement {});
    customElements.define(`${prefix}-accordion-panel`, class extends AccordionPanelElement {});
  }
  const expanded = (el: HTMLElement, prefix: string): Array<string | null> =>
    [...el.querySelectorAll(`${prefix}-accordion-trigger`)].map((t) =>
      t.getAttribute('aria-expanded')
    );

  // Narrow cast at the upgrade boundary: the element is a plain `HTMLElement` until `define`.
  function create(prefix: string, attrs: Record<string, string>): AccordionElement {
    const el = document.createElement(`${prefix}-accordion`) as AccordionElement;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.innerHTML = ['a', 'b']
      .map(
        (value) =>
          `<${prefix}-accordion-item value="${value}"><${prefix}-accordion-trigger>${value}</${prefix}-accordion-trigger><${prefix}-accordion-panel>${value}</${prefix}-accordion-panel></${prefix}-accordion-item>`
      )
      .join('');
    return el;
  }

  it('a property assigned before the tag is defined takes effect after upgrade and later assignments still work (`value`)', () => {
    const prefix = freshPrefix();
    const el = create(prefix, { collapsible: '', value: 'a' });
    document.body.append(el);
    const onChange = vi.fn();
    el.addEventListener('open-change', onChange);
    el.value = 'b';

    defineFresh(prefix); // upgrades `el` in place

    expect(Object.hasOwn(el, 'value')).toBe(false);
    expect(el.value).toBe('b'); // wins over the `value` attribute
    expect(expanded(el, prefix)).toEqual(['false', 'true']);
    el.value = 'a';
    expect(expanded(el, prefix)).toEqual(['true', 'false']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a property assigned before the tag is defined takes effect after upgrade and later assignments still work (`values`)', () => {
    const prefix = freshPrefix();
    const el = create(prefix, { multiple: '', value: 'a' });
    document.body.append(el);
    const onChange = vi.fn();
    el.addEventListener('open-change', onChange);
    el.values = ['a', 'b'];

    defineFresh(prefix);

    expect(Object.hasOwn(el, 'values')).toBe(false);
    expect(el.values).toEqual(['a', 'b']);
    expect(expanded(el, prefix)).toEqual(['true', 'true']);
    el.values = ['b'];
    expect(expanded(el, prefix)).toEqual(['false', 'true']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('an accordion upgraded while detached takes the property on its first connect', () => {
    const prefix = freshPrefix();
    const el = create(prefix, { value: 'a' });
    el.value = 'b';
    defineFresh(prefix);
    customElements.upgrade(el);

    document.body.append(el);

    expect(Object.hasOwn(el, 'value')).toBe(false);
    expect(expanded(el, prefix)).toEqual(['false', 'true']);
    el.value = 'a';
    expect(expanded(el, prefix)).toEqual(['true', 'false']);
  });
});

describe('an item written `open`', () => {
  function write(attrs: string, open: readonly string[]): AccordionElement {
    const items = ['a', 'b'].map((value) => item(value, open.includes(value))).join('');
    document.body.innerHTML = `<zy-accordion ${attrs}>${items}</zy-accordion>`;
    return document.querySelector<AccordionElement>('zy-accordion')!;
  }

  it('starts open, without an `open-change` event', () => {
    const onChange = vi.fn();
    document.addEventListener('open-change', onChange);
    const el = write('', ['b']);
    document.removeEventListener('open-change', onChange);
    expect(el.value).toBe('b');
    expect(el.querySelectorAll('zy-accordion-panel')[1]!.hasAttribute('hidden')).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('loses to a `value` on the accordion, an empty one too', () => {
    expect(write('value="a"', ['b']).values).toEqual(['a']);
    expect(write('value=""', ['b']).values).toEqual([]);
  });

  it('is the first of several in a single accordion, and each of them in a `multiple` one', () => {
    expect(write('', ['a', 'b']).values).toEqual(['a']);
    expect(write('multiple', ['a', 'b']).values).toEqual(['a', 'b']);
  });

  it('stays closed after the user closed it and the accordion moved', () => {
    const el = write('collapsible', ['a']);
    el.querySelector<HTMLElement>('zy-accordion-trigger')!.click();
    const other = document.createElement('div');
    document.body.append(other);
    other.append(el);
    expect(el.value).toBe('');
  });
});

describe('`defaultOpen`', () => {
  it('opens the item when set before the accordion joins the document', () => {
    const el = document.createElement('zy-accordion') as AccordionElement;
    el.innerHTML = item('a') + item('b');
    (el.children[1] as AccordionItemElement).defaultOpen = true;
    document.body.append(el);
    expect(el.value).toBe('b');
  });
});
