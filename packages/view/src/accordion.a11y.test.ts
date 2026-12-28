// a11y and behaviour coverage for the compound Accordion. The asserted behaviours are the
// parts+context contract (Root provides context, each item generates the id pair, trigger and panel
// consume it), the APG accordion keyboard model (all triggers stay in the normal tab order; arrow
// keys move focus only; Enter/Space toggles the focused trigger; Home/End jump to the first/last
// enabled trigger), single (+collapsible) vs multiple modes, disabled-item skipping, `change`
// emission, and the motion-neutral toggle (the primitive never applies a layout/height style). Plain
// DOM assertions, no @testing-library.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cdp, page, server, userEvent } from 'vitest/browser';
import { renderSnapshot } from '@statebloom/testing';
import { AccordionElement, defineAccordion } from './accordion.js';
import type { CompoundHostElement } from './compound-host-element.js';

beforeAll(() => {
  // Idempotent and guarded (defineElement): registers sb-accordion / sb-accordion-item /
  // sb-accordion-trigger / sb-accordion-panel.
  defineAccordion('sb');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  changes: Array<{ value: string; values: readonly string[] }>;
  el: AccordionElement;
  items: CompoundHostElement[];
  panels: CompoundHostElement[];
  triggers: CompoundHostElement[];
}

interface MountOptions {
  collapsible?: boolean;
  disabled?: boolean;
  sections?: ReadonlyArray<{ disabled?: boolean; panel: string; title: string; value: string }>;
  type?: 'multiple' | 'single';
  value?: string;
}

const DEFAULT_SECTIONS: ReadonlyArray<{
  disabled?: boolean;
  panel: string;
  title: string;
  value: string;
}> = [
  { panel: 'Content A', title: 'Section A', value: 'a' },
  { panel: 'Content B', title: 'Section B', value: 'b' },
  { panel: 'Content C', title: 'Section C', value: 'c' },
];

function mount(options: MountOptions = {}): Mounted {
  const sections = options.sections ?? DEFAULT_SECTIONS;
  const el = document.createElement('sb-accordion') as AccordionElement;
  el.setAttribute('type', options.type ?? 'single');
  if (options.collapsible) el.setAttribute('collapsible', '');
  if (options.value !== undefined) el.setAttribute('value', options.value);
  if (options.disabled) el.setAttribute('disabled', '');

  for (const section of sections) {
    const item = document.createElement('sb-accordion-item');
    item.setAttribute('value', section.value);
    if (section.disabled) item.setAttribute('disabled', '');
    const trigger = document.createElement('sb-accordion-trigger');
    trigger.textContent = section.title;
    const panel = document.createElement('sb-accordion-panel');
    panel.textContent = section.panel;
    item.append(trigger, panel);
    el.append(item);
  }

  const changes: Array<{ value: string; values: readonly string[] }> = [];
  el.addEventListener('change', () => {
    changes.push({ value: el.value, values: el.values });
  });

  // Root connects (and provides context) before its children in tree order — append the whole subtree.
  document.body.append(el);

  const items = Array.from(el.querySelectorAll<CompoundHostElement>('[data-accordion-item]'));
  const triggers = Array.from(el.querySelectorAll<CompoundHostElement>('[role="button"]'));
  const panels = Array.from(el.querySelectorAll<CompoundHostElement>('[data-accordion-panel]'));
  return { changes, el, items, panels, triggers };
}

const key = (target: HTMLElement, k: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k, ...init });
  target.dispatchEvent(event);
  return event;
};

describe('Accordion — `disabled` property of the Root and a trigger', () => {
  it('the Root disables every trigger and enables them again', () => {
    const { el, triggers } = mount();
    el.disabled = true;
    triggers[0]!.click();
    expect(el.value).toBe('');
    el.disabled = false;
    triggers[0]!.click();
    expect(el.value).toBe('a');
  });

  it('a trigger disables itself and enables again', () => {
    const { el, triggers } = mount();
    const trigger = triggers[0] as CompoundHostElement & { disabled: boolean };
    trigger.disabled = true;
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    trigger.click();
    expect(el.value).toBe('');
    trigger.disabled = false;
    trigger.click();
    expect(el.value).toBe('a');
  });
});

describe('Accordion — parts + context wiring', () => {
  it('wires role/aria on trigger + panel, paired by id', () => {
    const { triggers, panels } = mount({ type: 'multiple', value: 'a,b,c' });
    expect(triggers).toHaveLength(3);
    expect(panels).toHaveLength(3);
    for (const [i, trigger] of triggers.entries()) {
      const panel = panels[i]!;
      expect(trigger.getAttribute('role')).toBe('button');
      expect(panel.getAttribute('role')).toBe('region');
      expect(trigger.id).not.toBe('');
      expect(panel.id).not.toBe('');
      expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
      expect(panel.getAttribute('aria-labelledby')).toBe(trigger.id);
    }
  });

  it('the Root itself carries no role (APG places none on the accordion container)', () => {
    const { el } = mount();
    expect(el.getAttribute('role')).toBeNull();
  });

  it('a closed panel is hidden + carries no :state(open); the initially-open one (via `value`) does', () => {
    const { panels } = mount({ value: 'b' });
    expect(panels[0]!.getAttribute('hidden')).toBe('until-found');
    expect(panels[1]!.hidden).toBe(false);
    expect(panels[2]!.getAttribute('hidden')).toBe('until-found');
    expect(panels[0]!.hasCustomState('open')).toBe(false);
    expect(panels[1]!.hasCustomState('open')).toBe(true);
  });

  it('a panel owns display:block always, open or closed, so wrapped text respects its padding and `content-visibility: hidden` can take effect while closed', () => {
    // A custom element defaults to `display: inline`, under which horizontal padding does not indent
    // wrapped lines, and under which `content-visibility` computes to a no-op (it only takes effect
    // on an atomic principal box). A closed panel therefore needs `block` too, not just an open one.
    const { panels } = mount({ value: 'b' });
    expect(panels[0]!.style.display).toBe('block');
    expect(panels[1]!.style.display).toBe('block');
    expect(panels[2]!.style.display).toBe('block');
  });

  it('a closed panel also zeroes its own padding — `content-visibility: hidden` collapses auto-sized content height but not an explicit padding, so leaving it would shift every later item down', () => {
    const { panels } = mount({ value: 'b' });
    expect(panels[1]!.style.padding).toBe('');
    expect(panels[0]!.style.padding).toBe('0px');
    expect(panels[2]!.style.padding).toBe('0px');
  });

  it('the item exposes :state(open) too, mirroring its trigger/panel', () => {
    const { items } = mount({ value: 'a' });
    expect(items[0]!.hasCustomState('open')).toBe(true);
    expect(items[1]!.hasCustomState('open')).toBe(false);
  });

  it('a trigger/panel with no Accordion Root ancestor is inert (no context answered)', () => {
    const orphanTrigger = document.createElement('sb-accordion-trigger');
    orphanTrigger.textContent = 'Orphan';
    document.body.append(orphanTrigger);
    expect(orphanTrigger.getAttribute('role')).toBeNull();

    const orphanPanel = document.createElement('sb-accordion-panel');
    document.body.append(orphanPanel);
    expect(orphanPanel.getAttribute('role')).toBeNull();
  });
});

describe('Accordion — type="single"', () => {
  it('opening one item closes the previously open item', () => {
    const { triggers, panels, el } = mount({ value: 'a' });
    expect(panels[0]!.hidden).toBe(false);

    triggers[1]!.click();
    expect(el.value).toBe('b');
    expect(panels[0]!.getAttribute('hidden')).toBe('until-found');
    expect(panels[1]!.hidden).toBe(false);
    expect(triggers[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(triggers[1]!.getAttribute('aria-expanded')).toBe('true');
  });

  it('collapsible=false: clicking the open item is a no-op (stays open, no change fired)', () => {
    const { triggers, panels, el, changes } = mount({ value: 'a' });
    triggers[0]!.click();
    expect(el.value).toBe('a');
    expect(panels[0]!.hidden).toBe(false);
    expect(changes).toEqual([]);
  });

  it('collapsible=true: clicking the open item closes it (all-closed allowed)', () => {
    const { triggers, panels, el, changes } = mount({ collapsible: true, value: 'a' });
    triggers[0]!.click();
    expect(el.value).toBe('');
    expect(panels[0]!.getAttribute('hidden')).toBe('until-found');
    expect(changes).toEqual([{ value: '', values: [] }]);
  });

  it('emits change with the newly opened value', () => {
    const { triggers, changes } = mount();
    triggers[2]!.click();
    expect(changes).toEqual([{ value: 'c', values: ['c'] }]);
  });
});

describe('Accordion — type="multiple"', () => {
  it('items are independent — multiple can be open at once', () => {
    const { triggers, panels, el } = mount({ type: 'multiple' });
    triggers[0]!.click();
    triggers[2]!.click();
    expect(el.values).toEqual(['a', 'c']);
    expect(panels[0]!.hidden).toBe(false);
    expect(panels[1]!.getAttribute('hidden')).toBe('until-found');
    expect(panels[2]!.hidden).toBe(false);
  });

  it('clicking an open item closes just that one', () => {
    const { triggers, el } = mount({ type: 'multiple' });
    triggers[0]!.click();
    triggers[1]!.click();
    triggers[0]!.click();
    expect(el.values).toEqual(['b']);
  });

  it('emits change with the full expanded array', () => {
    const { triggers, changes } = mount({ type: 'multiple' });
    triggers[0]!.click();
    triggers[1]!.click();
    expect(changes).toEqual([
      { value: 'a', values: ['a'] },
      { value: 'a', values: ['a', 'b'] },
    ]);
  });
});

describe('Accordion — Enter/Space toggles the trigger itself', () => {
  it('Enter toggles', () => {
    const { triggers, el, changes } = mount();
    triggers[0]!.focus();
    key(triggers[0]!, 'Enter');
    expect(el.value).toBe('a');
    expect(changes).toEqual([{ value: 'a', values: ['a'] }]);
  });

  it('Space toggles', () => {
    const { triggers, el } = mount();
    key(triggers[1]!, ' ');
    expect(el.value).toBe('b');
  });

  it('Enter/Space on a disabled item does nothing', () => {
    const { triggers, el } = mount({
      sections: [
        { panel: 'Content A', title: 'Section A', value: 'a' },
        { disabled: true, panel: 'Content B', title: 'Section B', value: 'b' },
      ],
    });
    key(triggers[1]!, 'Enter');
    expect(el.value).toBe('');
  });
});

describe('Accordion — an editable control inside the trigger owns its keys and clicks', () => {
  const controls: ReadonlyArray<[string, () => HTMLElement]> = [
    ['input', () => document.createElement('input')],
    ['textarea', () => document.createElement('textarea')],
    ['select', () => document.createElement('select')],
    [
      'contenteditable region',
      () => {
        const div = document.createElement('div');
        div.setAttribute('contenteditable', 'true');
        return div;
      },
    ],
    [
      'form-associated custom element',
      () => {
        if (!customElements.get('sb-acc-form-control')) {
          customElements.define(
            'sb-acc-form-control',
            class extends HTMLElement {
              static formAssociated = true;
            }
          );
        }
        return document.createElement('sb-acc-form-control');
      },
    ],
  ];

  for (const [kind, create] of controls) {
    it(`Enter and Space in a nested ${kind} do not toggle or get cancelled; click does not toggle`, () => {
      const { triggers, el } = mount();
      const control = create();
      triggers[0]!.append(control);
      for (const k of ['Enter', ' ']) {
        const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
        control.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      }
      control.click();
      expect(el.value).toBe('');
    });
  }

  it('a key and a click on the rest of the trigger still toggle', () => {
    const { triggers, el } = mount({ collapsible: true });
    const icon = document.createElement('span');
    triggers[0]!.append(document.createElement('input'), icon);
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: ' ' });
    icon.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(el.value).toBe('a');
    icon.click();
    expect(el.value).toBe('');
  });
});

describe('Accordion — arrow keys MOVE FOCUS ONLY (all triggers stay in the tab order)', () => {
  it('every enabled trigger carries tabindex=0 (no roving)', () => {
    const { triggers } = mount();
    for (const trigger of triggers) expect(trigger.getAttribute('tabindex')).toBe('0');
  });

  it('ArrowDown moves focus to the next trigger, wrapping at the end — without toggling', () => {
    const { triggers, el } = mount();
    triggers[0]!.focus();

    key(triggers[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(triggers[1]);
    expect(el.value).toBe(''); // focus moved only; nothing opened

    key(triggers[1]!, 'ArrowDown');
    expect(document.activeElement).toBe(triggers[2]);

    key(triggers[2]!, 'ArrowDown'); // wraps back to the first
    expect(document.activeElement).toBe(triggers[0]);
  });

  it('ArrowUp moves focus to the previous trigger, wrapping at the start', () => {
    const { triggers } = mount();
    triggers[0]!.focus();
    key(triggers[0]!, 'ArrowUp'); // wraps to the last
    expect(document.activeElement).toBe(triggers[2]);

    key(triggers[2]!, 'ArrowUp');
    expect(document.activeElement).toBe(triggers[1]);
  });

  it('Home/End move focus to the first/last enabled trigger', () => {
    const { triggers } = mount();
    triggers[1]!.focus();
    key(triggers[1]!, 'End');
    expect(document.activeElement).toBe(triggers[2]);

    key(triggers[2]!, 'Home');
    expect(document.activeElement).toBe(triggers[0]);
  });

  it('skips disabled items during arrow navigation', () => {
    const { triggers } = mount({
      sections: [
        { panel: 'Content A', title: 'Section A', value: 'a' },
        { disabled: true, panel: 'Content B', title: 'Section B', value: 'b' },
        { panel: 'Content C', title: 'Section C', value: 'c' },
      ],
    });
    triggers[0]!.focus();
    key(triggers[0]!, 'ArrowDown'); // skip disabled Section B -> Section C
    expect(document.activeElement).toBe(triggers[2]);
  });

  it('arrows from a focused disabled trigger go to its enabled neighbours (#930)', async () => {
    const { triggers } = mount({
      sections: ['a', 'b', 'c', 'd'].map((value) => ({
        disabled: value === 'c',
        panel: `Content ${value}`,
        title: `Section ${value}`,
        value,
      })),
    });
    for (const [arrow, target] of [
      ['{ArrowDown}', 3],
      ['{ArrowUp}', 1],
    ] as const) {
      await userEvent.click(triggers[2]!, { force: true });
      expect(document.activeElement).toBe(triggers[2]);
      await userEvent.keyboard(arrow);
      expect(document.activeElement).toBe(triggers[target]);
    }
  });
});

describe('Accordion — disabled item', () => {
  it('a disabled item’s trigger carries tabindex=-1 and rejects click/Enter', () => {
    const { triggers, el } = mount({
      sections: [
        { panel: 'Content A', title: 'Section A', value: 'a' },
        { disabled: true, panel: 'Content B', title: 'Section B', value: 'b' },
      ],
    });
    expect(triggers[1]!.getAttribute('tabindex')).toBe('-1');
    expect(triggers[1]!.hasCustomState('disabled')).toBe(true);

    triggers[1]!.click();
    expect(el.value).toBe('');
    key(triggers[1]!, 'Enter');
    expect(el.value).toBe('');
  });
});

describe('Accordion — group disabled', () => {
  it('a disabled Root ignores arrow keys and click on its triggers', () => {
    const { triggers, el } = mount({ disabled: true });
    triggers[0]!.focus();
    key(triggers[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(triggers[0]); // no movement
    triggers[0]!.click();
    expect(el.value).toBe('');
  });
});

// Every trigger exposes `aria-disabled` (from root, item or its own `disabled`), not just
// `:state(disabled)`: axe-core and assistive technology read the ARIA attribute, not a styling hook,
// to know an element is inactive. Accordion is the one family with three disabling levels (root,
// item, trigger's own).
describe('Accordion — aria-disabled', () => {
  it('a trigger under a disabled item carries aria-disabled="true"; its enabled siblings carry "false"', () => {
    const { triggers } = mount({
      sections: [
        { panel: 'Content A', title: 'Section A', value: 'a' },
        { disabled: true, panel: 'Content B', title: 'Section B', value: 'b' },
      ],
    });
    expect(triggers[0]!.getAttribute('aria-disabled')).toBe('false');
    expect(triggers[1]!.getAttribute('aria-disabled')).toBe('true');
  });

  it('a disabled Root propagates aria-disabled="true" to every trigger, even ones with no own/item `disabled`', () => {
    const { triggers } = mount({ disabled: true });
    for (const trigger of triggers) {
      expect(trigger.getAttribute('aria-disabled')).toBe('true');
    }
  });

  it('re-enabling the ROOT clears aria-disabled back to "false" on triggers with no own/item `disabled`', () => {
    // Root-disabled precedence: re-enabling the root clears aria-disabled on triggers with no
    // own/item `disabled`. Live mutation of a trigger's or item's own `disabled` is covered in the
    // "own `disabled` attribute are reactive" block below.
    //
    // The snapshot proves the three aria-disabled flips and that nothing else in the accordion's
    // markup changed; a per-trigger `getAttribute` loop would only prove the one attribute it reads.
    const { el } = mount({ disabled: true });
    const view = renderSnapshot(el);
    el.removeAttribute('disabled');
    expect(view.diff()).toMatchInlineSnapshot(`
      "- <sb-accordion data-accordion="" disabled="" type="single">
      + <sb-accordion data-accordion="" type="single">
        …
      -     <sb-accordion-trigger aria-controls="«id1»" aria-disabled="true" aria-expanded="false" data-accordion-trigger="" data-aria-defaults="role,button;aria-expanded,false;aria-disabled,true" id="«id2»" role="button" tabindex="-1">
      +     <sb-accordion-trigger aria-controls="«id1»" aria-disabled="false" aria-expanded="false" data-accordion-trigger="" data-aria-defaults="role,button;aria-expanded,false;aria-disabled,false" id="«id2»" role="button" tabindex="0">
        …
      -     <sb-accordion-trigger aria-controls="«id3»" aria-disabled="true" aria-expanded="false" data-accordion-trigger="" data-aria-defaults="role,button;aria-expanded,false;aria-disabled,true" id="«id4»" role="button" tabindex="-1">
      +     <sb-accordion-trigger aria-controls="«id3»" aria-disabled="false" aria-expanded="false" data-accordion-trigger="" data-aria-defaults="role,button;aria-expanded,false;aria-disabled,false" id="«id4»" role="button" tabindex="0">
        …
      -     <sb-accordion-trigger aria-controls="«id5»" aria-disabled="true" aria-expanded="false" data-accordion-trigger="" data-aria-defaults="role,button;aria-expanded,false;aria-disabled,true" id="«id6»" role="button" tabindex="-1">
      +     <sb-accordion-trigger aria-controls="«id5»" aria-disabled="false" aria-expanded="false" data-accordion-trigger="" data-aria-defaults="role,button;aria-expanded,false;aria-disabled,false" id="«id6»" role="button" tabindex="0">"
    `);
  });

  it('rejects pointer activation on an aria-disabled trigger', () => {
    const { triggers, el } = mount({
      sections: [
        { panel: 'Content A', title: 'Section A', value: 'a' },
        { disabled: true, panel: 'Content B', title: 'Section B', value: 'b' },
      ],
    });
    expect(triggers[1]!.getAttribute('aria-disabled')).toBe('true');
    triggers[1]!.click();
    expect(el.value).toBe('');
  });

  it('rejects keyboard activation (Space) on an aria-disabled trigger', () => {
    const { triggers, el } = mount({
      sections: [
        { panel: 'Content A', title: 'Section A', value: 'a' },
        { disabled: true, panel: 'Content B', title: 'Section B', value: 'b' },
      ],
    });
    key(triggers[1]!, ' ');
    expect(el.value).toBe('');
  });
});

describe('Accordion — held keys', () => {
  it('a held Enter or Space toggles a trigger once: auto-repeat keydowns are swallowed', () => {
    for (const k of ['Enter', ' ']) {
      const { changes, el, triggers } = mount({ collapsible: true });
      key(triggers[0]!, k);
      expect(el.value).toBe('a');
      expect(key(triggers[0]!, k, { repeat: true }).defaultPrevented).toBe(true);
      key(triggers[0]!, k, { repeat: true });
      expect(el.value).toBe('a');
      expect(changes).toHaveLength(1);
      key(triggers[0]!, k); // a fresh press closes it again
      expect(el.value).toBe('');
      expect(changes).toHaveLength(2);
      document.body.replaceChildren();
    }
  });

  it('a held key in multiple mode flips the section once', () => {
    const { changes, el, triggers } = mount({ type: 'multiple' });
    key(triggers[1]!, ' ');
    key(triggers[1]!, ' ', { repeat: true });
    expect(el.values).toEqual(['b']);
    expect(changes).toHaveLength(1);
  });
});

describe('Accordion — the open trigger of a non-collapsible single accordion', () => {
  it('reports aria-disabled="true" on the open trigger only, and ignores activation', () => {
    const { changes, el, triggers } = mount({ value: 'b' });
    expect(triggers.map((t) => t.getAttribute('aria-disabled'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    // Not disabled: it stays a Tab stop and has no disabled state.
    expect(triggers[1]!.getAttribute('tabindex')).toBe('0');
    expect(triggers[1]!.hasCustomState('disabled')).toBe(false);

    triggers[1]!.click();
    key(triggers[1]!, 'Enter');
    key(triggers[1]!, ' ');
    expect(el.value).toBe('b');
    expect(changes).toEqual([]);
  });

  it('moves the flag to the newly opened trigger', () => {
    const { triggers } = mount({ value: 'a' });
    triggers[2]!.click();
    expect(triggers.map((t) => t.getAttribute('aria-disabled'))).toEqual([
      'false',
      'false',
      'true',
    ]);
  });

  it('does not set it when the accordion is collapsible or multiple', () => {
    const collapsible = mount({ collapsible: true, value: 'a' });
    expect(collapsible.triggers[0]!.getAttribute('aria-disabled')).toBe('false');
    const multiple = mount({ type: 'multiple' });
    multiple.triggers[0]!.click();
    expect(multiple.triggers[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(multiple.triggers[0]!.getAttribute('aria-disabled')).toBe('false');
  });

  it('follows a later change of the collapsible attribute', () => {
    const { el, triggers } = mount({ value: 'a' });
    expect(triggers[0]!.getAttribute('aria-disabled')).toBe('true');
    el.setAttribute('collapsible', '');
    expect(triggers[0]!.getAttribute('aria-disabled')).toBe('false');
    el.removeAttribute('collapsible');
    expect(triggers[0]!.getAttribute('aria-disabled')).toBe('true');
    el.setAttribute('type', 'multiple');
    expect(triggers[0]!.getAttribute('aria-disabled')).toBe('false');
  });
});

describe('Accordion — isolation', () => {
  it('two independent accordions do not share expanded state', () => {
    const first = mount();
    const second = mount();
    first.triggers[0]!.click();
    expect(first.el.value).toBe('a');
    expect(second.el.value).toBe('');
  });
});

describe('Accordion — the region role follows the open state', () => {
  const regions = (): (string | null)[] =>
    page
      .getByRole('region')
      .elements()
      .map((region) => region.textContent);

  interface FrameTree {
    readonly childFrames?: readonly FrameTree[];
    readonly frame: { readonly id: string };
  }
  interface AxNode {
    readonly ignored: boolean;
    readonly name?: { readonly value?: unknown };
    readonly role?: { readonly value?: unknown };
  }

  /** Name of each region in the tree Chromium gives to assistive technology. */
  async function computedRegions(): Promise<unknown[]> {
    const session = cdp() as unknown as {
      send(method: 'Page.getFrameTree'): Promise<{ frameTree: FrameTree }>;
      send(
        method: 'Accessibility.getFullAXTree',
        params: { frameId: string }
      ): Promise<{ nodes: AxNode[] }>;
    };
    const { frameTree } = await session.send('Page.getFrameTree');
    const names: unknown[] = [];
    // The test page is a frame of the page the session is attached to.
    for (const { frame } of [frameTree, ...(frameTree.childFrames ?? [])]) {
      const { nodes } = await session.send('Accessibility.getFullAXTree', { frameId: frame.id });
      for (const { ignored, name, role } of nodes) {
        if (!ignored && role?.value === 'region') names.push(name?.value);
      }
    }
    return names;
  }

  it('only an open panel is a region, named by its trigger', async () => {
    const { panels, triggers } = mount({ collapsible: true, value: 'b' });
    expect(regions()).toEqual(['Content B']);
    expect(page.getByRole('region', { name: 'Section B' }).query()).toBe(panels[1]);
    expect(panels[0]!.getAttribute('hidden')).toBe('until-found');
    // A name on an element without a role would still put it in the accessibility tree.
    expect(panels[0]!.hasAttribute('aria-labelledby')).toBe(false);

    triggers[0]!.click();
    expect(regions()).toEqual(['Content A']);
    expect(page.getByRole('region', { name: 'Section A' }).query()).toBe(panels[0]);
    expect(panels[1]!.getAttribute('hidden')).toBe('until-found');

    triggers[0]!.click();
    expect(regions()).toEqual([]);
  });

  it.runIf(server.browser === 'chromium')(
    'the browser computes a region for an open panel only',
    async () => {
      const { triggers } = mount({ collapsible: true, value: 'b' });
      expect(await computedRegions()).toEqual(['Section B']);
      triggers[1]!.click();
      expect(await computedRegions()).toEqual([]);
    }
  );

  it('a role the author wrote stays on a collapsed panel', () => {
    document.body.innerHTML = `
      <sb-accordion collapsible>
        <sb-accordion-item value="a">
          <sb-accordion-trigger>A</sb-accordion-trigger>
          <sb-accordion-panel role="group">Text</sb-accordion-panel>
        </sb-accordion-item>
      </sb-accordion>`;
    const panel = document.querySelector('sb-accordion-panel')!;
    expect(panel.getAttribute('role')).toBe('group');
    document.querySelector('sb-accordion-trigger')!.click();
    expect(panel.getAttribute('role')).toBe('group');
  });
});

describe('Accordion — find-in-page (hidden="until-found")', () => {
  it('a closed panel carries hidden="until-found"; an open panel carries no hidden attribute; beforematch expands the closed one through the normal toggle path (one change event)', () => {
    const { panels, triggers, changes } = mount({ value: 'a' });
    expect(panels[0]!.getAttribute('hidden')).toBeNull(); // open
    expect(panels[1]!.getAttribute('hidden')).toBe('until-found'); // closed

    panels[1]!.dispatchEvent(new Event('beforematch'));

    expect(triggers[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(panels[1]!.getAttribute('hidden')).toBeNull();
    expect(changes).toEqual([{ value: 'b', values: ['b'] }]);
  });

  it('type="single": revealing a collapsed panel via beforematch collapses the previously-expanded sibling', () => {
    const { panels } = mount({ value: 'a' });
    expect(panels[2]!.getAttribute('hidden')).toBe('until-found');

    panels[2]!.dispatchEvent(new Event('beforematch'));

    expect(panels[2]!.getAttribute('hidden')).toBeNull(); // c, revealed, open
    expect(panels[0]!.getAttribute('hidden')).toBe('until-found'); // a, collapsed
  });

  // A fragment navigation runs the same reveal steps in the engine as a find-in-page match, which a
  // test cannot trigger.
  it('the engine revealing content inside a collapsed panel opens it', async () => {
    const { changes, panels, triggers } = mount({ value: 'a' });
    const target = document.createElement('p');
    target.id = 'accordion-reveal-target';
    target.textContent = 'Match';
    panels[1]!.append(target);
    const url = location.href;
    try {
      location.hash = target.id;
      await vi.waitFor(() => expect(changes).toHaveLength(1));
    } finally {
      history.replaceState(history.state, '', url);
    }
    expect(changes).toEqual([{ value: 'b', values: ['b'] }]);
    expect(triggers[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(target.checkVisibility()).toBe(true);
    expect(panels[1]!.hasAttribute('hidden')).toBe(false);
  });
});

describe('Accordion — a reveal inside an open panel', () => {
  function mountNested(content: string): {
    closed: HTMLElement;
    outer: AccordionElement;
    reported: ReturnType<typeof vi.fn>;
  } {
    document.body.innerHTML = `
      <sb-accordion id="outer" type="multiple" value="o1">
        <sb-accordion-item value="o1">
          <sb-accordion-trigger>Outer</sb-accordion-trigger>
          <sb-accordion-panel>${content}</sb-accordion-panel>
        </sb-accordion-item>
      </sb-accordion>`;
    const outer = document.querySelector<AccordionElement>('#outer')!;
    const reported = vi.fn();
    for (const type of ['input', 'change']) {
      outer.addEventListener(type, (event) => {
        if (event.target === outer) reported(type);
      });
    }
    return { closed: outer.querySelector<HTMLElement>('[hidden]')!, outer, reported };
  }

  const NESTED = `
    <sb-accordion id="inner" collapsible>
      <sb-accordion-item value="i1">
        <sb-accordion-trigger>Inner</sb-accordion-trigger>
        <sb-accordion-panel><span id="nested-match">needle</span></sb-accordion-panel>
      </sb-accordion-item>
    </sb-accordion>`;

  it('an event that bubbles from a nested accordion opens the inner panel only', () => {
    const { closed, outer, reported } = mountNested(NESTED);
    closed.dispatchEvent(new Event('beforematch', { bubbles: true }));
    expect(document.querySelector<AccordionElement>('#inner')!.values).toEqual(['i1']);
    expect(outer.values).toEqual(['o1']);
    expect(reported).not.toHaveBeenCalled();
  });

  it('the engine revealing nested content keeps both panels open', async () => {
    const { closed, outer } = mountNested(NESTED);
    const url = location.href;
    try {
      location.hash = 'nested-match';
      await vi.waitFor(() => expect(closed.hasAttribute('hidden')).toBe(false));
    } finally {
      history.replaceState(history.state, '', url);
    }
    expect(document.querySelector<AccordionElement>('#inner')!.values).toEqual(['i1']);
    expect(outer.values).toEqual(['o1']);
    expect(document.querySelector('#nested-match')!.checkVisibility()).toBe(true);
  });

  it("an author's own until-found element leaves the panel open", () => {
    const { closed, outer, reported } = mountNested('<div hidden="until-found">More</div>');
    closed.dispatchEvent(new Event('beforematch', { bubbles: true }));
    expect(outer.values).toEqual(['o1']);
    expect(reported).not.toHaveBeenCalled();
  });

  it('an event on a panel that is open already changes nothing', () => {
    const { outer, reported } = mountNested('Text');
    outer.querySelector('sb-accordion-panel')!.dispatchEvent(new Event('beforematch'));
    expect(outer.values).toEqual(['o1']);
    expect(reported).not.toHaveBeenCalled();
  });
});

// The browser shows the panel whatever the page does, so the accordion has to follow.
describe('Accordion — a reveal in a disabled accordion', () => {
  it('opens the item, with the exclusivity and the events of a click', () => {
    const { changes, el, panels, triggers } = mount({ disabled: true, value: 'a' });
    panels[1]!.dispatchEvent(new Event('beforematch', { bubbles: true }));
    expect(el.values).toEqual(['b']);
    expect(triggers.map((t) => t.getAttribute('aria-expanded'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(panels[1]!.style.padding).toBe('');
    expect(panels[1]!.hasCustomState('open')).toBe(true);
    expect(changes).toEqual([{ value: 'b', values: ['b'] }]);
  });

  it('follows the reveal the engine makes, and its trigger stays disabled', async () => {
    const { el, panels, triggers } = mount({ collapsible: true, disabled: true });
    panels[0]!.innerHTML = '<span id="disabled-match">needle</span>';
    const url = location.href;
    try {
      location.hash = 'disabled-match';
      await vi.waitFor(() => expect(panels[0]!.hasAttribute('hidden')).toBe(false));
    } finally {
      history.replaceState(history.state, '', url);
    }
    expect(el.values).toEqual(['a']);
    await expect
      .element(page.getByRole('button', { disabled: true, expanded: true, name: 'Section A' }))
      .toBeInTheDocument();

    // `force`: Playwright waits for an `aria-disabled` control to be enabled before it clicks.
    await userEvent.click(triggers[0]!, { force: true });
    triggers[0]!.focus();
    await userEvent.keyboard('{Enter} ');
    expect(el.values).toEqual(['a']);
  });
});

// Every engine here supports `until-found`, so these tests remove the property the primitive probes
// and neutralise `content-visibility`: any `hidden` value then means only the UA's `display: none`,
// as in Safari before 26.2.
describe('Accordion — an engine without hidden="until-found"', () => {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'onbeforematch')!;
  let style: HTMLStyleElement;

  beforeEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'onbeforematch');
    style = document.createElement('style');
    style.textContent = `
      [hidden] { content-visibility: visible !important; }
      .author-display { display: flex; }
    `;
    document.head.append(style);
  });
  afterEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'onbeforematch', descriptor);
    style.remove();
  });

  function mountWithButtons(): Mounted & { buttons: HTMLButtonElement[] } {
    const mounted = mount({ collapsible: true });
    const buttons = mounted.panels.map((panel, i) => {
      const button = document.createElement('button');
      button.textContent = `Inside ${i}`;
      panel.classList.add('author-display');
      panel.append(button);
      return button;
    });
    return { ...mounted, buttons };
  }

  it('a collapsed panel is not painted', () => {
    const { buttons, panels } = mountWithButtons();
    expect(buttons[0]!.checkVisibility()).toBe(false);
    expect(panels[0]!.getClientRects()).toHaveLength(0);
    expect(panels[0]!.getAttribute('hidden')).toBe('');
  });

  it('a collapsed panel is not in the accessibility tree', () => {
    mountWithButtons();
    expect(page.getByRole('button', { name: 'Section A' }).query()).not.toBeNull();
    expect(page.getByRole('button', { name: 'Inside 0' }).query()).toBeNull();
  });

  it('content of a collapsed panel is not focusable', async () => {
    const { buttons, triggers } = mountWithButtons();
    buttons[0]!.focus();
    expect(document.activeElement).not.toBe(buttons[0]);
    triggers[0]!.focus();
    await userEvent.keyboard('{Tab}');
    expect(document.activeElement).toBe(triggers[1]);
  });

  it('a copy of a collapsed panel opens, with the display of the author', () => {
    const { el, panels } = mountWithButtons();
    panels[0]!.style.display = 'grid';
    el.querySelector<HTMLElement>('sb-accordion-trigger')!.click();
    el.querySelector<HTMLElement>('sb-accordion-trigger')!.click();
    expect(panels[0]!.style.display).toBe('none');
    const copy = el.cloneNode(true) as AccordionElement;
    el.remove();
    document.body.append(copy);
    for (const trigger of copy.querySelectorAll<HTMLElement>('sb-accordion-trigger')) {
      trigger.click();
    }
    const [first, , third] = copy.querySelectorAll<HTMLElement>('sb-accordion-panel');
    expect(third!.style.display).toBe('block');
    copy.querySelector<HTMLElement>('sb-accordion-trigger')!.click();
    expect(first!.style.display).toBe('grid');
  });

  it('a trigger still shows and hides its panel', () => {
    const { buttons, panels, triggers } = mountWithButtons();
    triggers[0]!.click();
    expect(panels[0]!.hasAttribute('hidden')).toBe(false);
    expect(buttons[0]!.checkVisibility()).toBe(true);

    triggers[0]!.click();
    expect(triggers[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(buttons[0]!.checkVisibility()).toBe(false);
  });
});

describe('Accordion — the inline style of the author', () => {
  const PADDINGS = ['Top', 'Right', 'Bottom', 'Left'] as const;

  function mountStyled(style: string, open = false): { panel: HTMLElement; toggle(): void } {
    const root = document.createElement('sb-accordion');
    root.setAttribute('collapsible', '');
    root.innerHTML = `<sb-accordion-item value="a"><sb-accordion-trigger>A</sb-accordion-trigger>
      <sb-accordion-panel style="${style}">Text</sb-accordion-panel></sb-accordion-item>`;
    if (open) root.setAttribute('value', 'a');
    document.body.append(root);
    return {
      panel: root.querySelector<HTMLElement>('sb-accordion-panel')!,
      toggle: () => root.querySelector<HTMLElement>('sb-accordion-trigger')!.click(),
    };
  }

  const computed = (panel: HTMLElement): string[] => {
    const style = getComputedStyle(panel);
    return [style.display, ...PADDINGS.map((side) => style[`padding${side}`])];
  };

  it.each([
    ['padding: 16px', ['block', '16px', '16px', '16px', '16px']],
    ['padding: 1px 2px 3px 4px', ['block', '1px', '2px', '3px', '4px']],
    ['padding-top: 7px', ['block', '7px', '0px', '0px', '0px']],
    ['padding-inline: 5px', ['block', '0px', '5px', '0px', '5px']],
    ['--space: 9px; padding: var(--space)', ['block', '9px', '9px', '9px', '9px']],
    ['padding: 6px !important', ['block', '6px', '6px', '6px', '6px']],
    ['padding: 0', ['block', '0px', '0px', '0px', '0px']],
    ['display: grid', ['grid', '0px', '0px', '0px', '0px']],
    ['display: flex; padding: 2px', ['flex', '2px', '2px', '2px', '2px']],
  ])('"%s" shows in an open panel, also after it was closed', (style, expected) => {
    for (const open of [true, false]) {
      const { panel, toggle } = mountStyled(style, open);
      if (!open) toggle();
      for (let round = 0; round < 2; round += 1) {
        expect(computed(panel)).toEqual(expected);
        toggle();
        expect(panel.getBoundingClientRect().height).toBe(0);
        expect(panel.getAttribute('hidden')).toBe('until-found');
        toggle();
      }
      expect(computed(panel)).toEqual(expected);
      expect(panel.style.getPropertyPriority('padding')).toBe(
        style.includes('!important') ? 'important' : ''
      );
      document.body.replaceChildren();
    }
  });

  it('a style written while the panel is closed shows when it opens', () => {
    const { panel, toggle } = mountStyled('padding: 16px; display: grid');
    panel.style.paddingTop = '3px';
    toggle();
    expect(computed(panel)).toEqual(['grid', '3px', '16px', '16px', '16px']);
    toggle();
    panel.setAttribute('style', 'padding: 8px');
    toggle();
    expect(computed(panel)).toEqual(['block', '8px', '8px', '8px', '8px']);
  });

  it('a copy of a closed panel opens with it, and takes no other property from the page', () => {
    const { panel } = mountStyled('padding: 16px; display: grid');
    const root = panel.closest('sb-accordion')!;
    const attribute = panel.getAttribute('data-accordion-panel')!;
    panel.setAttribute('data-accordion-panel', `${attribute}position:fixed;`);
    const holder = document.createElement('div');
    holder.innerHTML = root.outerHTML;
    root.remove();
    document.body.append(holder);
    holder.querySelector<HTMLElement>('sb-accordion-trigger')!.click();
    const copy = holder.querySelector<HTMLElement>('sb-accordion-panel')!;
    expect(computed(copy)).toEqual(['grid', '16px', '16px', '16px', '16px']);
    expect(copy.style.position).toBe('');
  });
});

describe('Accordion — motion-neutral (no layout animation shipped by the primitive)', () => {
  it('toggles a panel via `hidden` + `:state(open)` + a `display` default — no height/layout ANIMATION style is ever set', () => {
    const { triggers, panels } = mount({ collapsible: true });
    const panel = panels[0]!;
    // The panel ships a `display` structural default (wrapped text must respect padding) but no
    // layout-animation styles: no height/max-height/transition/animation. The primitive ships no
    // animation, so any of these would break that guarantee.
    const expectNoAnimationStyle = (): void => {
      expect(panel.style.height).toBe('');
      expect(panel.style.maxHeight).toBe('');
      expect(panel.style.transition).toBe('');
      expect(panel.style.animation).toBe('');
    };

    expect(panel.getAttribute('hidden')).toBe('until-found');
    expect(panel.style.display).toBe('block'); // closed: still `block`, so `content-visibility: hidden` behind `hidden="until-found"` can take effect
    expectNoAnimationStyle();

    triggers[0]!.click();
    expect(panel.hidden).toBe(false);
    expect(panel.hasCustomState('open')).toBe(true);
    expect(panel.style.display).toBe('block');
    expectNoAnimationStyle();

    triggers[0]!.click();
    expect(panel.getAttribute('hidden')).toBe('until-found');
    expect(panel.style.display).toBe('block');
    expectNoAnimationStyle();
  });
});

describe('Accordion — attribute order never changes the authored mode/value pair', () => {
  const MARKUP = (attrs: string): string =>
    `<sb-accordion ${attrs}>${['a', 'b']
      .map(
        (v) =>
          `<sb-accordion-item value="${v}"><sb-accordion-trigger>${v}</sb-accordion-trigger><sb-accordion-panel>${v} panel</sb-accordion-panel></sb-accordion-item>`
      )
      .join('')}</sb-accordion>`;
  const expandedOf = (root: ParentNode): string[] =>
    Array.from(root.querySelectorAll('sb-accordion-trigger')).map(
      (t) => t.getAttribute('aria-expanded') ?? ''
    );
  const hiddenOf = (root: ParentNode): (boolean | string)[] =>
    Array.from(root.querySelectorAll<HTMLElement>('sb-accordion-panel')).map((p) => p.hidden);

  it.each([
    ['value before type', 'value="a,b" type="multiple"'],
    ['type before value', 'type="multiple" value="a,b"'],
  ])(
    'already-registered construction from parsed markup expands both items: %s ',
    (_label, attrs) => {
      document.body.innerHTML = MARKUP(attrs);
      const el = document.body.querySelector('sb-accordion') as AccordionElement;
      expect(expandedOf(el)).toEqual(['true', 'true']);
      expect(hiddenOf(el)).toEqual([false, false]);
      expect(el.values).toEqual(['a', 'b']);
    }
  );

  it.each([
    ['value before type', 'value="a,b" type="multiple"'],
    ['type before value', 'type="multiple" value="a,b"'],
  ])('upgrade of pre-existing (inert) markup expands both items: %s ', (_label, attrs) => {
    // Template content lives in an inert document with no registry: the elements upgrade only when
    // adopted into the live document, with attribute callbacks replayed in authored order.
    const template = document.createElement('template');
    template.innerHTML = MARKUP(attrs);
    document.body.append(template.content);
    const el = document.body.querySelector('sb-accordion') as AccordionElement;
    expect(expandedOf(el)).toEqual(['true', 'true']);
    expect(hiddenOf(el)).toEqual([false, false]);
  });

  it('setting `value` before `type` through DOM APIs on a connected accordion expands both items', () => {
    document.body.innerHTML = MARKUP('');
    const el = document.body.querySelector('sb-accordion') as AccordionElement;
    el.setAttribute('value', 'a,b');
    el.setAttribute('type', 'multiple');
    expect(expandedOf(el)).toEqual(['true', 'true']);
    expect(el.values).toEqual(['a', 'b']);
  });

  it('single mode keeps the literal comma value and empty value stays empty', () => {
    document.body.innerHTML = MARKUP('value="a,b"');
    const el = document.body.querySelector('sb-accordion') as AccordionElement;
    expect(el.value).toBe('a,b');
    expect(expandedOf(el)).toEqual(['false', 'false']);
    el.setAttribute('value', '');
    expect(el.values).toEqual([]);
    el.setAttribute('type', 'multiple');
    expect(el.values).toEqual([]);
  });

  it('a type change does not clobber state the user already changed, and reconciliation emits no change', () => {
    document.body.innerHTML = MARKUP('value="a,b"');
    const el = document.body.querySelector('sb-accordion') as AccordionElement;
    const changes: unknown[] = [];
    el.addEventListener('change', (event) => changes.push(event));
    el.setAttribute('type', 'multiple');
    expect(el.values).toEqual(['a', 'b']);
    expect(changes).toEqual([]);
    (el.querySelectorAll('sb-accordion-trigger')[0] as HTMLElement).click();
    expect(el.values).toEqual(['b']);
    expect(changes).toHaveLength(1);
    el.removeAttribute('type');
    el.setAttribute('type', 'multiple');
    expect(el.values).toEqual(['b']);
    expect(changes).toHaveLength(1);
  });
});

describe("Accordion — a trigger's and item's own `disabled` attribute are reactive", () => {
  const tabOrder = (): HTMLElement[] =>
    Array.from(document.body.querySelectorAll<HTMLElement>('button, [tabindex]')).filter(
      (node) => node.tabIndex >= 0
    );

  it('toggling a trigger `disabled` both directions updates aria-disabled,:state(disabled) and tabindex immediately', () => {
    const { triggers } = mount();
    const trigger = triggers[0]!;
    expect(trigger.getAttribute('aria-disabled')).toBe('false');
    trigger.setAttribute('disabled', '');
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    expect(trigger.hasCustomState('disabled')).toBe(true);
    expect(trigger.tabIndex).toBe(-1);
    trigger.removeAttribute('disabled');
    expect(trigger.getAttribute('aria-disabled')).toBe('false');
    expect(trigger.hasCustomState('disabled')).toBe(false);
    expect(trigger.tabIndex).toBe(0);
  });

  it('toggling an ITEM `disabled` reaches its trigger both directions', () => {
    const { items, triggers } = mount();
    items[1]!.setAttribute('disabled', '');
    expect(triggers[1]!.getAttribute('aria-disabled')).toBe('true');
    expect(triggers[1]!.hasCustomState('disabled')).toBe(true);
    expect(triggers[1]!.tabIndex).toBe(-1);
    expect(triggers[0]!.getAttribute('aria-disabled')).toBe('false');
    items[1]!.removeAttribute('disabled');
    expect(triggers[1]!.getAttribute('aria-disabled')).toBe('false');
    expect(triggers[1]!.hasCustomState('disabled')).toBe(false);
    expect(triggers[1]!.tabIndex).toBe(0);
  });

  it('an initially disabled item enabled later becomes Tab-reachable ', () => {
    const before = document.createElement('button');
    document.body.append(before);
    const { items, triggers } = mount({
      sections: [
        { disabled: true, panel: 'A', title: 'A', value: 'a' },
        { disabled: true, panel: 'B', title: 'B', value: 'b' },
      ],
    });
    expect(tabOrder()).toEqual([before]);
    for (const item of items) item.removeAttribute('disabled');
    expect(tabOrder()).toEqual([before, triggers[0], triggers[1]]);
  });

  it('a newly disabled trigger/item is skipped by arrow-key navigation', () => {
    const { items, triggers } = mount();
    items[1]!.setAttribute('disabled', '');
    triggers[0]!.focus();
    key(triggers[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(triggers[2]);
    triggers[2]!.setAttribute('disabled', '');
    triggers[0]!.focus();
    key(triggers[0]!, 'End');
    expect(document.activeElement).toBe(triggers[0]);
  });

  it('a trigger/item disabled after enabling cannot activate or emit change; root-disabled still wins', () => {
    const { el, items, triggers, changes } = mount();
    items[0]!.setAttribute('disabled', '');
    triggers[1]!.setAttribute('disabled', '');
    triggers[0]!.click();
    triggers[1]!.click();
    key(triggers[1]!, 'Enter');
    expect(el.values).toEqual([]);
    expect(changes).toEqual([]);
    el.setAttribute('disabled', '');
    triggers[1]!.removeAttribute('disabled');
    expect(triggers[1]!.getAttribute('aria-disabled')).toBe('true');
    triggers[1]!.click();
    expect(changes).toEqual([]);
    el.removeAttribute('disabled');
    expect(triggers[1]!.getAttribute('aria-disabled')).toBe('false');
    expect(triggers[0]!.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('Accordion — keys from panel content and nested accordions are left alone', () => {
  it('ArrowUp, ArrowDown, Home and End inside a panel input are not intercepted ', () => {
    const { triggers, panels } = mount({ value: 'a' });
    const input = document.createElement('input');
    panels[0]!.replaceChildren(input);
    input.focus();
    expect(document.activeElement).toBe(input);

    for (const k of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(input);
    }
    expect(triggers).toHaveLength(3);
  });

  it("an arrow on a nested accordion trigger does not move the outer root's focus ", () => {
    const { panels, triggers: outerTriggers } = mount({ value: 'a' });
    const inner = document.createElement('sb-accordion') as AccordionElement;
    inner.setAttribute('type', 'single');
    for (const v of ['x', 'y']) {
      const item = document.createElement('sb-accordion-item');
      item.setAttribute('value', v);
      const trigger = document.createElement('sb-accordion-trigger');
      trigger.textContent = `Inner ${v}`;
      const panel = document.createElement('sb-accordion-panel');
      panel.textContent = `Inner content ${v}`;
      item.append(trigger, panel);
      inner.append(item);
    }
    panels[0]!.replaceChildren(inner);
    const innerTriggers = Array.from(inner.querySelectorAll<HTMLElement>('[role="button"]'));
    expect(innerTriggers).toHaveLength(2);

    innerTriggers[0]!.focus();
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'ArrowDown',
    });
    innerTriggers[0]!.dispatchEvent(event);
    expect(document.activeElement).toBe(innerTriggers[1]);
    for (const t of outerTriggers) expect(document.activeElement).not.toBe(t);
  });
});

/** A minimal form-associated custom element: the platform's marker is the static `formAssociated`. */
class NestedFormControl extends HTMLElement {
  public static readonly formAssociated = true;
}
customElements.define('zz-accordion-nested-face', NestedFormControl);

const press = (target: Node, k: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
  target.dispatchEvent(event);
  return event;
};

describe('Accordion — keys from inside a trigger or panel', () => {
  const HANDLED: ReadonlyArray<readonly [string, number, number]> = [
    ['ArrowDown', 0, 1],
    ['ArrowUp', 0, 2],
    ['Home', 1, 0],
    ['End', 1, 2],
  ];

  it.each(HANDLED)(
    '%s from an element inside a trigger moves focus like the trigger itself',
    (k, from, to) => {
      const { triggers } = mount();
      const icon = document.createElement('span');
      triggers[from]!.append(icon);
      triggers[from]!.focus();
      expect(press(icon, k).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(triggers[to]);
    }
  );

  it('a key whose target is the parent of a text node inside a trigger is handled', () => {
    const { triggers } = mount();
    const label = document.createElement('span');
    label.textContent = 'wrapped';
    triggers[0]!.replaceChildren(label);
    expect(label.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(press(label, 'ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(triggers[1]);
  });

  it('focus on a descendant of a trigger is the origin for movement', () => {
    const { triggers } = mount();
    const icon = document.createElement('span');
    icon.tabIndex = -1;
    triggers[1]!.append(icon);
    icon.focus();
    press(icon, 'ArrowDown');
    expect(document.activeElement).toBe(triggers[2]);
  });

  const editables: ReadonlyArray<readonly [string, () => HTMLElement]> = [
    ['input', () => document.createElement('input')],
    ['form-associated custom element', () => document.createElement('zz-accordion-nested-face')],
    ['textarea', () => document.createElement('textarea')],
    [
      'contenteditable',
      () => {
        const div = document.createElement('div');
        div.setAttribute('contenteditable', 'true');
        return div;
      },
    ],
  ];

  describe.each(editables)('nested %s', (_name, make) => {
    it.each(['ArrowDown', 'ArrowUp', 'Home', 'End'])(
      '%s inside a trigger is neither handled nor cancelled',
      (k) => {
        const { triggers } = mount();
        const field = make();
        triggers[0]!.append(field);
        field.tabIndex = 0;
        field.focus();
        expect(press(field, k).defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(field);
      }
    );

    it.each(['ArrowDown', 'ArrowUp', 'Home', 'End'])(
      '%s inside a panel is neither handled nor cancelled',
      (k) => {
        const { panels, triggers } = mount({ value: 'a' });
        const field = make();
        panels[0]!.append(field);
        field.tabIndex = 0;
        field.focus();
        expect(press(field, k).defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(field);
        expect(document.activeElement).not.toBe(triggers[1]);
      }
    );
  });

  it('a key from a nested accordion inside a panel is handled by the inner accordion only', () => {
    const outer = mount({ value: 'a' });
    const inner = mount();
    outer.panels[0]!.append(inner.el);
    inner.triggers[0]!.focus();
    const event = press(inner.triggers[0]!, 'ArrowDown');
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(inner.triggers[1]);
    // The outer accordion's triggers never took focus.
    expect(outer.triggers).not.toContain(document.activeElement);
    const icon = document.createElement('span');
    inner.triggers[1]!.append(icon);
    press(icon, 'End');
    expect(document.activeElement).toBe(inner.triggers[2]);
  });
});
