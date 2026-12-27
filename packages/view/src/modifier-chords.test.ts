// Alt, Ctrl and Meta chords on navigation keys belong to the browser and the system (Alt+Left and
// Cmd+Left are history back), so no composite widget may cancel or act on them. Synthetic events: a
// real chord would navigate the test page.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineAccordion } from './accordion.js';
import { defineCombobox, type ComboboxElement } from './overlays/combobox.js';
import { defineCommand, type CommandElement } from './overlays/command-element.js';
import { defineContextMenu } from './overlays/context-menu-element.js';
import { defineMenu } from './overlays/menu-element.js';
import { defineMenubar } from './overlays/menubar-element.js';
import { defineSelect } from './overlays/select.js';
import { shownText } from './overlays/select.test.support.js';
import { defineRadioGroup } from './radio-group.js';
import { MountHost } from './reactive-controller.js';
import { defineResizable } from './resizable.js';
import { RovingTabindexController } from './roving-tabindex-controller.js';
import { defineToggleGroup } from './toggle-group.js';

beforeAll(() => {
  defineAccordion();
  defineCombobox();
  defineCommand();
  defineContextMenu();
  defineMenu();
  defineMenubar();
  defineRadioGroup();
  defineResizable();
  defineSelect();
  defineToggleGroup();
});

afterEach(() => {
  document.body.replaceChildren();
});

function press(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...init });
  target.dispatchEvent(event);
  return event;
}

function render(markup: string): (selector: string) => HTMLElement {
  document.body.innerHTML = markup;
  return (selector) => document.querySelector<HTMLElement>(selector)!;
}

const MENU = `<sb-menu><button data-menu-trigger>Actions</button>
  <div data-menu-content><button data-menu-item>One</button><button data-menu-item>Two</button></div>
</sb-menu>`;
const CONTEXT_MENU = `<sb-context-menu><div data-context-menu-trigger>Row</div>
  <div data-context-menu-content><button data-context-menu-item>One</button><button data-context-menu-item>Two</button></div>
</sb-context-menu>`;
const MENUBAR = `<sb-menubar aria-label="App">
  <button data-menubar-item>File</button><div data-menu-content><button data-menu-item>New</button><button data-menu-item>Open</button></div>
  <button data-menubar-item>Edit</button><div data-menu-content><button data-menu-item>Cut</button></div>
</sb-menubar>`;
const SELECT = `<sb-select><sb-select-trigger>Choose</sb-select-trigger><sb-select-content>
  <sb-select-item value="a">A</sb-select-item><sb-select-item value="b">B</sb-select-item>
</sb-select-content></sb-select>`;

/** Focus `el` and return it: the element the keys are pressed on. */
function focused(el: HTMLElement): HTMLElement {
  el.focus();
  return el;
}

function mountCombobox(): HTMLElement {
  const el = document.createElement('sb-combobox') as ComboboxElement;
  el.label = 'City';
  el.options = ['Berlin', 'Madrid'].map((label) => ({ label, value: label }));
  document.body.append(el);
  return focused(el.querySelector('input')!);
}

function mountCommand(): HTMLElement {
  const el = document.createElement('sb-command') as CommandElement;
  el.items = ['One', 'Two'].map((label) => ({ id: label, label }));
  el.label = 'Commands';
  document.body.append(el);
  return focused(el.querySelector('input')!);
}

function mountRoving(): HTMLElement {
  const $ = render('<div id="list"><div>One</div><div>Two</div></div>');
  const list = $('#list');
  const host = new MountHost(() => {});
  new RovingTabindexController(host, {
    container: () => list,
    items: () => [...list.children] as HTMLElement[],
  });
  host.connect();
  return focused(list.firstElementChild as HTMLElement);
}

interface Widget {
  readonly keys: readonly string[];
  readonly mount: () => HTMLElement;
  readonly name: string;
}

const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

const WIDGETS: readonly Widget[] = [
  {
    keys: ARROWS,
    mount: () =>
      focused(
        render(
          '<sb-radio-group><sb-radio value="a">A</sb-radio><sb-radio value="b">B</sb-radio></sb-radio-group>'
        )('sb-radio')
      ),
    name: 'radio group',
  },
  {
    keys: ['ArrowLeft', 'ArrowRight', 'Home', 'End'],
    mount: () =>
      focused(
        render(
          '<sb-toggle-group><sb-toggle value="a">A</sb-toggle><sb-toggle value="b">B</sb-toggle></sb-toggle-group>'
        )('sb-toggle')
      ),
    name: 'toggle group',
  },
  {
    keys: ['ArrowUp', 'ArrowDown', 'Home', 'End'],
    mount: () => {
      const item = (value: string): string =>
        `<sb-accordion-item value="${value}"><sb-accordion-trigger>${value}</sb-accordion-trigger><sb-accordion-panel>…</sb-accordion-panel></sb-accordion-item>`;
      return focused(
        render(`<sb-accordion>${item('a')}${item('b')}</sb-accordion>`)('sb-accordion-trigger')
      );
    },
    name: 'accordion',
  },
  {
    keys: ['ArrowLeft', 'ArrowRight', 'Home', 'End'],
    mount: () =>
      focused(
        render(
          '<sb-resizable aria-label="Panes" value="30"><div data-resizable-pane></div><div data-resizable-handle></div><div data-resizable-pane></div></sb-resizable>'
        )('[data-resizable-handle]')
      ),
    name: 'resizable',
  },
  { keys: ['ArrowUp', 'ArrowDown', 'Home', 'End'], mount: mountRoving, name: 'roving controller' },
  {
    keys: ['ArrowDown'],
    mount: () => {
      const input = mountCombobox();
      press(input, 'ArrowDown');
      return input;
    },
    name: 'open combobox',
  },
  { keys: ['ArrowUp', 'ArrowDown'], mount: mountCommand, name: 'command palette' },
  {
    keys: ['ArrowUp', 'ArrowDown'],
    mount: () => focused(render(MENU)('[data-menu-trigger]')),
    name: 'menu trigger',
  },
  {
    keys: ['ArrowUp', 'ArrowDown', 'Home', 'End'],
    mount: () => {
      const $ = render(MENU);
      $('[data-menu-trigger]').click();
      return $('[data-menu-item]');
    },
    name: 'open menu',
  },
  {
    keys: ['ArrowUp', 'ArrowDown', 'Home', 'End'],
    mount: () => {
      const $ = render(CONTEXT_MENU);
      press($('[data-context-menu-trigger]'), 'Enter');
      return $('[data-context-menu-item]');
    },
    name: 'open context menu',
  },
  {
    keys: [...ARROWS, 'Home', 'End'],
    mount: () => focused(render(MENUBAR)('[data-menubar-item]')),
    name: 'closed menubar',
  },
  {
    keys: [...ARROWS, 'Home', 'End'],
    mount: () => {
      const $ = render(MENUBAR);
      press(focused($('[data-menubar-item]')), 'ArrowDown');
      return $('[data-menu-item]');
    },
    name: 'open menubar',
  },
  {
    keys: ['PageUp', 'PageDown', 'ArrowDown', 'Home', 'End'],
    mount: () => {
      const trigger = focused(render(SELECT)('sb-select-trigger'));
      press(trigger, 'ArrowDown');
      return trigger;
    },
    name: 'open select',
  },
];

const CHORDS: ReadonlyArray<KeyboardEventInit> = [
  { altKey: true },
  { ctrlKey: true },
  { metaKey: true },
];

describe.each(WIDGETS)('$name', ({ keys, mount }) => {
  it.each(keys)('handles %s alone and leaves its Alt, Ctrl and Meta chords alone', (key) => {
    const target = mount();
    const before = document.body.innerHTML;
    const active = document.activeElement;
    for (const chord of CHORDS) {
      expect(press(target, key, chord).defaultPrevented).toBe(false);
      expect(document.body.innerHTML).toBe(before);
      expect(document.activeElement).toBe(active);
    }
    expect(press(target, key).defaultPrevented).toBe(true);
  });
});

describe('closed select', () => {
  it.each([
    ['ArrowDown', { ctrlKey: true }],
    ['ArrowDown', { metaKey: true }],
    ['ArrowUp', { ctrlKey: true }],
    ['ArrowUp', { metaKey: true }],
  ])('leaves %s with %o alone', (key, chord) => {
    const trigger = render(SELECT)('sb-select-trigger');
    expect(press(trigger, key, chord).defaultPrevented).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it.each(['ArrowDown', 'ArrowUp'])('opens on Alt+%s, as a native select does', (key) => {
    const trigger = render(SELECT)('sb-select-trigger');
    expect(press(trigger, key, { altKey: true }).defaultPrevented).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('combobox', () => {
  const chosen = (input: HTMLElement): string => (input as HTMLInputElement).value;

  it.each(['ArrowDown', 'ArrowUp'])(
    'opens on Alt+%s and leaves its Ctrl and Meta chords',
    (key) => {
      const input = mountCombobox();
      for (const chord of [{ ctrlKey: true }, { metaKey: true }, { altKey: true, ctrlKey: true }]) {
        expect(press(input, key, chord).defaultPrevented).toBe(false);
        expect(input.getAttribute('aria-expanded')).toBe('false');
      }
      expect(press(input, key, { altKey: true }).defaultPrevented).toBe(true);
      expect(input.getAttribute('aria-expanded')).toBe('true');
    }
  );

  it('selects the highlighted option and closes on Alt+ArrowUp', () => {
    const input = mountCombobox();
    press(input, 'ArrowDown');
    press(input, 'ArrowDown');
    expect(press(input, 'ArrowUp', { altKey: true }).defaultPrevented).toBe(true);
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(chosen(input)).toBe('Madrid');
  });

  it('only closes on Alt+ArrowUp when nothing is highlighted', () => {
    const input = mountCombobox() as HTMLInputElement;
    input.value = 'zzz';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    press(input, 'ArrowUp', { altKey: true });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(chosen(input)).toBe('zzz');
  });
});

describe('Option+Tab, which moves focus in Safari', () => {
  it('still closes an open menu', () => {
    const $ = render(MENU);
    $('[data-menu-trigger]').click();
    expect(press($('[data-menu-item]'), 'Tab', { altKey: true }).defaultPrevented).toBe(false);
    expect($('[data-menu-content]').hidden).toBe(true);
  });

  it('still commits and closes an open select', () => {
    const $ = render(SELECT);
    const trigger = focused($('sb-select-trigger'));
    press(trigger, 'ArrowDown');
    press(trigger, 'Tab', { altKey: true });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(shownText(trigger)).toBe('A');
  });
});
