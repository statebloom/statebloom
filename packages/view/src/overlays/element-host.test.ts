// The tag of the elements here that take properties, as a host sees it: what is assigned before the tag
// is defined is used, and `hidden` and the host's own `display` beat the element's.
import { html } from 'lit-html';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineResizable } from '../resizable.js';
import { defineCombobox } from './combobox.js';
import { defineCommand } from './command-element.js';
import { defineOverlay } from './overlay-element.js';
import { definePopover } from './popover-element.js';
import { defineTooltip } from './tooltip-element.js';

const noop = (): void => {};
const early = new Map<string, HTMLElement>();
const EARLY: ReadonlyArray<readonly [tag: string, properties: object]> = [
  ['sb-combobox', { configuration: { label: 'City', options: [] } }],
  ['sb-command', { configuration: { items: [], label: 'Actions' } }],
  ['sb-overlay', { configuration: { content: html`Body`, onClose: noop, title: 'Rename' } }],
  ['sb-popover', { align: 'end' }],
  ['sb-tooltip', { placement: 'bottom' }],
];

beforeAll(() => {
  for (const [tag, properties] of EARLY) {
    const element = Object.assign(document.createElement(tag), properties);
    document.body.append(element);
    early.set(tag, element);
  }
  defineCombobox();
  defineCommand();
  defineOverlay();
  definePopover();
  defineResizable();
  defineTooltip();
});
afterEach(() => document.body.replaceChildren());

const shown = (element: HTMLElement): boolean => element.getClientRects().length > 0;

describe('properties assigned before the tag is defined', () => {
  it('configure a combobox and a command list, which take later ones too', () => {
    const combobox = early.get('sb-combobox') as HTMLElementTagNameMap['sb-combobox'];
    expect(combobox.querySelector('label')?.textContent).toContain('City');
    combobox.configuration = { label: 'Town', options: [] };
    expect(combobox.querySelector('label')?.textContent).toContain('Town');
    const command = early.get('sb-command') as HTMLElementTagNameMap['sb-command'];
    expect(command.querySelector('input')?.getAttribute('aria-label')).toBe('Actions');
    command.configuration = { items: [], label: 'Commands' };
    expect(command.querySelector('input')?.getAttribute('aria-label')).toBe('Commands');
  });

  it('open an overlay', () => {
    expect(early.get('sb-overlay')!.innerHTML).toContain('Rename');
  });

  it('keep a popover alignment and a tooltip placement', () => {
    expect(early.get('sb-popover')).toMatchObject({ align: 'end' });
    expect(early.get('sb-tooltip')).toMatchObject({ placement: 'bottom' });
    expect(document.createElement('sb-popover').align).toBe('center');
    expect(document.createElement('sb-tooltip').placement).toBe('top');
  });
});

describe('an overlay configured before it is in the document', () => {
  it('opens when it is inserted, and stays closed when only moved after a close', () => {
    const overlay = document.createElement('sb-overlay');
    overlay.configuration = {
      content: document.createElement('p'),
      onClose: noop,
      title: 'Rename',
    };
    document.body.append(overlay);
    const dialog = overlay.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    overlay.querySelector<HTMLElement>('[data-overlay-close]')!.click();
    expect(dialog.open).toBe(false);
    document.body.prepend(overlay);
    expect(dialog.open).toBe(false);
  });
});

describe.each([
  ['sb-combobox', { configuration: { label: 'City', options: [] } }],
  ['sb-command', { configuration: { items: [], label: 'Actions' } }],
  ['sb-resizable', { innerHTML: '<div data-resizable-pane>a</div>', ariaLabel: 'Panes' }],
] as const)('the display of <%s>', (tag, properties) => {
  const mount = (prepare: (element: HTMLElement) => void = noop): HTMLElement => {
    const element: HTMLElement = Object.assign(document.createElement(tag), properties);
    prepare(element);
    document.body.append(element);
    return element;
  };

  it('gives way to `hidden`', async () => {
    const element = mount((unconnected) => {
      unconnected.hidden = true;
    });
    expect(shown(element)).toBe(false);
    element.hidden = false;
    await expect.poll(() => shown(element)).toBe(true);
    const { display } = getComputedStyle(element);
    element.hidden = true;
    await expect.poll(() => shown(element)).toBe(false);
    element.hidden = false;
    await expect.poll(() => getComputedStyle(element).display).toBe(display);
  });

  it('gives way to a display the host writes, and returns once it is cleared', async () => {
    const { display } = getComputedStyle(mount());
    const element = mount((unconnected) => {
      unconnected.style.display = 'none';
    });
    expect(shown(element)).toBe(false);
    element.style.display = '';
    await expect.poll(() => getComputedStyle(element).display).toBe(display);
  });
});
