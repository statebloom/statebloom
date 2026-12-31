// @vitest-environment happy-dom
// The edit dialog as a keyboard user meets it: opened, after a failed save, and after a second try.
// `npm run verify` runs this file, because its own scan sees only the page as it loads. happy-dom has no
// layout, so check contrast in a browser.
import { screen, waitFor, within } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { cleanup } from '@statebloom/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { openTaskDialog } from './task-dialog';
import { tasks } from './task-store';

// Longer than the stand-in server takes.
const SAVED = { timeout: 3000 };

async function violations(): Promise<string[]> {
  return (await axe.run(document.body)).violations.map(({ id }) => id);
}

const task = () => tasks()[0]!;

async function openDialog() {
  openTaskDialog(task());
  const dialog = await screen.findByRole('dialog', { name: 'Edit task' });
  return {
    dialog,
    save: within(dialog).getByRole('button', { name: 'Save' }),
    title: within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Title' }),
    user: userEvent.setup(),
  };
}

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('the edit dialog', () => {
  it('takes the focus when it opens, and has no violations', async () => {
    const { dialog, title } = await openDialog();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(title.value).toBe(task().title);
    expect(await violations()).toEqual([]);
  });

  it('names the field that is empty, and saves nothing', async () => {
    const before = task();
    const { dialog, save, title, user } = await openDialog();
    await user.clear(title);
    await user.click(save);
    expect(within(dialog).getAllByText(/Enter a title\./).length).toBeGreaterThan(0);
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(await violations()).toEqual([]);
    expect(task()).toEqual(before);
  });

  it('keeps the text after a failed save, says so once, and saves at the second try', async () => {
    const before = task().title;
    const { dialog, save, title, user } = await openDialog();
    await user.clear(title);
    await user.type(title, 'This will fail');
    // A click, not Enter: user-event submits a form with Enter only through a button inside it, unlike a browser.
    await user.click(save);

    const alert = await within(dialog).findByRole('alert', undefined, SAVED);
    expect(alert.textContent).toContain('The server did not save this task.');
    expect(within(dialog).getAllByRole('alert')).toHaveLength(1);
    expect(title.value).toBe('This will fail');
    expect(task().title).toBe(before);
    expect(await violations()).toEqual([]);

    await user.click(save);
    await waitFor(() => expect(dialog.isConnected).toBe(false), SAVED);
    expect(task().title).toBe('This will fail');
  });
});
