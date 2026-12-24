// How a framework puts an element together: it writes what it knows as a property when the element has
// one of that name, and it may insert the element before the children it needs.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineAccordion } from './accordion.js';
import {
  defineContextMenu,
  defineMenu,
  defineMenubar,
  definePopover,
  defineSelect,
  defineTooltip,
} from './overlays/index.js';
import { defineRadioGroup } from './radio-group.js';
import { defineResizable } from './resizable.js';
import { defineToggleGroup } from './toggle-group.js';

interface Compound {
  readonly check: (root: HTMLElement) => Promise<void>;
  readonly html: string;
  readonly properties: Readonly<Record<string, object>>;
  readonly tag: string;
}

const property = (element: HTMLElement, name: string): unknown => Reflect.get(element, name);

/** What a host writes on each compound element whose attribute has a property of the same name. */
const COMPOUNDS: readonly Compound[] = [
  {
    check: async (root) => {
      const [first, second] = root.querySelectorAll<HTMLElement>('sb-accordion-trigger');
      second!.click(); // disabled
      expect(second!.getAttribute('aria-expanded')).toBe('false');
      await userEvent.click(first!);
      expect(property(root, 'value')).toBe('one');
      await userEvent.click(first!); // collapsible
      expect(property(root, 'value')).toBe('');
    },
    html: `<sb-accordion>
      <sb-accordion-item class="one"><sb-accordion-trigger>One</sb-accordion-trigger></sb-accordion-item>
      <sb-accordion-item class="two"><sb-accordion-trigger>Two</sb-accordion-trigger></sb-accordion-item>
    </sb-accordion>`,
    properties: {
      '.one': { value: 'one' },
      '.two': { disabled: true, value: 'two' },
      'sb-accordion': { collapsible: true, type: 'single' },
    },
    tag: 'sb-accordion',
  },
  {
    check: async (root) => {
      await userEvent.click(root.querySelector('.two')!);
      expect(property(root, 'value')).toBe('two');
    },
    html: `<sb-radio-group aria-label="Plan"><sb-radio class="one">One</sb-radio><sb-radio class="two">Two</sb-radio></sb-radio-group>`,
    properties: { '.one': { value: 'one' }, '.two': { value: 'two' } },
    tag: 'sb-radio-group',
  },
  {
    check: async (root) => {
      await userEvent.click(root.querySelector('.one')!);
      root.querySelector<HTMLElement>('.one')!.focus();
      await userEvent.keyboard('{ArrowDown}{Enter}');
      expect(property(root, 'values')).toEqual(['one', 'two']);
    },
    html: `<sb-toggle-group aria-label="Style"><sb-toggle class="one">One</sb-toggle><sb-toggle class="two">Two</sb-toggle></sb-toggle-group>`,
    properties: {
      '.one': { value: 'one' },
      '.two': { value: 'two' },
      'sb-toggle-group': { orientation: 'vertical', type: 'multiple' },
    },
    tag: 'sb-toggle-group',
  },
  {
    check: async (root) => {
      await userEvent.click(root.querySelector('sb-select-trigger')!);
      await userEvent.click(root.querySelector('.two')!);
      expect(property(root, 'value')).toBe('two');
    },
    html: `<sb-select><sb-select-trigger aria-label="City">City</sb-select-trigger>
      <sb-select-content aria-label="City"><sb-select-item class="one">One</sb-select-item><sb-select-item class="two">Two</sb-select-item></sb-select-content></sb-select>`,
    properties: { '.one': { value: 'one' }, '.two': { value: 'two' } },
    tag: 'sb-select',
  },
  {
    check: async (root) => {
      const handle = root.querySelector<HTMLElement>('[data-resizable-handle]')!;
      expect(handle.getAttribute('aria-valuemin')).toBe('20');
      expect(handle.getAttribute('aria-valuemax')).toBe('60');
      handle.focus();
      await userEvent.keyboard('{ArrowUp}');
      expect(property(root, 'value')).toBe(43);
    },
    html: `<sb-resizable aria-label="Folders"><div data-resizable-pane>A</div><div data-resizable-handle></div><div data-resizable-pane>B</div></sb-resizable>`,
    properties: { 'sb-resizable': { max: 60, min: 20, orientation: 'horizontal', step: 7 } },
    tag: 'sb-resizable',
  },
];

function assemble({ html, properties }: Compound): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = html;
  for (const [selector, values] of Object.entries(properties)) {
    Object.assign(container.querySelector(selector)!, values);
  }
  return container.firstElementChild as HTMLElement;
}

const early = new Map<string, HTMLElement>();

beforeAll(() => {
  for (const compound of COMPOUNDS) early.set(compound.tag, assemble(compound));
  document.body.append(...early.values());
  defineAccordion();
  defineRadioGroup();
  defineToggleGroup();
  defineResizable();
  defineSelect();
  defineMenu();
  defineMenubar();
  defineContextMenu();
  definePopover();
  defineTooltip();
});
afterEach(() => document.body.replaceChildren());

describe.each(COMPOUNDS)('<$tag>', (compound) => {
  it('takes as properties what its markup takes as attributes', async () => {
    const root = assemble(compound);
    document.body.append(root);
    await compound.check(root);
  });

  it('takes them before the tags are defined', async () => {
    const root = early.get(compound.tag)!;
    document.body.append(root);
    await compound.check(root);
  });
});

it('removes the attribute when the property is cleared', () => {
  const item = document.createElement('sb-accordion-item');
  item.disabled = true;
  expect(item.hasAttribute('disabled')).toBe(true);
  item.disabled = false;
  expect(item.hasAttribute('disabled')).toBe(false);
});

describe('an element inserted before its parts', () => {
  const insert = (tag: string, parts: string): HTMLElement => {
    const element = document.createElement(tag);
    document.body.append(element);
    element.insertAdjacentHTML('beforeend', parts);
    return element;
  };
  const MENU =
    '<button data-menu-trigger>Open</button><div data-menu-content><button data-menu-item>Copy</button></div>';

  it.each([
    ['sb-menu', MENU],
    [
      'sb-menubar',
      '<button data-menubar-item>Open</button><div data-menu-content><button data-menu-item>Copy</button></div>',
    ],
    [
      'sb-context-menu',
      '<div data-context-menu-trigger>Open</div><div data-context-menu-content><button data-context-menu-item>Copy</button></div>',
    ],
    [
      'sb-popover',
      '<button data-popover-trigger>Open</button><div data-popover-content aria-label="Share"><button>Copy</button></div>',
    ],
    [
      'sb-tooltip',
      '<button data-tooltip-trigger>Open</button><div data-tooltip-content>Copy</div>',
    ],
  ])('<%s> works once they are there', async (tag, parts) => {
    const element = insert(tag, parts);
    await Promise.resolve();
    (element.firstElementChild as HTMLElement).focus();
    if (tag !== 'sb-tooltip') await userEvent.keyboard('{Enter}');
    await expect.poll(() => element.lastElementChild!.matches(':popover-open')).toBe(true);
  });

  it('is wired once when it left and returned before it had looked', async () => {
    const element = insert('sb-menu', MENU);
    element.remove();
    await Promise.resolve();
    document.body.append(element);
    await userEvent.click(element.querySelector('button')!);
    expect(element.lastElementChild!.matches(':popover-open')).toBe(true);
  });
});
