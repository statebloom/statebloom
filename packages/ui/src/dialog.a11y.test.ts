// a11y coverage for the generic Dialog primitive. The behavior contract under test is split in two:
//
//   • What `DialogElement` owns (focus trap + restore, Escape via the native `cancel` event, the
//     backdrop coordinate hit-test, `aria-labelledby`/`aria-describedby`) is re-asserted here,
//     through the `openDialog()` seam: `openDialog()` composes these behaviors rather than reimplementing
//     them, and this file proves the composition. The element's own suite
//     (`packages/view/src/overlays/dialog.a11y.test.ts`) covers them at the element level.
//   • What `openDialog()` itself adds (the `role="dialog"` vs `role="alertdialog"` distinction, the
//     message/body/actions body shape, and the handle) is asserted only here.
//
// The `openDialog()` role assertion is also a guard: an `DialogElement` without `alert` must render no
// `role` at all (a native `<dialog>` opened with `showModal()` already exposes the
// implicit `dialog` role), so the element's other consumers render no explicit role.
import './test-setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { html } from '@statebloom/view';
import type { DialogElement } from '@statebloom/view/overlays';
import { taskEnd } from './declared.test.support.js';
import { openAlertDialog, openDialog, type DialogOptions } from './dialog.js';

afterEach(() => {
  document.body.replaceChildren();
});

const overlayOf = (): HTMLElement => document.body.querySelector<HTMLElement>('sb-dialog')!;
const dialogOf = (): HTMLDialogElement =>
  document.body.querySelector<HTMLDialogElement>('sb-dialog dialog')!;
const closeButtonOf = (): HTMLButtonElement =>
  document.body.querySelector<HTMLButtonElement>('[data-dialog-close]')!;

/** A dialog with a cancel/confirm footer — the canonical shape, and the one with enough focusables
 * for the Tab-wrap boundary assertions. */
function openConfirmShape(overrides: Partial<DialogOptions> = {}): {
  onCancel: ReturnType<typeof vi.fn>;
  onClose: ReturnType<typeof vi.fn>;
  onConfirm: ReturnType<typeof vi.fn>;
} {
  const onCancel = vi.fn();
  const onClose = vi.fn();
  const onConfirm = vi.fn();
  openDialog({
    actions: [
      { label: 'Cancel', onSelect: onCancel, variant: 'outline' },
      {
        label: 'Remove',
        onSelect: onConfirm,
        testId: 'button.confirm',
        tone: 'danger',
        variant: 'primary',
      },
    ],
    message: 'This cannot be undone.',
    onClose,
    testId: 'modal.confirm',
    heading: 'Remove Member',
    ...overrides,
  });
  return { onCancel, onClose, onConfirm };
}

/** jsdom's default `getBoundingClientRect()` is all-zero, which the backdrop coordinate hit-test reads
 * as "the click was inside the dialog". Give the dialog a real rect so inside/outside is meaningful. */
function stubDialogRect(element: HTMLDialogElement): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    bottom: 300,
    height: 200,
    left: 100,
    right: 300,
    toJSON: () => ({}),
    top: 100,
    width: 200,
    x: 100,
    y: 100,
  } as DOMRect);
}

describe('dialog() a11y', () => {
  it('renders an open, labelled native <dialog> carrying the supplied testId', () => {
    openConfirmShape();
    const element = dialogOf();
    const title = overlayOf().querySelector('h2')!;
    expect(element.hasAttribute('open')).toBe(true);
    expect(element.getAttribute('aria-labelledby')).toBe(title.id);
    expect(title.textContent).toContain('Remove Member');
    expect(element.getAttribute('data-testid')).toBe('modal.confirm');
  });

  // `<dialog>` + `showModal()` already maps to the implicit
  // `dialog` role, so an explicit attribute would be redundant.
  it('renders NO explicit role attribute — the native <dialog> implicit role stands', () => {
    openConfirmShape();
    expect(dialogOf().hasAttribute('role')).toBe(false);
  });

  it('renders the message as muted supporting copy inside the body stack', () => {
    openConfirmShape();
    const message = document.body.querySelector<HTMLElement>('[data-dialog-message]')!;
    expect(message.textContent).toContain('This cannot be undone.');
    expect(message.className).toContain('sb:text-text-muted');
    // The message is body copy, not the dialog's accessible description; `description` is.
    expect(dialogOf().hasAttribute('aria-describedby')).toBe(false);
  });

  it('wires an explicit description as the dialog aria-describedby', () => {
    openConfirmShape({ description: 'Membership ends immediately.' });
    const element = dialogOf();
    const description = document.body.querySelector<HTMLElement>('[data-overlay-description]')!;
    expect(description.textContent).toContain('Membership ends immediately.');
    expect(element.getAttribute('aria-describedby')).toBe(description.id);
  });

  it('renders arbitrary body content between the message and the actions', () => {
    openConfirmShape({ body: html`<p data-body>Extra detail.</p>` });
    expect(document.body.querySelector('[data-body]')!.textContent).toContain('Extra detail.');
  });

  it('renders each action as a button and invokes its onSelect', () => {
    const { onCancel, onConfirm } = openConfirmShape();
    const confirm = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="button.confirm"]'
    )!;
    expect(confirm.textContent).toContain('Remove');
    confirm.click();
    expect(onConfirm).toHaveBeenCalledTimes(1);

    const cancel = [...document.body.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Cancel'
    )!;
    cancel.click();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('omits the actions row entirely when no actions are supplied', () => {
    const onClose = vi.fn();
    openDialog({ message: 'Nothing to decide.', onClose, heading: 'Notice' });
    expect(document.body.querySelector('[data-dialog-actions]')).toBeNull();
  });

  describe('Escape dismiss', () => {
    it('closes on the native dialog cancel (Escape) event', () => {
      const { onClose } = openConfirmShape();
      dialogOf().dispatchEvent(new Event('cancel'));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not close on Escape when it is persistent', () => {
      const { onClose } = openConfirmShape({ persistent: true });
      // Cancelable, as the browser fires it while the page may still veto Escape.
      dialogOf().dispatchEvent(new Event('cancel', { cancelable: true }));
      expect(onClose).not.toHaveBeenCalled();
    });

    it('still closes via the explicit close control when it is persistent', () => {
      const { onClose } = openConfirmShape({ persistent: true });
      closeButtonOf().click();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  // `event.target === dialog` is also true for a click on the dialog's own padding, so the element
  // hit-tests the click coordinates against the dialog's rect. `openDialog()` composes the element's
  // backdrop handling rather than reimplementing it; asserting through the `openDialog()` seam keeps a
  // reimplementation from silently breaking it.
  describe('backdrop dismissal (coordinate hit-test)', () => {
    it('closes on a click whose coordinates fall outside the dialog surface', () => {
      const { onClose } = openConfirmShape();
      const element = dialogOf();
      stubDialogRect(element);
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does NOT close on a click landing on the dialog’s own padding', () => {
      const { onClose } = openConfirmShape();
      const element = dialogOf();
      stubDialogRect(element);
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 150, clientY: 150 }));
      expect(onClose).not.toHaveBeenCalled();
    });

    it('does not close on a genuine backdrop click when it is persistent', () => {
      const { onClose } = openConfirmShape({ persistent: true });
      const element = dialogOf();
      stubDialogRect(element);
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe('focus management', () => {
    it('moves focus inside the dialog on open', () => {
      openConfirmShape();
      expect(overlayOf().contains(document.activeElement)).toBe(true);
    });

    it('wraps Tab from the last focusable back to the first', () => {
      openConfirmShape();
      const element = dialogOf();
      const focusables = [...element.querySelectorAll<HTMLElement>('button, [tabindex="0"]')];
      const first = focusables[0]!;
      const last = focusables.at(-1)!;
      last.focus();
      expect(document.activeElement).toBe(last);
      last.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab' }));
      expect(document.activeElement).toBe(first);
    });

    it('wraps Shift+Tab from the first focusable back to the last', () => {
      openConfirmShape();
      const element = dialogOf();
      const focusables = [...element.querySelectorAll<HTMLElement>('button, [tabindex="0"]')];
      const first = focusables[0]!;
      const last = focusables.at(-1)!;
      first.focus();
      expect(document.activeElement).toBe(first);
      first.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'Tab', shiftKey: true })
      );
      expect(document.activeElement).toBe(last);
    });

    it('restores focus to the previously-focused element after close', () => {
      const trigger = document.createElement('button');
      document.body.append(trigger);
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      openConfirmShape();
      expect(overlayOf().contains(document.activeElement)).toBe(true);

      closeButtonOf().click();
      expect(document.activeElement).toBe(trigger);
    });

    it('focuses fallbackFocus when the element that opened the dialog has left the document', () => {
      const trigger = document.createElement('button');
      const nextRow = document.createElement('button');
      document.body.append(trigger, nextRow);
      trigger.focus();

      openConfirmShape({ fallbackFocus: () => nextRow });
      trigger.remove();
      closeButtonOf().click();
      expect(document.activeElement).toBe(nextRow);
    });
  });

  describe('the handle', () => {
    it('dispose() removes the element without firing onClose, and is idempotent', async () => {
      const onClose = vi.fn();
      const handle = openDialog({ onClose, heading: 'Disposable' });
      expect(document.body.querySelector('sb-dialog')).not.toBeNull();
      handle.dispose();
      handle.dispose();
      expect(dialogOf().open).toBe(false);
      await expect.poll(() => document.body.querySelector('sb-dialog')).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    });

    it('update() shows the merged options at the end of the task', async () => {
      const onClose = vi.fn();
      const handle = openDialog({ message: 'Before.', onClose, heading: 'Editable' });
      handle.update({ message: 'After.', heading: 'Edited' });
      await taskEnd();
      expect(overlayOf().querySelector('h2')!.textContent).toContain('Edited');
      expect(
        document.body.querySelector<HTMLElement>('[data-dialog-message]')!.textContent
      ).toContain('After.');
    });

    it('update() without an option puts its default back', async () => {
      const handle = openDialog({
        description: 'Why',
        onClose: () => {},
        heading: 'Move',
        size: 'xl',
      });
      handle.update({ description: undefined, size: undefined } as object);
      await taskEnd();
      expect(document.querySelector('[data-overlay-description]')).toBeNull();
      expect(dialogOf().className).toContain('sb:max-w-md');
    });

    it('does not hear the close of an overlay in its body', async () => {
      const onClose = vi.fn();
      const inner = document.createElement('sb-dialog') as DialogElement;
      openDialog({ body: inner, onClose, heading: 'Outer' });
      Object.assign(inner, { body: 'Inner', heading: 'Inner', open: true });
      await inner.updateComplete;
      inner.querySelector<HTMLElement>('[data-dialog-close]')!.click();
      expect(inner.open).toBe(false);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('update() after dispose() is a no-op', async () => {
      const onClose = vi.fn();
      const handle = openDialog({ onClose, heading: 'Gone' });
      handle.dispose();
      handle.update({ heading: 'Still gone' });
      await taskEnd();
      expect(document.body.querySelector('h2')?.textContent ?? '').not.toContain('Still');
      await expect.poll(() => document.body.querySelector('sb-dialog')).toBeNull();
    });
  });
});

// `dialogActionButton` catches a rejecting or throwing `onSelect` and logs it via `console.error`,
// so a failure never becomes an unhandled rejection with no signal to the consumer.
describe('dialog() action onSelect rejection', () => {
  it('does not produce an unhandled rejection when onSelect rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('save failed');
    openDialog({
      actions: [{ label: 'Save', onSelect: () => Promise.reject(failure), variant: 'primary' }],
      onClose: vi.fn(),
      heading: 'Rejects',
    });
    document.body.querySelector<HTMLButtonElement>('[data-dialog-actions] button')!.click();
    // If this promise were unhandled, vitest would fail this test (or the whole file) on the Node
    // unhandledRejection hook, so passing at all is part of what this test proves.
    await Promise.resolve();
    await Promise.resolve();
    expect(consoleError).toHaveBeenCalledWith('[dialogActionButton] onSelect rejected', failure);
    consoleError.mockRestore();
  });

  it('also catches a synchronous throw from onSelect', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('threw synchronously');
    openDialog({
      actions: [
        {
          label: 'Save',
          onSelect: () => {
            throw failure;
          },
          variant: 'primary',
        },
      ],
      onClose: vi.fn(),
      heading: 'Throws',
    });
    document.body.querySelector<HTMLButtonElement>('[data-dialog-actions] button')!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(consoleError).toHaveBeenCalledWith('[dialogActionButton] onSelect rejected', failure);
    consoleError.mockRestore();
  });

  it('leaves the dialog open and untouched on rejection — no user-facing behavior from the primitive', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    openDialog({
      actions: [
        { label: 'Save', onSelect: () => Promise.reject(new Error('boom')), variant: 'primary' },
      ],
      onClose: vi.fn(),
      heading: 'Rejects',
    });
    document.body.querySelector<HTMLButtonElement>('[data-dialog-actions] button')!.click();
    await Promise.resolve();
    await Promise.resolve();
    // `dialogActionButton` only guards against an unhandled rejection; it is not the caller's error
    // UI. The dialog itself stays exactly as it was before the click.
    expect(document.body.querySelector('sb-dialog')).not.toBeNull();
    expect(document.body.querySelector('dialog')!.hasAttribute('open')).toBe(true);
    consoleError.mockRestore();
  });

  // `openConfirmDialog`'s confirm action runs `close(); return onConfirm();` inside `onSelect`, and
  // the close must happen synchronously on the click's own tick, not deferred into the microtask
  // the `.catch` safety net adds. Wrapping the call (`.then(onSelect)`) instead of its result
  // (`Promise.resolve(onSelect())`) would fail this.
  it('calls onSelect synchronously while catching its rejection', () => {
    let handle: ReturnType<typeof openDialog> | null = null;
    const onSelect = vi.fn((): Promise<void> => {
      handle?.dispose();
      return Promise.reject(new Error('boom, after dispose'));
    });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    handle = openDialog({
      actions: [{ label: 'Confirm', onSelect, variant: 'primary' }],
      onClose: vi.fn(),
      heading: 'Sync order',
    });
    document.body.querySelector<HTMLButtonElement>('[data-dialog-actions] button')!.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    // Closed synchronously, before this line runs: no await needed to observe it.
    expect(document.body.querySelector('dialog[open]')).toBeNull();
    consoleError.mockRestore();
  });
});

describe('openAlertDialog() a11y', () => {
  function openAlert(overrides: Partial<Omit<DialogOptions, 'description'>> = {}): {
    onClose: ReturnType<typeof vi.fn>;
  } {
    const onClose = vi.fn();
    openAlertDialog({
      actions: [{ label: 'OK', onSelect: () => {}, variant: 'primary' }],
      description: 'Your unsaved edits will be discarded.',
      onClose,
      testId: 'modal.alert',
      heading: 'Discard changes?',
      ...overrides,
    });
    return { onClose };
  }

  // The deleting action comes first in the footer, so without `initialFocus` it would take focus
  // on open; `initialFocus` names the safe one by its `id`.
  it('starts on the action named by initialFocus, not on the deleting one before it', () => {
    openAlert({
      actions: [
        { label: 'Discard', onSelect: () => {}, tone: 'danger' },
        { id: 'keep-editing', label: 'Keep editing', onSelect: () => {}, variant: 'primary' },
      ],
      initialFocus: 'keep-editing',
    });
    expect(document.activeElement).toBe(document.getElementById('keep-editing'));
  });

  it('falls back to the first action when initialFocus names no element in the dialog', () => {
    openAlert({
      actions: [
        { id: 'discard', label: 'Discard', onSelect: () => {}, tone: 'danger' },
        { label: 'Keep editing', onSelect: () => {} },
      ],
      initialFocus: 'missing',
    });
    expect(document.activeElement).toBe(document.getElementById('discard'));
  });

  it('focuses an element passed as initialFocus, not the first Tab stop in the body', () => {
    const field = document.createElement('input');
    openAlert({ body: html`<input />${field}`, initialFocus: field });
    expect(document.activeElement).toBe(field);
  });

  // WAI-ARIA APG: `alertdialog` is for a message that interrupts the user's workflow and requires a
  // response. Unlike `openDialog()`, the role is explicit: no native element maps to it.
  it('renders role="alertdialog" on the native <dialog>', () => {
    openAlert();
    expect(dialogOf().getAttribute('role')).toBe('alertdialog');
  });

  // APG: an alertdialog's message should be referenced by `aria-describedby`. `AlertDialogOptions`
  // makes `description` required at the type level so this cannot be forgotten at a call site; this
  // is the runtime half of that guarantee.
  it('always exposes an accessible description via aria-describedby', () => {
    openAlert();
    const element = dialogOf();
    const description = document.body.querySelector<HTMLElement>('[data-overlay-description]')!;
    expect(description.textContent).toContain('Your unsaved edits will be discarded.');
    expect(element.getAttribute('aria-describedby')).toBe(description.id);
  });

  it('stays labelled, focus-trapped and closable with Escape like any other dialog', () => {
    const { onClose } = openAlert();
    const element = dialogOf();
    expect(element.getAttribute('aria-labelledby')).toBe(overlayOf().querySelector('h2')!.id);
    expect(overlayOf().contains(document.activeElement)).toBe(true);
    element.dispatchEvent(new Event('cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Deliberately not forced to be `persistent`; see packages/ui/DESIGN.md, "dialog.ts", for the argument.
  it('honours an explicit `persistent` without making it the default', () => {
    const { onClose } = openAlert({ persistent: true });
    dialogOf().dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('dialog() update() preserves in-progress content', () => {
  const actions = (loading: boolean) => [{ label: 'Save', loading, onSelect: () => {} }];

  it('setting loading on the Save action keeps the typed textarea node, value and focus', () => {
    const handle = openDialog({
      actions: actions(false),
      body: html`<textarea data-draft></textarea>`,
      onClose: () => {},
      heading: 'Rename',
    });
    const ta = document.querySelector<HTMLTextAreaElement>('[data-draft]')!;
    ta.focus();
    ta.value = 'half-typed note';
    expect(document.activeElement).toBe(ta);

    handle.update({ actions: actions(true) });

    const after = document.querySelector<HTMLTextAreaElement>('[data-draft]')!;
    expect(after).toBe(ta);
    expect(after.value).toBe('half-typed note');
    expect(document.activeElement).toBe(ta);
    expect(document.querySelector('[data-dialog-actions] button')!.getAttribute('aria-busy')).toBe(
      'true'
    );
  });

  it('update({ message }) changes only the message text', () => {
    const handle = openDialog({
      body: html`<textarea data-draft></textarea>`,
      message: 'one',
      onClose: () => {},
      heading: 'Rename',
    });
    const ta = document.querySelector('[data-draft]')!;
    const messageNode = document.querySelector('[data-dialog-message]')!;
    handle.update({ message: 'two' });
    expect(document.querySelector('[data-dialog-message]')).toBe(messageNode);
    expect(messageNode.textContent).toBe('two');
    expect(document.querySelector('[data-draft]')).toBe(ta);
  });
});

describe('dialog() actions can submit a form', () => {
  it('an action with type submit and form: id submits that form', () => {
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    const handle = openDialog({
      actions: [{ form: 'edit-form', label: 'Save', onSelect: () => {}, type: 'submit' }],
      body: html`<form id="edit-form" @submit=${(e: Event) => onSubmit(e)}>
        <input name="t" />
      </form>`,
      onClose: () => {},
      heading: 'Edit',
    });
    const save = document.querySelector<HTMLButtonElement>('[data-dialog-actions] button')!;
    expect(save.getAttribute('form')).toBe('edit-form');
    save.click();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    handle.dispose();
  });

  it('actions default to type="button"', () => {
    openDialog({
      actions: [{ label: 'Cancel', onSelect: () => {} }],
      onClose: () => {},
      heading: 'x',
    });
    expect(document.querySelector('[data-dialog-actions] button')!.getAttribute('type')).toBe(
      'button'
    );
  });
});
