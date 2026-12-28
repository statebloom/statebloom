// Each shipped compound family with its parts' tags defined before its Root's: the parts
// upgrade and request their Root's context while the Root is still an undefined element in the
// document, and must join the Root once its tag is defined. One constructor can back only one tag,
// so each case registers fresh subclasses under a fresh prefix, parts first.
import { afterEach, describe, expect, it } from 'vitest';
import {
  AccordionElement,
  AccordionItemElement,
  AccordionPanelElement,
  AccordionTriggerElement,
} from './accordion.js';
import {
  SelectContentElement,
  SelectElement,
  SelectItemElement,
  SelectTriggerElement,
} from './overlays/select.js';
import { shownText } from './overlays/select.test.support.js';
import { RadioElement, RadioGroupElement } from './radio-group.js';
import { ToggleElement, ToggleGroupElement } from './toggle-group.js';

let prefixCount = 0;
const freshPrefix = (): string => `zl-late-${(prefixCount += 1)}`;

/** The context answer is delivered after the defining task's synchronous work. */
const flushMicrotasks = (): Promise<void> => Promise.resolve();

const all = (selector: string): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(selector),
];

afterEach(() => {
  document.body.replaceChildren();
});

describe('a compound whose parts are defined before its Root', () => {
  it('RadioGroup: the radios join the group and select through it', async () => {
    const p = freshPrefix();
    document.body.innerHTML = `<${p}-radio-group value="b"><${p}-radio value="a">A</${p}-radio><${p}-radio value="b">B</${p}-radio></${p}-radio-group>`;
    customElements.define(`${p}-radio`, class extends RadioElement {});
    const radios = all(`${p}-radio`);
    expect(radios.map((r) => r.getAttribute('role'))).toEqual([null, null]); // inert so far

    customElements.define(`${p}-radio-group`, class extends RadioGroupElement {});
    await flushMicrotasks();
    const group = document.querySelector(`${p}-radio-group`) as RadioGroupElement;
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true']);

    radios[0]?.click();
    expect(group.value).toBe('a');
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', 'false']);
  });

  it('ToggleGroup: toggles that started standalone become grouped, and Enter toggles once', async () => {
    const p = freshPrefix();
    document.body.innerHTML = `<${p}-toggle-group value="a"><${p}-toggle value="a">A</${p}-toggle><${p}-toggle value="b">B</${p}-toggle></${p}-toggle-group>`;
    customElements.define(`${p}-toggle`, class extends ToggleElement {});
    const toggles = all(`${p}-toggle`);
    expect(toggles.map((t) => t.hasAttribute('data-toggle-item'))).toEqual([false, false]);

    customElements.define(`${p}-toggle-group`, class extends ToggleGroupElement {});
    await flushMicrotasks();
    const group = document.querySelector(`${p}-toggle-group`) as ToggleGroupElement;
    expect(toggles.map((t) => t.hasAttribute('data-toggle-item'))).toEqual([true, true]);
    expect(toggles.map((t) => t.getAttribute('aria-pressed'))).toEqual(['true', 'false']);

    // The group owns Enter for its toggles; a standalone handler left on the toggle would toggle a
    // second time and undo the press.
    toggles[1]?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    expect(group.value).toBe('b');
    expect(toggles.map((t) => t.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  });

  it('Accordion: items, triggers and panels join the accordion and expand through it', async () => {
    const p = freshPrefix();
    const item = (value: string): string =>
      `<${p}-accordion-item value="${value}"><${p}-accordion-trigger>${value}</${p}-accordion-trigger><${p}-accordion-panel>${value}</${p}-accordion-panel></${p}-accordion-item>`;
    document.body.innerHTML = `<${p}-accordion value="a">${item('a')}${item('b')}</${p}-accordion>`;
    customElements.define(`${p}-accordion-item`, class extends AccordionItemElement {});
    customElements.define(`${p}-accordion-trigger`, class extends AccordionTriggerElement {});
    customElements.define(`${p}-accordion-panel`, class extends AccordionPanelElement {});
    const triggers = all(`${p}-accordion-trigger`);
    expect(triggers.map((t) => t.getAttribute('role'))).toEqual([null, null]);

    customElements.define(`${p}-accordion`, class extends AccordionElement {});
    await flushMicrotasks();
    const accordion = document.querySelector(`${p}-accordion`) as AccordionElement;
    expect(triggers.map((t) => t.getAttribute('aria-expanded'))).toEqual(['true', 'false']);

    triggers[1]?.click();
    expect(accordion.value).toBe('b');
    expect(triggers.map((t) => t.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
  });

  it('Accordion: triggers and panels defined before their items take the item ids once it upgrades', async () => {
    const p = freshPrefix();
    const item = (value: string): string =>
      `<${p}-accordion-item value="${value}"><${p}-accordion-trigger>${value}</${p}-accordion-trigger><${p}-accordion-panel>${value}</${p}-accordion-panel></${p}-accordion-item>`;
    customElements.define(`${p}-accordion`, class extends AccordionElement {});
    customElements.define(`${p}-accordion-trigger`, class extends AccordionTriggerElement {});
    customElements.define(`${p}-accordion-panel`, class extends AccordionPanelElement {});
    document.body.innerHTML = `<${p}-accordion value="a">${item('a')}${item('b')}</${p}-accordion>`;
    const triggers = all(`${p}-accordion-trigger`);
    const panels = all(`${p}-accordion-panel`);
    expect(triggers.map((t) => t.id)).toEqual(['', '']); // no item yet

    customElements.define(`${p}-accordion-item`, class extends AccordionItemElement {});
    const items = all(`${p}-accordion-item`) as AccordionItemElement[];
    expect(triggers.map((t) => t.id)).toEqual(items.map((i) => i.triggerId));
    expect(triggers.map((t) => t.getAttribute('aria-controls'))).toEqual(
      items.map((i) => i.panelId)
    );
    expect(panels.map((x) => x.id)).toEqual(items.map((i) => i.panelId));
    // Only an open panel is a region with a name.
    expect(panels.map((x) => x.getAttribute('aria-labelledby'))).toEqual([
      items[0]!.triggerId,
      null,
    ]);
    expect(triggers.map((t) => t.getAttribute('aria-expanded'))).toEqual(['true', 'false']);
    expect(panels.map((x) => x.hasAttribute('hidden'))).toEqual([false, true]);

    const accordion = document.querySelector(`${p}-accordion`) as AccordionElement;
    triggers[1]?.click();
    expect(accordion.value).toBe('b');
    expect(triggers.map((t) => t.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
    expect(panels.map((x) => x.hasAttribute('hidden'))).toEqual([true, false]);
  });

  it('Select: trigger, content and items join the select and show its value', async () => {
    const p = freshPrefix();
    document.body.innerHTML = `<${p}-select value="b"><${p}-select-trigger>Choose</${p}-select-trigger><${p}-select-content><${p}-select-item value="a">Alpha</${p}-select-item><${p}-select-item value="b">Beta</${p}-select-item></${p}-select-content></${p}-select>`;
    customElements.define(`${p}-select-trigger`, class extends SelectTriggerElement {});
    customElements.define(`${p}-select-content`, class extends SelectContentElement {});
    customElements.define(`${p}-select-item`, class extends SelectItemElement {});
    const trigger = document.querySelector(`${p}-select-trigger`) as HTMLElement;
    expect(trigger.getAttribute('role')).toBeNull();

    customElements.define(`${p}-select`, class extends SelectElement {});
    await flushMicrotasks();
    const select = document.querySelector(`${p}-select`) as SelectElement;
    expect(trigger.getAttribute('role')).toBe('combobox');
    expect(shownText(trigger)).toBe('Beta');
    expect(all(`${p}-select-item`).map((i) => i.getAttribute('role'))).toEqual([
      'option',
      'option',
    ]);

    trigger.click();
    all(`${p}-select-item`)[0]?.click();
    expect(select.value).toBe('a');
  });
});
