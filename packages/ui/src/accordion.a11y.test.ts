// Integration coverage: mounts the unmodified Accordion parts from `@statebloom/view` with the
// `accordion.ts` class functions applied through `class`, and checks that the composition leaves
// the primitive's roles, ARIA, custom states and keyboard untouched while carrying the styled
// look. The module is styling only (see `accordion.ts`'s file header);
// `packages/view/src/accordion.a11y.test.ts` covers the primitive itself.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  defineAccordion,
  type AccordionElement,
  type CompoundHostElement,
} from '@statebloom/view/primitives';
import {
  accordionClass,
  accordionHeadingClass,
  accordionItemClass,
  accordionPanelClass,
  accordionTriggerClass,
} from './accordion.js';

beforeAll(() => {
  // Distinct prefix from the view package's own 'sb' registration.
  defineAccordion('sb-styled');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Item {
  readonly disabled?: boolean;
  readonly label: string;
  readonly value: string;
}

const ITEMS: readonly Item[] = [
  { label: 'Shipping', value: 'shipping' },
  { label: 'Returns', value: 'returns' },
  { disabled: true, label: 'Warranty', value: 'warranty' },
];

function mount(attributes: Readonly<Record<string, string>> = {}, styled = true): AccordionElement {
  const root = document.createElement('sb-styled-accordion') as AccordionElement;
  if (styled) root.className = accordionClass();
  for (const [name, value] of Object.entries(attributes)) root.setAttribute(name, value);
  for (const entry of ITEMS) {
    const item = document.createElement('sb-styled-accordion-item');
    if (styled) item.className = accordionItemClass();
    item.setAttribute('value', entry.value);
    if (entry.disabled) item.setAttribute('disabled', '');
    const heading = document.createElement('h3');
    if (styled) heading.className = accordionHeadingClass();
    const trigger = document.createElement('sb-styled-accordion-trigger');
    if (styled) trigger.className = accordionTriggerClass();
    trigger.textContent = entry.label;
    heading.append(trigger);
    const panel = document.createElement('sb-styled-accordion-panel');
    if (styled) panel.className = accordionPanelClass();
    panel.textContent = `${entry.label} details.`;
    item.append(heading, panel);
    root.append(item);
  }
  document.body.append(root);
  return root;
}

const triggersOf = (root: HTMLElement): CompoundHostElement[] =>
  Array.from(root.querySelectorAll<CompoundHostElement>('[role="button"]'));
const panelsOf = (root: HTMLElement): CompoundHostElement[] =>
  Array.from(root.querySelectorAll<CompoundHostElement>('[data-accordion-panel]'));

describe('accordion styling: roles, ARIA and custom states match the plain primitive', () => {
  it('a styled and a plain accordion expose the same attributes and states; only class differs', () => {
    const styled = mount({ type: 'single', value: 'returns' });
    const plain = mount({ type: 'single', value: 'returns' }, false);
    const pairs = [
      [triggersOf(styled), triggersOf(plain)],
      [panelsOf(styled), panelsOf(plain)],
    ] as const;
    for (const [a, b] of pairs) {
      expect(a).toHaveLength(3);
      expect(b).toHaveLength(3);
      for (let i = 0; i < a.length; i++) {
        for (const attr of [
          'role',
          'aria-expanded',
          'aria-disabled',
          'tabindex',
          'hidden',
          'style',
        ]) {
          expect(a[i]!.getAttribute(attr)).toBe(b[i]!.getAttribute(attr));
        }
        for (const state of ['open', 'disabled']) {
          expect(a[i]!.hasCustomState(state)).toBe(b[i]!.hasCustomState(state));
        }
        expect(a[i]!.className).not.toBe('');
        expect(b[i]!.className).toBe('');
      }
    }
  });

  it('the open item carries :state(open) on its trigger, which is what the chevron rotation selects', () => {
    const root = mount({ value: 'shipping' });
    const [first, second] = triggersOf(root);
    expect(first!.hasCustomState('open')).toBe(true);
    expect(first!.getAttribute('aria-expanded')).toBe('true');
    expect(second!.hasCustomState('open')).toBe(false);
    expect(first!.className).toContain('sb:state-open:after:rotate-[225deg]');
  });

  it('a disabled item sets :state(disabled) and aria-disabled on its trigger and leaves the tab order', () => {
    const root = mount();
    const disabled = triggersOf(root)[2]!;
    expect(disabled.hasCustomState('disabled')).toBe(true);
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
    expect(disabled.getAttribute('tabindex')).toBe('-1');
    expect(disabled.className).toContain('sb:state-disabled:text-text-muted');
  });

  it('the panel padding applies only while open: the primitive zeroes it inline when collapsed', () => {
    const root = mount({ value: 'shipping' });
    const [open, closed] = panelsOf(root);
    expect(open!.style.padding).toBe('');
    expect(open!.className).toContain('sb:pb-4');
    expect(closed!.style.padding).toMatch(/^0(px)?$/);
    expect(closed!.getAttribute('hidden')).toBe('until-found');
  });
});

describe('accordion styling: behaviour is the primitive’s', () => {
  it('adds no focusable element: each trigger is the only focusable node of its row', () => {
    const root = mount();
    for (const trigger of triggersOf(root)) {
      expect(trigger.querySelectorAll('button, input, [tabindex], a[href]')).toHaveLength(0);
      expect(trigger.className).toContain('sb:focus-visible:ring-focus');
    }
  });

  it('single, collapsible: a click opens, a second click closes', () => {
    const root = mount({ collapsible: '', type: 'single' });
    const first = triggersOf(root)[0]!;
    first.click();
    expect(root.value).toBe('shipping');
    first.click();
    expect(root.value).toBe('');
  });

  it('single, not collapsible: clicking the open item keeps it open', () => {
    const root = mount({ type: 'single', value: 'shipping' });
    triggersOf(root)[0]!.click();
    expect(root.value).toBe('shipping');
  });

  it('multiple: items open independently', () => {
    const root = mount({ type: 'multiple' });
    const [first, second] = triggersOf(root);
    first!.click();
    second!.click();
    expect(root.values).toEqual(['shipping', 'returns']);
  });

  it('a disabled item rejects activation', () => {
    const root = mount({ type: 'multiple' });
    triggersOf(root)[2]!.click();
    expect(root.values).toEqual([]);
  });

  it('ArrowDown moves focus to the next enabled trigger', () => {
    const root = mount();
    const [first, second] = triggersOf(root);
    first!.focus();
    first!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    expect(document.activeElement).toBe(second);
  });
});
