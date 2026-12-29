// The first press after a drag of selected text. WebKit on macOS announces it with a `pointermove` in place
// of a `pointerdown` (#1041), so there the real input below takes that path; elsewhere it is an ordinary
// press. The last tests replay the event itself in every engine.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineCombobox } from './overlays/combobox.js';
import { defineContextMenu } from './overlays/context-menu-element.js';
import { defineMenu } from './overlays/menu-element.js';
import { defineMenubar } from './overlays/menubar-element.js';
import { defineOverlay } from './overlays/overlay-element.js';
import { defineSelect } from './overlays/select.js';
import { listenPress } from './press-start.js';
import { defineResizable, type ResizableElement } from './resizable.js';
import { createTable } from './table.js';

beforeAll(() => {
  defineCombobox();
  defineContextMenu();
  defineOverlay();
  defineMenu();
  defineMenubar();
  defineResizable();
  defineSelect();
});
afterEach(() => document.body.replaceChildren());

const $ = <E extends HTMLElement>(selector: string): E => document.querySelector<E>(selector)!;

/** Drags the selected text of `source` onto `target`. WebKit on macOS does that only when the press on the
 * text is held, so this blocks the page during it. */
async function dragText(source: Element, target: Element): Promise<void> {
  getSelection()!.selectAllChildren(source);
  const hold = (): void => {
    const end = performance.now() + 400;
    while (performance.now() < end);
  };
  addEventListener('pointerdown', hold, { capture: true, once: true });
  await userEvent.dragAndDrop(source, target);
  getSelection()!.removeAllRanges();
}

const TEXT = '<p id="text" style="font-size:30px;width:300px">Some text to drag</p>';
const AWAY = '<p id="away" style="margin-top:300px;width:300px;height:40px">Elsewhere</p>';
const page = (html: string): void => {
  document.body.innerHTML = TEXT + html + AWAY;
};

describe('the first press after a drag of selected text', () => {
  it.each([
    [
      'menu',
      `<sb-menu><button data-menu-trigger data-opener>Open</button>
        <div data-menu-content><button data-menu-item>Rename</button></div></sb-menu>`,
    ],
    [
      'menubar',
      `<sb-menubar><button data-menubar-item data-opener>File</button>
        <div data-menu-content><button data-menu-item>New</button></div></sb-menubar>`,
    ],
    [
      'context menu',
      `<sb-context-menu><button data-context-menu-trigger data-opener>Row</button>
        <div data-context-menu-content><button data-context-menu-item>Rename</button></div></sb-context-menu>`,
    ],
    [
      'select',
      `<sb-select><sb-select-trigger data-opener>Size</sb-select-trigger>
        <sb-select-content><sb-select-item value="s">Small</sb-select-item></sb-select-content></sb-select>`,
    ],
  ])('outside an open %s closes it', async (_name, html) => {
    page(html);
    await dragText($('#text'), $('#away'));
    const opener = $('[data-opener]');
    opener.focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(opener.getAttribute('aria-expanded')).toBe('true'));

    await userEvent.click($('#away'));
    expect(opener.getAttribute('aria-expanded')).toBe('false');
  });

  it('outside an open combobox closes it', async () => {
    page('');
    const combobox = document.createElement('sb-combobox');
    Object.assign(combobox, { label: 'City', options: [{ label: 'Berlin', value: 'ber' }] });
    $('#text').after(combobox);
    const input = $('[data-combobox-input]');
    await dragText($('#text'), $('#away'));
    input.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(input.getAttribute('aria-expanded')).toBe('true');

    await userEvent.click($('#away'));
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('on the trigger of an open context menu closes it and does not open it again', async () => {
    page(`<sb-context-menu><button data-context-menu-trigger>Row</button>
      <div data-context-menu-content><button data-context-menu-item>Rename</button></div></sb-context-menu>`);
    const trigger = $('[data-context-menu-trigger]');
    await dragText($('#text'), $('#away'));
    trigger.focus();
    await userEvent.keyboard('{Enter}');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await userEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('on the backdrop closes a dialog in which the text was dragged', async () => {
    page('');
    const body = document.createElement('div');
    body.innerHTML = '<p id="inside">Text in the dialog</p><p id="target">More of it</p>';
    document.body.append(
      Object.assign(document.createElement('sb-overlay'), { body, heading: 'Rename', open: true })
    );
    const surface = $<HTMLDialogElement>('dialog[open]');
    await dragText($('#inside'), $('#target'));

    await userEvent.click(document.documentElement, { force: true, position: { x: 5, y: 5 } });
    await vi.waitFor(() => expect(surface.open).toBe(false));
  });

  it('on the handle of a resizable drags it', async () => {
    page(`<sb-resizable aria-label="Panes" value="30" style="width:400px;height:100px">
      <div data-resizable-pane></div><div data-resizable-handle style="width:10px"></div>
      <div data-resizable-pane></div></sb-resizable>`);
    const host = $<ResizableElement>('sb-resizable');
    const handle = $('[data-resizable-handle]');
    const settled: number[] = [];
    host.addEventListener('size-change', (event) => {
      const { dragging, value } = (event as CustomEvent<{ dragging: boolean; value: number }>)
        .detail;
      if (!dragging) settled.push(Math.round(value));
    });
    await dragText($('#text'), $('#away'));

    await userEvent.dragAndDrop(handle, host, { targetPosition: { x: 240, y: 50 } });
    expect(settled).toHaveLength(1);
    expect(settled[0]).toBeGreaterThan(50);
    expect(document.activeElement).toBe(handle);
    expect(handle.hasAttribute('data-dragging')).toBe(false);
    // The drag has ended: a move without a button changes nothing.
    await userEvent.hover(host, { position: { x: 100, y: 50 } });
    expect(Math.round(host.value)).toBe(settled[0]);
  });

  it('on a row of a table hands the focus from the header to the rows', async () => {
    page('<div id="grid" style="width:400px"></div>');
    const container = $('#grid');
    const table = createTable<{ id: string }>({
      caption: 'Tasks',
      columns: [{ cell: (row) => row.id, header: 'ID', key: 'id', sortable: true }],
      container,
      rowHeight: 30,
      viewportHeight: 120,
    });
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    table.apply({ result: { count: 3, rows, start: 0 }, type: 'reset' });
    await dragText($('#text'), $('#away'));
    const grid = $('[role="grid"]');
    const active = (): string | null | undefined =>
      document.getElementById(grid.getAttribute('aria-activedescendant')!)?.getAttribute('role');
    grid.focus();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(active()).toBe('columnheader');

    await userEvent.click($('[data-rowindex="1"]'));
    expect(active()).not.toBe('columnheader');
    expect(document.querySelector('[role="columnheader"][data-active-cell]')).toBeNull();
    table.destroy();
  });
});

describe('listenPress', () => {
  const heard = (type: string, init: PointerEventInit): number => {
    const target = document.createElement('div');
    const onPress = vi.fn();
    const stop = listenPress(target, onPress);
    target.dispatchEvent(new PointerEvent(type, init));
    stop();
    target.dispatchEvent(new PointerEvent(type, init));
    return onPress.mock.calls.length;
  };

  it.each([
    ['a pointerdown', 'pointerdown', { button: 0, buttons: 1 }],
    ['the pointermove WebKit sends for the main button', 'pointermove', { button: 0, buttons: 1 }],
    ['the one it sends for the right button', 'pointermove', { button: 2, buttons: 2 }],
  ])('hears %s, once', (_name, type, init) => {
    expect(heard(type, init)).toBe(1);
  });

  it.each([
    ['a hover move', { button: -1, buttons: 0 }],
    ['a move of a drag', { button: -1, buttons: 1 }],
    ['a second button pressed', { button: 0, buttons: 3 }],
    ['one of two buttons let go', { button: 0, buttons: 2 }],
  ])('does not hear %s', (_name, init) => {
    expect(heard('pointermove', init)).toBe(0);
  });
});
