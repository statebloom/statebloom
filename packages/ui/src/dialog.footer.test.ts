// The panel of a dialog or drawer with the checked-in stylesheet: the footer of actions under the
// scrolling content, the two ways to restyle the panel, and the room of the focus ring (#535).
import './test-setup.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { html } from '@statebloom/view';
import { openAlertDialog, openDialog, type DialogOptions } from './dialog.js';
import { openDrawer } from './drawer.js';
import { input } from './input.js';

let handle: { destroy: () => void } | undefined;
let sheet: HTMLLinkElement;

beforeAll(async () => {
  sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = Promise.withResolvers<Event>();
  sheet.onload = loaded.resolve;
  sheet.onerror = loaded.reject;
  document.head.append(sheet);
  await loaded.promise;
});

afterAll(async () => {
  sheet.remove();
  await page.viewport(414, 896);
});

afterEach(() => {
  handle?.destroy();
  handle = undefined;
  document.body.replaceChildren();
  document.documentElement.removeAttribute('style');
});

const terms = html`${Array.from({ length: 60 }, (_, line) => html`<p>Clause ${line}</p>`)}
  <p id="end">The end.</p>`;

const base = {
  heading: 'Terms',
  description: 'Read them before you accept.',
  actions: [
    { id: 'decline', label: 'Decline', variant: 'outline', onSelect: () => undefined },
    { id: 'accept', label: 'Accept', onSelect: () => undefined },
  ],
  onClose: () => undefined,
} satisfies DialogOptions;

type Opener = (options: DialogOptions) => { destroy: () => void };
const openers: readonly (readonly [string, Opener, readonly string[]])[] = [
  ['dialog()', (options) => openDialog(options), ['tl', 'tr', 'br', 'bl']],
  [
    'openAlertDialog()',
    (options) => openAlertDialog({ ...options, description: options.description! }),
    ['tl', 'tr', 'br', 'bl'],
  ],
  [
    'drawer() at the start',
    (options) => openDrawer({ ...options, placement: 'inline-start' }),
    ['tr', 'br'],
  ],
  [
    'drawer() at the end',
    (options) => openDrawer({ ...options, placement: 'inline-end' }),
    ['tl', 'bl'],
  ],
  [
    'drawer() at the bottom',
    (options) => openDrawer({ ...options, placement: 'block-end' }),
    ['tl', 'tr'],
  ],
];

const CORNERS = {
  tl: 'border-top-left-radius',
  tr: 'border-top-right-radius',
  br: 'border-bottom-right-radius',
  bl: 'border-bottom-left-radius',
} as const;
const SIDES = ['top', 'right', 'bottom', 'left'] as const;

async function frames(): Promise<void> {
  const frame = Promise.withResolvers<number>();
  requestAnimationFrame(() => requestAnimationFrame(frame.resolve));
  await frame.promise;
}

async function opened(): Promise<{ content: HTMLElement; surface: HTMLDialogElement }> {
  await expect.poll(() => document.querySelector('dialog[open]')).not.toBeNull();
  await frames();
  for (const animation of document.getAnimations()) animation.finish();
  await frames();
  const surface = document.querySelector<HTMLDialogElement>('dialog[open]')!;
  return { surface, content: surface.querySelector<HTMLElement>('[data-dialog-content]')! };
}

/** Whether all of `element` shows inside `box`. */
function inside(element: Element, box: Element): boolean {
  const own = element.getBoundingClientRect();
  const outer = box.getBoundingClientRect();
  return own.top >= outer.top - 1 && own.bottom <= outer.bottom + 1;
}

describe.each(openers)('%s', (_name, open, rounded) => {
  beforeAll(async () => {
    await page.viewport(1280, 800);
  });

  it('takes padding, border and radius of each edge from one rule on rootClass', async () => {
    const style = document.createElement('style');
    style.textContent = '.mine { padding: 3px; border: 4px dotted red; border-radius: 1px }';
    document.body.append(style);
    handle = open({ ...base, body: 'One clause.', rootClass: 'mine' });
    const { surface } = await opened();

    const computed = getComputedStyle(surface);
    for (const side of SIDES) {
      expect(computed.getPropertyValue(`padding-${side}`)).toBe('3px');
      expect(computed.getPropertyValue(`border-${side}-width`)).toBe('4px');
      expect(computed.getPropertyValue(`border-${side}-style`)).toBe('dotted');
      expect(computed.getPropertyValue(`border-${side}-color`)).toBe('rgb(255, 0, 0)');
    }
    for (const corner of Object.values(CORNERS)) {
      expect(computed.getPropertyValue(corner)).toBe('1px');
    }
  });

  it('takes padding, border color and radius from the tokens', async () => {
    const root = document.documentElement.style;
    root.setProperty('--sb-dialog-padding', '5px');
    root.setProperty('--sb-border', 'rgb(0, 0, 255)');
    root.setProperty('--sb-radius-lg', '2px');
    handle = open({ ...base, body: 'One clause.' });
    const { surface } = await opened();

    const computed = getComputedStyle(surface);
    for (const side of SIDES) {
      expect(computed.getPropertyValue(`padding-${side}`)).toBe('5px');
      expect(computed.getPropertyValue(`border-${side}-color`)).toBe('rgb(0, 0, 255)');
    }
    for (const [corner, property] of Object.entries(CORNERS)) {
      expect(computed.getPropertyValue(property)).toBe(rounded.includes(corner) ? '2px' : '0px');
    }
  });

  it('keeps the actions in view under a body longer than the panel', async () => {
    handle = open({ ...base, body: terms });
    const { content, surface } = await opened();

    expect(content.scrollHeight).toBeGreaterThan(content.clientHeight);
    for (const id of ['decline', 'accept']) {
      expect(inside(document.getElementById(id)!, surface)).toBe(true);
    }
    content.scrollTop = content.scrollHeight;
    expect(inside(document.getElementById('accept')!, surface)).toBe(true);
    expect(inside(document.getElementById('end')!, content)).toBe(true);
  });

  it.each([
    ['at 320 by 256', 320, 256, ''],
    ['at 200% text', 640, 400, '200%'],
  ])(
    'lets the keyboard reach all of the body and every action %s',
    async (_state, width, height, fontSize) => {
      await page.viewport(width, height);
      document.documentElement.style.fontSize = fontSize;
      handle = open({ ...base, body: terms });
      const { content, surface } = await opened();
      await page.viewport(width, height);
      await frames();

      content.focus();
      await userEvent.keyboard('{End}');
      await expect.poll(() => inside(document.getElementById('end')!, surface)).toBe(true);
      for (const id of ['decline', 'accept']) {
        await userEvent.tab();
        const action = document.getElementById(id)!;
        expect(document.activeElement).toBe(action);
        await expect.poll(() => inside(action, surface)).toBe(true);
      }
      await page.viewport(1280, 800);
    }
  );
});

describe('the panel', () => {
  beforeAll(async () => {
    await page.viewport(1280, 800);
  });

  it('keeps name, description, Tab order, initial focus and focus return', async () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    handle = openDialog({ ...base, body: input({ label: 'Name', name: 'name' }) });
    const { surface } = await opened();

    await expect.element(surface).toHaveAccessibleName('Terms');
    await expect.element(surface).toHaveAccessibleDescription('Read them before you accept.');
    const stop = (): string => {
      const active = document.activeElement!;
      if (active.hasAttribute('data-dialog-close')) return 'close';
      if (active.hasAttribute('data-dialog-content')) return 'content';
      return active.id === 'decline' || active.id === 'accept' ? active.id : active.localName;
    };
    const stops = [stop()];
    for (let press = 0; press < 4; press += 1) {
      await userEvent.tab();
      stops.push(stop());
    }
    expect(stops).toEqual(['input', 'decline', 'accept', 'close', 'input']);
    handle.destroy();
    handle = undefined;
    expect(document.activeElement).toBe(opener);
  });

  it('gives a footer that an update adds, and takes it away again', async () => {
    const open = openDialog({ heading: 'Saved', message: 'Done.', onClose: () => undefined });
    handle = open;
    const { surface } = await opened();
    expect(surface.querySelector('[data-overlay-footer]')).toBeNull();

    open.update({ actions: base.actions });
    await expect
      .poll(() => surface.querySelectorAll(':scope > [data-overlay-footer] button').length)
      .toBe(2);
    open.update({ actions: [] });
    await expect.poll(() => surface.querySelector('[data-overlay-footer]')).toBeNull();
  });

  it.each([
    ['its id', { id: 'delete', label: html`<b>Delete</b>` }],
    ['its label', { label: 'Delete' }],
  ])('keeps the focus on an action, known by %s, when the one before goes', async (_by, action) => {
    const pressed: string[] = [];
    const actions = [
      { label: 'Retry', onSelect: () => void pressed.push('retry') },
      { ...action, onSelect: () => void pressed.push('delete') },
      { label: 'Close', onSelect: () => void pressed.push('close') },
    ];
    const open = openDialog({ ...base, actions });
    handle = open;
    const { surface } = await opened();
    const buttons = (): HTMLButtonElement[] => [
      ...surface.querySelectorAll<HTMLButtonElement>('[data-dialog-actions] button'),
    ];
    const focused = buttons()[1]!;
    focused.focus();

    open.update({ actions: actions.slice(1) });

    await expect.poll(() => buttons().length).toBe(2);
    expect(document.activeElement).toBe(focused);
    await expect.element(focused).toHaveAccessibleName('Delete');
    await userEvent.keyboard('{Enter}');
    expect(pressed).toEqual(['delete']);

    open.update({ actions });
    await expect.poll(() => buttons().length).toBe(3);
    expect(document.activeElement).toBe(focused);
  });

  it('cuts no focus ring of a control at the edge of the content', async () => {
    handle = openDialog({
      ...base,
      body: html`<button id="first" type="button" style="display:block;width:100%">First</button>
        ${terms}
        <button id="last" type="button" style="display:block;width:100%">Last</button>`,
    });
    const { content } = await opened();

    // 2px of ring around 2px of offset, which the content's own box must have room for.
    const uncut = (id: string): boolean => {
      const own = document.getElementById(id)!.getBoundingClientRect();
      const box = content.getBoundingClientRect();
      return (
        own.left - 4 >= box.left - 0.5 &&
        own.right + 4 <= box.right + 0.5 &&
        own.top - 4 >= box.top - 0.5 &&
        own.bottom + 4 <= box.bottom + 0.5
      );
    };
    expect(uncut('first')).toBe(true);
    document.getElementById('last')!.focus();
    await frames();
    expect(uncut('last')).toBe(true);
  });
});
