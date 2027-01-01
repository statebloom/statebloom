// A toast shown while a dialog is open is on top of it, so that a click on the toast is not one on the
// backdrop, which closes the dialog.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineDialog, type DialogElement } from './dialog.js';
import { toast } from './toast.js';
import { defineToaster } from './toaster.js';

beforeAll(() => {
  defineDialog();
  defineToaster();
});

afterEach(() => {
  // The toaster goes home when the overlay that hosts it leaves.
  for (const overlay of document.querySelectorAll('sb-dialog')) overlay.remove();
  document.body.replaceChildren();
});

/** A dialog on a text field that holds a value: it opens a second time, two frames later, to give the
 * field its focus. */
function openRename(): { field: HTMLInputElement; onClose: () => void; overlay: DialogElement } {
  const body = document.createElement('div');
  const field = document.createElement('input');
  field.value = 'Quarterly report';
  body.append(field);
  const overlay = document.createElement('sb-dialog');
  Object.assign(overlay, { body, heading: 'Rename', open: true });
  const onClose = vi.fn();
  overlay.addEventListener('dialog-close', onClose);
  document.body.append(overlay);
  return { field, onClose, overlay };
}

const dismissButton = (): HTMLElement =>
  document.querySelector<HTMLElement>('sb-toaster [data-toast-id] button')!;

function topmostAt(target: Element): Element | null {
  const { height, left, top, width } = target.getBoundingClientRect();
  return document.elementFromPoint(left + width / 2, top + height / 2);
}

describe('a toast over a dialog that opened on a filled field', () => {
  it.each(['before', 'after'])('raised %s the dialog opened, it can be dismissed', async (when) => {
    document.body.append(document.createElement('sb-toaster'));
    if (when === 'before') toast.error('Could not save');
    const { field, onClose, overlay } = openRename();
    await expect.poll(() => document.activeElement).toBe(field);
    if (when === 'after') toast.error('Could not save');

    // It is still on its way in.
    await expect.poll(() => topmostAt(dismissButton())).toBe(dismissButton());
    expect(document.activeElement).toBe(field);
    await userEvent.click(dismissButton());
    expect(dismissButton()).toBeNull();
    expect(overlay.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });
});
