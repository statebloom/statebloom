// The options of the elements without a declaration that are an attribute and a property: the same
// reading of both, and a write after connect takes effect.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineAccordion } from '../accordion.js';
import { capture } from '../diagnostics.js';
import { defineResizable } from '../resizable.js';
import { defineToggleGroup } from '../toggle-group.js';
import { defineContextMenu } from './context-menu-element.js';
import { defineMenu, type MenuElement } from './menu-element.js';
import { definePopover, type PopoverElement } from './popover-element.js';
import { toast } from './toast.js';
import { defineToaster } from './toaster-element.js';
import { defineTooltip, type TooltipElement } from './tooltip-element.js';

beforeAll(() => {
  defineAccordion();
  defineToggleGroup();
  defineContextMenu();
  defineMenu();
  definePopover();
  defineResizable();
  defineToaster();
  defineTooltip();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

/** `markup` in the middle of the page, so that a popup has room on every side. */
function mount<E extends HTMLElement>(markup: string): E {
  const holder = document.createElement('div');
  holder.style.cssText = 'position: fixed; left: 40%; top: 40%';
  holder.innerHTML = markup;
  document.body.append(holder);
  return holder.firstElementChild as E;
}

const placedAt = (content: Element, placement: string): Promise<void> =>
  vi.waitFor(() => expect(content.getAttribute('data-placement')).toBe(placement));

describe('placement and align', () => {
  const popups = [
    {
      initial: 'bottom-start',
      markup:
        '<sb-menu><button data-menu-trigger>Actions</button><div data-menu-content><button data-menu-item>Archive</button></div></sb-menu>',
      open: (el: HTMLElement) => el.querySelector('button')!.click(),
      tag: 'sb-menu',
    },
    {
      initial: 'bottom-start',
      markup:
        '<sb-context-menu><button data-context-menu-trigger>Files</button><div data-context-menu-content><button data-context-menu-item>Rename</button></div></sb-context-menu>',
      open: (el: HTMLElement) => el.querySelector('button')!.click(),
      tag: 'sb-context-menu',
    },
    {
      initial: 'top',
      markup:
        // A fixed width: in a wide font the text has no room at the left, and the popup flips.
        '<sb-tooltip><button data-tooltip-trigger>Delete</button><div data-tooltip-content style="width: 100px">Cannot be undone</div></sb-tooltip>',
      open: (el: HTMLElement) => el.querySelector('button')!.focus(),
      tag: 'sb-tooltip',
    },
  ];

  it.each(popups)(
    '$tag moves its open popup for a write of either form',
    async ({ initial, markup, open }) => {
      const el = mount<MenuElement | TooltipElement>(markup);
      open(el);
      const content = el.lastElementChild!;
      await placedAt(content, initial);
      el.setAttribute('placement', 'right');
      expect(el.placement).toBe('right');
      await placedAt(content, 'right');
      el.placement = 'left';
      await placedAt(content, 'left');
      // Not reflected, and a value that is no placement gives the default, as from the attribute.
      expect(el.getAttribute('placement')).toBe('right');
      el.setAttribute('placement', 'up');
      expect(el.placement).toBe(initial);
      await placedAt(content, initial);
    }
  );

  it('sb-popover moves its open content for a write of either form', async () => {
    const el = mount<PopoverElement>(
      '<sb-popover><button data-popover-trigger>Share</button><div data-popover-content style="width: 100px">Link</div></sb-popover>'
    );
    el.show();
    const content = el.lastElementChild!;
    await placedAt(content, 'bottom');
    el.setAttribute('align', 'start');
    await placedAt(content, 'bottom-start');
    el.align = 'end';
    await placedAt(content, 'bottom-end');
    el.removeAttribute('align');
    expect(el.align).toBe('center');
  });

  it('keeps a property written before the upgrade over the attribute', () => {
    const el = document.createElement('zz-late-menu') as MenuElement;
    el.setAttribute('placement', 'right');
    el.placement = 'left';
    customElements.define('zz-late-menu', class extends customElements.get('sb-menu')! {});
    document.body.append(el);
    expect(el.placement).toBe('left');
  });
});

describe('sb-toaster duration', () => {
  it('follows a write of the property, and gives the default for an unusable one', () => {
    vi.useFakeTimers();
    const el = mount<HTMLElementTagNameMap['sb-toaster']>('<sb-toaster></sb-toaster>');
    toast.success('Saved');
    el.duration = 1000;
    expect(el.hasAttribute('duration')).toBe(false);
    vi.advanceTimersByTime(999);
    expect(el.textContent).toContain('Saved');
    vi.advanceTimersByTime(1);
    expect(el.textContent).not.toContain('Saved');
    el.duration = -1;
    expect(el.duration).toBe(5000);
    el.setAttribute('duration', 'off');
    expect(el.duration).toBe('off');
  });
});

describe('sb-resizable step button labels', () => {
  it('follow a write of the property as of the attribute', () => {
    const el = mount<HTMLElementTagNameMap['sb-resizable']>(
      '<sb-resizable aria-label="Split"><div data-resizable-pane>A</div><div data-resizable-handle></div><div data-resizable-pane>B</div></sb-resizable>'
    );
    const decrease = el.querySelector('[data-resizable-step="decrease"]')!;
    el.decreaseLabel = 'Narrower';
    expect(decrease.getAttribute('aria-label')).toBe('Narrower');
    el.setAttribute('decrease-label', 'Smaller');
    expect([el.decreaseLabel, decrease.getAttribute('aria-label')]).toEqual(['Smaller', 'Smaller']);
    el.removeAttribute('decrease-label');
    expect(decrease.getAttribute('aria-label')).toBe('Decrease size');
  });
});

describe('a value a compound element cannot use', () => {
  it.each([
    ['sb-accordion', 'type', 'many', 'single'],
    ['sb-toggle-group', 'type', '', 'single'],
    ['sb-toggle-group', 'orientation', 'up', 'horizontal'],
    ['sb-resizable', 'orientation', 'up', 'vertical'],
    ['sb-resizable', 'min', '20%', 10],
    ['sb-resizable', 'max', 'wide', 90],
    ['sb-resizable', 'step', '0', 5],
    ['sb-menu', 'placement', 'up', 'bottom-start'],
    ['sb-context-menu', 'placement', 'up', 'bottom-start'],
    ['sb-tooltip', 'placement', 'up', 'top'],
    ['sb-popover', 'align', 'middle', 'center'],
    ['sb-toaster', 'duration', 'never', 5000],
  ] as const)('%s reports %s="%s" once and uses the default', (tag, name, value, fallback) => {
    const { events, stop } = capture();
    const el = mount<HTMLElement & Record<string, unknown>>(`<${tag} ${name}="${value}"></${tag}>`);
    el.setAttribute(name, value);
    stop();
    expect(el[name]).toBe(fallback);
    expect(events.filter((event) => event.code === 'SB302').map((event) => event.message)).toEqual([
      expect.stringContaining(`<${tag}> cannot use "${value}" as "${name}"`),
    ]);
  });

  it('is silent for an empty number and a cleared property', () => {
    const { events, stop } = capture();
    const el = mount<HTMLElementTagNameMap['sb-resizable']>('<sb-resizable min=""></sb-resizable>');
    el.orientation = '' as 'vertical';
    stop();
    expect([el.min, el.orientation]).toEqual([10, 'vertical']);
    expect(events.filter((event) => event.code === 'SB302')).toEqual([]);
  });
});

describe('a property HTML does not reflect', () => {
  it.each([
    ['sb-accordion', 'type', 'multiple'],
    ['sb-accordion', 'collapsible', true],
    ['sb-accordion-item', 'value', 'a'],
    ['sb-toggle-group', 'type', 'multiple'],
    ['sb-toggle-group', 'orientation', 'vertical'],
    ['sb-toggle', 'value', 'a'],
    ['sb-resizable', 'min', 20],
    ['sb-resizable', 'orientation', 'horizontal'],
  ] as const)('%s keeps a write of %s without the attribute', (tag, name, value) => {
    const el = mount<HTMLElement & Record<string, unknown>>(`<${tag}></${tag}>`);
    el[name] = value;
    // A move connects it again, which reads no attribute over the write.
    document.body.append(el);
    expect(el[name]).toBe(value);
    expect(el.hasAttribute(name)).toBe(false);
  });
});
