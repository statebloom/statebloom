// Development reports each control of both packages that has no accessible name (SB405), once, with
// the fix for that element. How a name is worked out is compared with the engines in
// `packages/view/src/name-check.browser.test.ts`.
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as overlays from '@statebloom/view/overlays';
import * as primitives from '@statebloom/view/primitives';
import * as table from '@statebloom/view/table';
import * as virtualList from '@statebloom/view/virtual-list';
import * as forms from './forms/index.js';
import * as ui from './index.js';

beforeAll(() => {
  for (const [name, register] of [primitives, table, virtualList, overlays, ui, forms].flatMap(
    (entry) => Object.entries(entry as Record<string, unknown>)
  )) {
    // A function that registers an element has a default for every argument; `defineView` has none.
    if (/^define[A-Z]/.test(name) && typeof register === 'function' && register.length === 0) {
      (register as () => void)();
    }
  }
});

/** The messages of the name check since the test began. */
let reports: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  reports = [];
  const { warn } = console;
  vi.spyOn(console, 'warn').mockImplementation((message: unknown, ...rest) => {
    if (String(message).startsWith('[SB405]')) reports.push(String(message));
    else warn(message, ...rest);
  });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Long enough for the check, which runs two tasks after an element arrives. */
const checked = (): Promise<unknown> => vi.advanceTimersByTimeAsync(20);

type Options = Readonly<Record<string, unknown>>;

/** Put `markup` in the page and set `options` on its `[data-it]`, in one task. */
function mount(markup: string, options: Options = {}): HTMLElement {
  const host = document.createElement('div');
  document.body.append(host);
  host.innerHTML = markup;
  const el = host.querySelector<HTMLElement>('[data-it]')!;
  Object.assign(el, options);
  return el;
}

const icon = '<svg aria-hidden="true" width="16" height="16"><path d="M0 0h16v16H0z"/></svg>';
const choices = [{ label: 'A', value: 'a' }];
const column = { cell: (row: string) => row, header: 'Name', key: 'name' };
const grid = { columns: [column], rowHeight: 20, rowId: (row: string) => row, rows: ['one'] };

interface Row {
  readonly element: string;
  /** What the message says to do. */
  readonly fix: string;
  readonly markup: string;
  /** What names the element, over `options`. */
  readonly named: { readonly markup?: string; readonly options?: Options };
  readonly options?: Options;
}

const labelled = (markup: string): { markup: string } => ({
  markup: `<label for="it">Name</label>${markup.replace('data-it', 'data-it id="it"')}`,
});

const rows: readonly Row[] = [
  {
    element: 'sb-button around a button',
    fix: 'write text in the <button>',
    markup: `<sb-button data-it><button>${icon}</button></sb-button>`,
    named: { markup: `<sb-button data-it><button aria-label="Save">${icon}</button></sb-button>` },
  },
  {
    element: 'sb-input',
    fix: 'set label on <sb-input>, set labelledby',
    markup: '<sb-input data-it></sb-input>',
    named: { options: { label: 'Email' } },
  },
  {
    element: 'sb-input around an input',
    fix: 'wrap the <input> in a <label>',
    markup: '<sb-input data-it><input></sb-input>',
    named: { markup: '<sb-input data-it><label>Email <input></label></sb-input>' },
  },
  {
    element: 'sb-textarea',
    fix: 'set label on <sb-textarea>',
    markup: '<sb-textarea data-it></sb-textarea>',
    named: labelled('<sb-textarea data-it></sb-textarea>'),
  },
  {
    element: 'sb-file-input',
    fix: 'set label on <sb-file-input>',
    markup: '<sb-file-input data-it></sb-file-input>',
    named: labelled('<sb-file-input data-it></sb-file-input>'),
  },
  {
    element: 'sb-number-input',
    fix: 'set label on <sb-number-input>',
    markup: '<sb-number-input data-it></sb-number-input>',
    named: labelled('<sb-number-input data-it></sb-number-input>'),
  },
  {
    element: 'sb-otp-input',
    fix: 'set label on <sb-otp-input>',
    markup: '<sb-otp-input data-it></sb-otp-input>',
    named: { options: { label: 'Code' } },
  },
  {
    element: 'sb-checkbox',
    fix: 'set label on <sb-checkbox>',
    markup: '<sb-checkbox data-it></sb-checkbox>',
    named: { markup: '<label>Accept <sb-checkbox data-it></sb-checkbox></label>' },
  },
  {
    element: 'sb-checkbox-group',
    fix: 'set label on <sb-checkbox-group>, or point a <label for> at it',
    markup: '<sb-checkbox-group data-it></sb-checkbox-group>',
    named: { options: { label: 'Plans' } },
    options: { items: choices },
  },
  {
    element: 'sb-switch',
    fix: 'set label on <sb-switch>',
    markup: '<sb-switch data-it></sb-switch>',
    named: {
      markup:
        '<span id="heading">Alerts</span><sb-switch data-it labelledby="heading"></sb-switch>',
    },
  },
  {
    element: 'sb-slider',
    fix: 'set label on <sb-slider>',
    markup: '<sb-slider data-it></sb-slider>',
    named: { options: { label: 'Volume' } },
  },
  {
    element: 'sb-slider with a range, whose thumbs have built-in names',
    fix: 'set label on <sb-slider>',
    markup: '<sb-slider data-it mode="range"></sb-slider>',
    named: labelled('<sb-slider data-it mode="range"></sb-slider>'),
  },
  {
    element: 'sb-date-picker, whose trigger shows its value',
    fix: 'set label on <sb-date-picker>',
    markup: '<sb-date-picker data-it locale="en-US"></sb-date-picker>',
    named: { options: { label: 'Due' } },
  },
  {
    element: 'sb-combobox',
    fix: 'set label on <sb-combobox>',
    markup: '<sb-combobox data-it></sb-combobox>',
    named: { options: { label: 'City' } },
    options: { options: choices },
  },
  {
    element: 'sb-command',
    fix: 'set label on <sb-command>',
    markup: '<sb-command data-it></sb-command>',
    named: { options: { label: 'Commands' } },
    options: { items: [], label: ' ' },
  },
  {
    element: 'sb-tabs',
    fix: 'set label or labelledby on <sb-tabs>',
    markup: '<sb-tabs data-it></sb-tabs>',
    named: { options: { label: 'Views' } },
    options: { tabs: [{ content: 'A', value: 'a' }], value: 'a' },
  },
  {
    element: 'a tab of sb-tabs',
    fix: 'give every entry of the tabs of <sb-tabs> text',
    markup: '<sb-tabs data-it label="Views"></sb-tabs>',
    named: { options: { tabs: [{ content: 'A', value: 'a' }] } },
    options: { tabs: [{ content: '', value: 'a' }], value: 'a' },
  },
  {
    element: 'sb-table',
    fix: 'set caption on <sb-table>',
    markup: '<sb-table data-it></sb-table>',
    named: { options: { caption: 'People' } },
    options: { ...grid, caption: ' ' },
  },
  {
    element: 'sb-virtual-list',
    fix: 'set label on <sb-virtual-list>',
    markup: '<sb-virtual-list data-it style="height: 100px"></sb-virtual-list>',
    named: { options: { label: 'People' } },
    options: { ...grid, label: ' ' },
  },
  {
    element: 'sb-overlay',
    fix: 'set heading on <sb-overlay>',
    markup: '<sb-overlay data-it></sb-overlay>',
    named: { options: { heading: 'Terms' } },
    options: { body: 'Text', heading: ' ', open: true },
  },
  {
    element: 'sb-select',
    fix: 'point a <label for> at the <sb-select> around it',
    markup: `<sb-select data-it><sb-select-trigger>Choose</sb-select-trigger><sb-select-content>
      <sb-select-item value="a">A</sb-select-item></sb-select-content></sb-select>`,
    named:
      labelled(`<sb-select data-it><sb-select-trigger>Choose</sb-select-trigger><sb-select-content>
      <sb-select-item value="a">A</sb-select-item></sb-select-content></sb-select>`),
  },
  {
    element: 'sb-radio-group',
    fix: 'point a <label for> at <sb-radio-group>',
    markup: '<sb-radio-group data-it><sb-radio value="a">A</sb-radio></sb-radio-group>',
    named: labelled('<sb-radio-group data-it><sb-radio value="a">A</sb-radio></sb-radio-group>'),
  },
  {
    element: 'sb-radio',
    fix: 'write text in the radio',
    markup: `<sb-radio-group aria-label="Plan"><sb-radio data-it value="a">${icon}</sb-radio></sb-radio-group>`,
    named: {
      markup:
        '<sb-radio-group aria-label="Plan"><sb-radio data-it value="a">A</sb-radio></sb-radio-group>',
    },
  },
  {
    element: 'sb-toggle',
    fix: 'write text in the button',
    markup: `<sb-toggle data-it>${icon}</sb-toggle>`,
    named: { markup: '<sb-toggle data-it><img alt="Bold" src="data:,"></sb-toggle>' },
  },
  {
    element: 'sb-toggle-group',
    fix: 'set aria-label or aria-labelledby on <sb-toggle-group>',
    markup: '<sb-toggle-group data-it><sb-toggle value="a">A</sb-toggle></sb-toggle-group>',
    named: {
      markup:
        '<sb-toggle-group data-it aria-label="Style"><sb-toggle value="a">A</sb-toggle></sb-toggle-group>',
    },
  },
  {
    element: 'sb-accordion-trigger',
    fix: 'write text in the button',
    markup: `<sb-accordion><sb-accordion-item value="a"><sb-accordion-trigger data-it>${icon}</sb-accordion-trigger><sb-accordion-panel>Text</sb-accordion-panel></sb-accordion-item></sb-accordion>`,
    named: {
      markup: `<sb-accordion><sb-accordion-item value="a"><sb-accordion-trigger data-it><svg role="img"><title>More</title></svg></sb-accordion-trigger><sb-accordion-panel>Text</sb-accordion-panel></sb-accordion-item></sb-accordion>`,
    },
  },
  {
    element: 'sb-menubar',
    fix: 'set aria-label or aria-labelledby on <sb-menubar>',
    markup:
      '<sb-menubar data-it><button data-menubar-item>File</button><div data-menu-content><button data-menu-item>New</button></div></sb-menubar>',
    named: {
      markup:
        '<sb-menubar data-it aria-label="Main"><button data-menubar-item>File</button><div data-menu-content><button data-menu-item>New</button></div></sb-menubar>',
    },
  },
  {
    element: 'the trigger of sb-menu',
    fix: 'write text in the button',
    markup: `<sb-menu data-it><button data-menu-trigger>${icon}</button><div data-menu-content><button data-menu-item>New</button></div></sb-menu>`,
    named: {
      markup:
        '<sb-menu data-it><button data-menu-trigger>Open</button><div data-menu-content><button data-menu-item>New</button></div></sb-menu>',
    },
  },
  {
    element: 'the trigger of sb-popover',
    fix: 'write text in the button',
    markup: `<sb-popover data-it><button data-popover-trigger>${icon}</button><div data-popover-content>Text</div></sb-popover>`,
    named: {
      markup:
        '<sb-popover data-it><button data-popover-trigger>Open</button><div data-popover-content>Text</div></sb-popover>',
    },
  },
  {
    element: 'the trigger of sb-tooltip',
    fix: 'write text in the button',
    markup: `<sb-tooltip data-it><button data-tooltip-trigger>${icon}</button><div data-tooltip-content>Save plan</div></sb-tooltip>`,
    named: {
      markup: `<sb-tooltip data-it><button data-tooltip-trigger aria-label="Save">${icon}</button><div data-tooltip-content>Save plan</div></sb-tooltip>`,
    },
  },
  {
    element: 'the trigger of sb-context-menu',
    fix: 'write text in the button',
    markup:
      '<sb-context-menu data-it><div data-context-menu-trigger style="height: 20px"></div><div data-context-menu-content><button data-context-menu-item>New</button></div></sb-context-menu>',
    named: {
      markup:
        '<sb-context-menu data-it><div data-context-menu-trigger>File</div><div data-context-menu-content><button data-context-menu-item>New</button></div></sb-context-menu>',
    },
  },
  {
    element: 'sb-resizable',
    fix: 'set aria-label or aria-labelledby on <sb-resizable>',
    markup:
      '<sb-resizable data-it><div data-resizable-pane>1</div><div data-resizable-handle></div><div data-resizable-pane>2</div></sb-resizable>',
    named: {
      markup:
        '<sb-resizable data-it aria-label="Panes"><div data-resizable-pane>1</div><div data-resizable-handle></div><div data-resizable-pane>2</div></sb-resizable>',
    },
  },
  {
    element: 'a field of sb-declarative-form',
    fix: 'give every field of the <sb-declarative-form> a label',
    markup: '<sb-declarative-form data-it></sb-declarative-form>',
    named: { options: { fields: [{ kind: 'input', label: 'Name', name: 'name' }] } },
    options: {
      cancelLabel: 'Cancel',
      commit: () => {},
      fields: [{ kind: 'input', label: '', name: 'name' }],
      initialValues: { name: '' },
      parse: (data: unknown) => ({ data, success: true }),
      submitLabel: 'Save',
    },
  },
];

describe.each(rows)('$element', (row) => {
  it('is reported once while it has no name, with the fix', async () => {
    const el = mount(row.markup, row.options);
    await checked();
    expect(reports, reports.join('\n')).toHaveLength(1);
    expect(reports[0]).toContain('has no accessible name');
    expect(reports[0]).toContain(row.fix);
    // Drawn again, it is not reported again.
    el.setAttribute('class', 'again');
    el.remove();
    document.body.append(el);
    await checked();
    expect(reports).toHaveLength(1);
  });

  it('is not reported once it has a name', async () => {
    mount(row.named.markup ?? row.markup, { ...row.options, ...row.named.options });
    await checked();
    expect(reports).toEqual([]);
  });
});

describe('the menu of sb-context-menu', () => {
  const open = (trigger: string, content = ''): void => {
    const el = mount(
      `<sb-context-menu data-it><button ${trigger} data-context-menu-trigger>Actions</button><div ${content} data-context-menu-content><button data-context-menu-item>New</button></div></sb-context-menu>`
    );
    (el as overlays.ContextMenuElement).show();
  };

  it('is reported when only the trigger text could name it, with a fix that works', async () => {
    open('');
    await checked();
    expect(reports, reports.join('\n')).toHaveLength(1);
    expect(reports[0]).toContain(
      'set aria-label or aria-labelledby on its [data-context-menu-content] or on the trigger'
    );
  });

  it.each([
    ['its content', '', 'aria-label="File"'],
    ['the trigger', 'aria-label="File"', ''],
  ])('takes a name from %s', async (_from, trigger, content) => {
    open(trigger, content);
    await checked();
    expect(reports).toEqual([]);
  });
});

describe('when the check looks', () => {
  const slider = (): HTMLElement => mount('<sb-slider data-it></sb-slider>');

  it('counts a name added in the same task, in a microtask or in an effect task', async () => {
    const same = slider();
    const micro = slider();
    const effect = slider();
    same.setAttribute('label', 'Volume');
    queueMicrotask(() => micro.setAttribute('label', 'Volume'));
    // A framework's effects run in a task it queues while it inserts, as React does.
    const channel = new MessageChannel();
    const ran = new Promise<void>((resolve) => {
      channel.port1.onmessage = () => {
        effect.setAttribute('label', 'Volume');
        resolve();
      };
    });
    channel.port2.postMessage(null);
    await ran;
    channel.port1.close();
    await checked();
    expect(reports).toEqual([]);
  });

  it.each([
    ['hidden', 'hidden', (el: HTMLElement) => el.removeAttribute('hidden')],
    ['inert', 'inert', (el: HTMLElement) => el.removeAttribute('inert')],
    [
      'defer-hydration',
      'defer-hydration',
      (el: HTMLElement) => el.removeAttribute('defer-hydration'),
    ],
    [
      'out of sight by CSS',
      'style="visibility: hidden"',
      (el: HTMLElement) => el.removeAttribute('style'),
    ],
  ])('waits while the element is %s', async (_case, attribute, show) => {
    const el = mount(`<sb-slider data-it ${attribute}></sb-slider>`);
    await checked();
    expect(reports).toEqual([]);
    show(el);
    await checked();
    expect(reports).toHaveLength(1);
  });

  it('forgets an element that left the page', async () => {
    const el = mount('<sb-slider data-it hidden></sb-slider>');
    await checked();
    el.remove();
    await checked();
    el.removeAttribute('hidden');
    await checked();
    expect(reports).toEqual([]);
  });

  it('counts a name from ElementInternals', async () => {
    const Base = customElements.get('sb-toggle')!;
    class Bold extends Base {
      connectedCallback(): void {
        (Base.prototype as { connectedCallback(): void }).connectedCallback.call(this);
        (
          this as unknown as { ariaDefaults: { internals: ElementInternals } }
        ).ariaDefaults.internals.ariaLabel = 'Bold';
      }
    }
    customElements.define('names-bold-toggle', Bold);
    document.body.append(new Bold());
    await checked();
    expect(reports).toEqual([]);
  });
});
