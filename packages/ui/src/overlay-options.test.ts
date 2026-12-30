// What `dispose()` of a dialog or drawer ends: the templates in its body and footer, and its handle.
import './test-setup.js';
import { afterEach, expect, it } from 'vitest';
import { html, ref } from '@statebloom/view';
import { openAlertDialog, openDialog, type DialogHandle, type DialogOptions } from './dialog.js';
import { openDrawer } from './drawer.js';

afterEach(() => document.body.replaceChildren());

const openers: readonly (readonly [string, (options: DialogOptions) => DialogHandle])[] = [
  ['openDialog()', openDialog],
  ['openAlertDialog()', (options) => openAlertDialog({ ...options, description: 'Sure?' })],
  ['openDrawer()', (options) => openDrawer({ ...options, placement: 'inline-end' })],
];

it.each(openers)('dispose() of %s disconnects its content, once and for good', (_name, open) => {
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
  expect(overlay.isConnected).toBe(false);
  expect(seen).toEqual(['body gone', 'action gone']);
  handle.dispose();
  expect(seen).toHaveLength(2);

  handle.update({ actions: [], body: content('late'), heading: 'Late' });
  expect(seen).toHaveLength(2);
  expect(overlay.heading).toBe('Upload');
  expect((overlay.body as HTMLElement).textContent).toContain('body');
});
