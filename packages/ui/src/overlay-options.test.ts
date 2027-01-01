// What `dispose()` of a dialog or drawer ends: the templates in its body and footer, and its handle.
import './test-setup.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html, ref } from '@statebloom/view';
import { openAlertDialog, openDialog, type DialogHandle, type DialogOptions } from './dialog.js';
import { openDrawer } from './drawer.js';

afterEach(() => document.body.replaceChildren());

const openers: readonly (readonly [string, (options: DialogOptions) => DialogHandle])[] = [
  ['openDialog()', openDialog],
  ['openAlertDialog()', (options) => openAlertDialog({ ...options, description: 'Sure?' })],
  ['openDrawer()', (options) => openDrawer({ ...options, placement: 'inline-end' })],
];

it.each(openers)(
  'dispose() of %s disconnects its content, once and for good',
  async (_name, open) => {
    const seen: string[] = [];
    const watch = (name: string) =>
      ref((element) => void seen.push(`${name} ${element === undefined ? 'gone' : 'there'}`));
    const content = (name: string) => html`<span ${watch(name)}>${name}</span>`;
    const handle = open({
      actions: [{ id: 'ok', label: content('action'), onSelect: () => undefined }],
      body: content('body'),
      heading: 'Upload',
      onClose: () => undefined,
    });
    const overlay = document.querySelector('sb-dialog')!;
    expect(seen).toEqual(['body there', 'action there']);
    seen.length = 0;

    handle.dispose();
    expect(overlay.open).toBe(false);
    expect(seen).toEqual(['body gone', 'action gone']);
    handle.dispose();
    expect(seen).toHaveLength(2);

    handle.update({ actions: [], body: content('late'), heading: 'Late' });
    expect(seen).toHaveLength(2);
    expect(overlay.heading).toBe('Upload');
    expect((overlay.body as HTMLElement).textContent).toContain('body');
    await expect.poll(() => overlay.isConnected).toBe(false);
  }
);

describe.each([false, true])('dispose() of openDialog(), reduced motion %s', (reduced) => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  });
  afterEach(() => vi.unstubAllGlobals());

  const openRename = (): DialogHandle =>
    openDialog({
      body: html`<input id="name" aria-label="Name" />`,
      heading: 'Rename',
      onClose: () => undefined,
    });

  it('gives the page its input and focus back at once, and removes the element after the fade', async () => {
    const button = document.createElement('button');
    button.textContent = 'Rename';
    const onClick = vi.fn();
    button.addEventListener('click', onClick);
    document.body.append(button);
    button.focus();
    const handle = openRename();
    const overlay = document.querySelector('sb-dialog')!;

    handle.dispose();
    expect(document.activeElement).toBe(button);
    const fade = overlay.querySelector('dialog')!.getAnimations();
    expect(fade.length).toBeGreaterThan(0);
    for (const animation of fade) animation.pause();
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(overlay.isConnected).toBe(true);

    for (const animation of fade) animation.finish();
    await expect.poll(() => overlay.isConnected).toBe(false);
  });

  it('opened again at once, the page has one of each id', () => {
    openRename().dispose();
    openRename();
    expect(document.querySelectorAll('#name')).toHaveLength(1);
    expect(document.getElementById('name')!.closest('dialog')!.open).toBe(true);
  });
});
