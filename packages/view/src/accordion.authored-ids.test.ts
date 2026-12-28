// Ids the author puts on an accordion's trigger and panel are kept, and the ARIA references follow
// them.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineAccordion, type AccordionItemElement } from './accordion.js';

beforeAll(() => {
  defineAccordion();
});

afterEach(() => {
  document.body.replaceChildren();
});

const accordion = (triggerId: string, panelId: string): string => `<sb-accordion value="a">
  <sb-accordion-item value="a">
    <sb-accordion-trigger ${triggerId}>Shipping</sb-accordion-trigger>
    <sb-accordion-panel ${panelId}>Two days.</sb-accordion-panel>
  </sb-accordion-item>
</sb-accordion>`;

interface Parts {
  readonly item: AccordionItemElement;
  readonly panel: Element;
  readonly trigger: Element;
}

function parts(root: ParentNode): Parts {
  return {
    item: root.querySelector<AccordionItemElement>('sb-accordion-item')!,
    panel: root.querySelector('sb-accordion-panel')!,
    trigger: root.querySelector('sb-accordion-trigger')!,
  };
}

function expectLinked({ item, panel, trigger }: Parts): void {
  expect(document.getElementById(trigger.getAttribute('aria-controls') ?? '')).toBe(panel);
  expect(document.getElementById(panel.getAttribute('aria-labelledby') ?? '')).toBe(trigger);
  expect([item.triggerId, item.panelId]).toEqual([trigger.id, panel.id]);
}

describe('accordion ids', () => {
  it.each([
    ['both parts', 'id="shipping"', 'id="shipping-text"'],
    ['the trigger only', 'id="shipping"', ''],
    ['the panel only', '', 'id="shipping-text"'],
  ])('authored on %s survive, and the ARIA references point at them', (_which, trigger, panel) => {
    document.body.innerHTML = accordion(trigger, panel);
    const mounted = parts(document);
    if (trigger !== '') expect(mounted.trigger.id).toBe('shipping');
    if (panel !== '') expect(mounted.panel.id).toBe('shipping-text');
    expectLinked(mounted);
  });

  it('survive a move within the document', () => {
    document.body.innerHTML = `${accordion('id="shipping"', 'id="shipping-text"')}<section></section>`;
    document.querySelector('section')!.append(document.querySelector('sb-accordion')!);
    const mounted = parts(document);
    expect([mounted.trigger.id, mounted.panel.id]).toEqual(['shipping', 'shipping-text']);
    expectLinked(mounted);
  });

  it('follow a panel that is replaced', () => {
    document.body.innerHTML = accordion('id="shipping"', 'id="shipping-text"');
    const { item, panel } = parts(document);
    panel.remove();
    const next = document.createElement('sb-accordion-panel');
    item.append(next);
    expect(next.id).not.toBe('');
    expectLinked(parts(document));
  });

  it('stay linked when a replacement with the same id is inserted before the old panel leaves', () => {
    document.body.innerHTML = accordion('id="shipping"', 'id="shipping-text"');
    const { item, panel } = parts(document);
    const next = document.createElement('sb-accordion-panel');
    next.id = 'shipping-text';
    item.append(next);
    panel.remove();
    expectLinked(parts(document));
  });

  it('generated for the original are not kept by a clone', () => {
    document.body.innerHTML = accordion('', '');
    const clone = document.querySelector('sb-accordion')!.cloneNode(true) as HTMLElement;
    document.body.append(clone);
    const ids = [...document.querySelectorAll('[id]')].map((node) => node.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expectLinked(parts(clone));
  });
});
