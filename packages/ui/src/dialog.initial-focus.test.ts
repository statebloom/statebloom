// Where focus goes when a dialog or drawer opens must not scroll it: in a long text the first Tab stop
// of the body is the action at its end (#665).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { html } from '@statebloom/view';
import { openAlertDialog, openDialog, type DialogOptions } from './dialog.js';
import { openDrawer } from './drawer.js';

let sheet: HTMLLinkElement;
let handle: { destroy: () => void } | undefined;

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
});

const terms = html`${Array.from({ length: 80 }, (_, line) => html`<p>Clause ${line}</p>`)}`;
const base = {
  heading: 'Terms',
  description: 'Read them before you accept.',
  actions: [{ id: 'accept', label: 'Accept', onSelect: () => undefined }],
  onClose: () => undefined,
} satisfies DialogOptions;

const openers = {
  'dialog()': (options: DialogOptions) => openDialog(options),
  'openAlertDialog()': (options: DialogOptions) =>
    openAlertDialog({ ...options, description: options.description! }),
  'drawer() at the end': (options: DialogOptions) =>
    openDrawer({ ...options, placement: 'inline-end' }),
  'drawer() at the bottom': (options: DialogOptions) =>
    openDrawer({ ...options, placement: 'block-end' }),
};

async function opened(): Promise<{ content: HTMLElement; surface: HTMLDialogElement }> {
  await expect.poll(() => document.querySelector('dialog[open]')).not.toBeNull();
  const frame = Promise.withResolvers<number>();
  requestAnimationFrame(() => requestAnimationFrame(frame.resolve));
  await frame.promise;
  const surface = document.querySelector<HTMLDialogElement>('dialog[open]')!;
  return { surface, content: surface.querySelector<HTMLElement>('[data-dialog-content]')! };
}

/** Whether all of `element` shows inside each of `boxes`. */
function inView(element: Element, ...boxes: Element[]): boolean {
  const own = element.getBoundingClientRect();
  return boxes.every((box) => {
    const outer = box.getBoundingClientRect();
    return own.top >= outer.top - 1 && own.bottom <= outer.bottom + 1;
  });
}

describe.each([
  ['1,280 by 800', 1280, 800],
  ['320 by 256', 320, 256],
])('initial focus at %s', (_size, width, height) => {
  beforeAll(async () => {
    await page.viewport(width, height);
  });

  it.each(Object.entries(openers))(
    '%s with a long text starts at the top, on the close button',
    async (_name, open) => {
      handle = open({ ...base, body: terms });
      const { surface, content } = await opened();

      expect([content.scrollTop, surface.scrollTop]).toEqual([0, 0]);
      const focused = document.activeElement!;
      expect(focused.hasAttribute('data-dialog-close')).toBe(true);
      expect(inView(focused, surface)).toBe(true);
    }
  );
});

describe('initial focus at 1,280 by 800', () => {
  beforeAll(async () => {
    await page.viewport(1280, 800);
  });

  it.each(Object.entries(openers))(
    '%s that fits focuses the first Tab stop of the body',
    async (_name, open) => {
      handle = open({ ...base, body: 'One clause.' });
      await opened();

      expect(document.activeElement?.id).toBe('accept');
    }
  );

  it('keeps initialFocus on an element further down', async () => {
    handle = openDialog({
      ...base,
      body: html`${terms}<button id="last">Last</button>`,
      initialFocus: 'last',
    });
    const { content } = await opened();

    const focused = document.activeElement!;
    expect(focused.id).toBe('last');
    expect(inView(focused, content)).toBe(true);
  });

  it('takes initialFocus to an action under a long text', async () => {
    handle = openDialog({ ...base, body: terms, initialFocus: 'accept' });
    const { content } = await opened();

    expect(document.activeElement?.id).toBe('accept');
    expect(content.scrollTop).toBe(0);
  });

  it('keeps autofocus on an element further down', async () => {
    handle = openDialog({ ...base, body: html`${terms}<button autofocus id="last">Last</button>` });
    const { content } = await opened();

    const focused = document.activeElement!;
    expect(focused.id).toBe('last');
    expect(inView(focused, content)).toBe(true);
  });

  it('does not focus the action under a text that ends just below the fold', async () => {
    await page.viewport(1280, 800);
    const tall = document.createElement('div');
    tall.style.height = '800px';
    handle = openDialog({ ...base, body: tall });
    await opened();

    expect(document.activeElement?.hasAttribute('data-dialog-close')).toBe(true);
  });

  it('takes the close button when the first Tab stop is below the fold of its own scroller', async () => {
    const box = document.createElement('div');
    box.style.cssText = 'max-height: 100px; overflow: auto';
    box.innerHTML = '<div style="height: 400px"></div><a href="#terms">Full text</a>';
    handle = openDialog({ ...base, body: box });
    await opened();

    expect(box.scrollTop).toBe(0);
    expect(document.activeElement?.hasAttribute('data-dialog-close')).toBe(true);
  });

  it('focuses the content, at its top, when there is no close button to take focus', async () => {
    const hidden = document.createElement('style');
    hidden.textContent = '[data-dialog-close] { display: none }';
    document.body.append(hidden);
    handle = openDialog({ ...base, body: terms });
    const { content } = await opened();

    expect(content.scrollTop).toBe(0);
    expect(document.activeElement).toBe(content);
  });
});
