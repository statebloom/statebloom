// @vitest-environment happy-dom
// What the "Keyboard shortcuts" page says each of its samples (./shortcuts.ts) does.
import { defineCommand } from '@statebloom/view/overlays';
import { afterEach, expect, it, onTestFinished } from 'vitest';
import {
  bindNavigation,
  inboxKeys,
  NewNote,
  NoteToolbar,
  singleKeys,
  unsaved,
} from './shortcuts.js';

afterEach(() => {
  document.body.replaceChildren();
});

function press(target: EventTarget, init: KeyboardEventInit): void {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, composed: true, ...init })
  );
}
const mod = /mac/i.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

it('runs one action from the button, the shortcut and the command list, under one rule', async () => {
  defineCommand();
  const toolbar = new NoteToolbar();
  document.body.append(toolbar);
  const [save, add] = toolbar.querySelectorAll('button');
  const row = () => toolbar.querySelector('[role="gridcell"]');
  expect(save!.disabled).toBe(true);
  expect(row()?.getAttribute('aria-disabled')).toBe('true');
  expect(add!.getAttribute('aria-keyshortcuts')).toBe('N');

  press(document.body, { code: 'KeyN', key: 'n' });
  add!.click();
  expect(unsaved()).toBe(2);
  expect(save!.disabled).toBe(false);
  await Promise.resolve();
  expect(row()?.getAttribute('aria-disabled')).toBe('false');

  press(document.body, { code: 'KeyS', key: 's', ...mod });
  expect(unsaved()).toBe(0);
  expect(save!.disabled).toBe(true);
});

it('follows the settings of the user', () => {
  let opened = 0;
  onTestFinished(bindNavigation(() => (opened += 1)));
  const type = (keys: string): void => {
    for (const key of keys) press(document.body, { code: `Key${key.toUpperCase()}`, key });
  };
  type('gi');
  inboxKeys.set('b');
  type('b');
  expect(opened).toBe(2);
  singleKeys.set(false);
  type('b');
  expect(opened).toBe(2);
});

it('works only in the component it is scoped to', () => {
  const note = new NewNote();
  document.body.append(note);
  press(document.body, { code: 'Enter', key: 'Enter', ...mod });
  expect(note.querySelector('p')!.textContent).toBe('');
  press(note.querySelector('textarea')!, { code: 'Enter', key: 'Enter', ...mod });
  expect(note.querySelector('p')!.textContent).toBe('Sent');
});
