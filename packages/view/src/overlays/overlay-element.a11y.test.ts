// a11y coverage for OverlayElement, with plain DOM + native events (`@testing-library/dom` is not a
// dependency of this package): labelled modal dialog, focus trap/restore, Escape/backdrop dismissal
// unless `persistent`. The text of the close button is `messages.test.ts`'s.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { OverlayElement } from './overlay-element.js';
import { nativeClose } from '../native-close.test.support.js';

// Guard registration under the `sb-overlay` tag used throughout these tests.
beforeAll(() => {
  if (!customElements.get('sb-overlay')) {
    customElements.define('sb-overlay', OverlayElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

/** An open overlay. `onClose` hears its `overlay-close`. */
function mount(overrides: Partial<OverlayElement> = {}): {
  element: OverlayElement;
  onClose: ReturnType<typeof vi.fn>;
} {
  const onClose = vi.fn();
  const body = document.createElement('div');
  body.dataset.testid = 'overlay-content';
  body.textContent = 'body goes here';
  const element = document.createElement('sb-overlay') as OverlayElement;
  Object.assign(element, { body, heading: 'Resolve conflict', open: true, ...overrides });
  element.addEventListener('overlay-close', () => onClose());
  document.body.append(element);
  return { element, onClose };
}

const dialogOf = (element: OverlayElement): HTMLDialogElement => element.querySelector('dialog')!;
const closeButtonOf = (element: OverlayElement): HTMLButtonElement =>
  element.querySelector<HTMLButtonElement>('[data-overlay-close]')!;

describe('OverlayElement a11y', () => {
  it('renders a labelled modal dialog containing the supplied content', () => {
    const { element } = mount();
    const dialog = dialogOf(element);
    const title = element.querySelector('h2')!;
    expect(dialog.getAttribute('aria-labelledby')).toBe(title.id);
    expect(title.textContent).toContain('Resolve conflict');
    expect(element.querySelector('[data-testid="overlay-content"]')!.textContent).toContain(
      'body goes here'
    );
    expect(dialog.hasAttribute('open')).toBe(true);
  });

  // Focus inside a named group makes VoiceOver say the group and leave out the dialog around it (#453).
  it('leaves the scroll region, a Tab stop, without a name, and it scrolls by keyboard', async () => {
    const content = document.createElement('div');
    content.textContent = 'Long';
    content.style.height = '5000px';
    const { element } = mount({ body: content });
    const region = element.querySelector<HTMLElement>('[data-overlay-content]')!;
    // The cap and the overflow come from utility classes, which this page does not load.
    region.style.height = '100px';
    region.style.overflowY = 'auto';
    await expect.poll(() => page.getByRole('group').query()).toBe(region);
    expect(page.getByRole('group', { name: 'Resolve conflict' }).query()).toBeNull();
    closeButtonOf(element).focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(region);
    await userEvent.keyboard('{End}');
    await expect.poll(() => region.scrollTop).toBeGreaterThan(0);
  });

  // A stop that nothing can be done with is a fault; text that comes later or grows makes one.
  it('is no Tab stop until its content scrolls, and keeps a focused stop that no longer does', async () => {
    const content = document.createElement('div');
    content.style.display = 'contents';
    const { element } = mount({ body: content });
    const region = element.querySelector<HTMLElement>('[data-overlay-content]')!;
    region.style.height = '100px';
    region.style.overflowY = 'auto';
    expect(region.hasAttribute('tabindex')).toBe(false);
    expect(region.hasAttribute('role')).toBe(false);

    const text = document.createElement('p');
    content.append(text);
    text.textContent = 'Short';
    text.style.height = '5000px';
    await expect.poll(() => region.getAttribute('tabindex')).toBe('0');
    expect(region.getAttribute('role')).toBe('group');

    region.focus();
    text.style.height = '10px';
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(document.activeElement).toBe(region);
    expect(region.getAttribute('tabindex')).toBe('0');
  });

  it('applies the optional testId to the dialog', () => {
    const { element } = mount({ testId: 'conflict.modal' });
    expect(dialogOf(element).getAttribute('data-testid')).toBe('conflict.modal');
  });

  it('exposes the close control with an accessible label', () => {
    const { element } = mount();
    expect(closeButtonOf(element).getAttribute('aria-label')).toBe('Close dialog');
  });

  it('renders an optional description wired as the dialog aria-describedby', () => {
    const { element } = mount({ description: 'Pick a starting point.' });
    const dialog = dialogOf(element);
    const description = element.querySelector<HTMLElement>('[data-overlay-description]')!;
    expect(description.textContent).toContain('Pick a starting point.');
    expect(dialog.getAttribute('aria-describedby')).toBe(description.id);
  });

  it('omits the description and aria-describedby when none is supplied', () => {
    const { element } = mount();
    expect(dialogOf(element).hasAttribute('aria-describedby')).toBe(false);
    expect(element.querySelector('[data-overlay-description]')).toBeNull();
  });

  it('fires overlay-close when the close button is pressed', () => {
    const { element, onClose } = mount();
    closeButtonOf(element).click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on the dialog cancel (Escape) event', () => {
    const { element, onClose } = mount();
    dialogOf(element).dispatchEvent(new Event('cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes when the dialog backdrop is clicked', () => {
    // A bare `.click()` dispatches at clientX/Y (0,0) against
    // whatever rect the layout gives the dialog, which the handler treats as inside the dialog (boundary = inside, not
    // outside). To simulate a genuine backdrop click under the coordinate hit-test, mock a nonzero
    // dialog rect and dispatch the click at coordinates clearly outside it.
    const { element, onClose } = mount();
    const dialog = dialogOf(element);
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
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
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close when a click lands on the dialog surface (padding/whitespace) itself', () => {
    // `event.target === dialog` is also true for clicks on the dialog's own padding/whitespace (not
    // just the `::backdrop`). A click whose coordinates fall inside the dialog's own bounding rect
    // must not dismiss, even though `event.target` is the dialog itself.
    const { element, onClose } = mount();
    const dialog = dialogOf(element);
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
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
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 150, clientY: 150 }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes when a click lands outside the dialog surface — a genuine backdrop click', () => {
    const { element, onClose } = mount();
    const dialog = dialogOf(element);
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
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
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('press-origin tracking', () => {
    const mockRect = (dialog: HTMLElement): void => {
      vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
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
    };

    it('does not close when the press began inside the panel and was released on the backdrop', () => {
      const { element, onClose } = mount();
      const dialog = dialogOf(element);
      mockRect(dialog);
      // A text-selection drag: pointerdown on the surface, release (click retargeted to the dialog) outside.
      dialog.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: 150, clientY: 150 })
      );
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
      expect(onClose).not.toHaveBeenCalled();
    });

    it('still closes when the press and the click are both on the backdrop', () => {
      const { element, onClose } = mount();
      const dialog = dialogOf(element);
      mockRect(dialog);
      dialog.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 })
      );
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not let a stale inside press suppress a later backdrop press-and-click', () => {
      const { element, onClose } = mount();
      const dialog = dialogOf(element);
      mockRect(dialog);
      dialog.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: 150, clientY: 150 })
      );
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
      dialog.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 })
      );
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('moves focus into the overlay on open', () => {
    const { element } = mount();
    expect(element.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(closeButtonOf(element));
  });

  it('prefers a focusable inside the content region on open', () => {
    const content = document.createElement('div');
    const input = document.createElement('input');
    input.dataset.testid = 'filter';
    content.append(input);
    mount({ body: content });
    expect(document.activeElement).toBe(input);
  });

  // VoiceOver with Safari leaves the dialog out when the focus of such a field comes from `focus()`, or
  // along with the dialog itself (#461).
  describe('a field that holds a value', () => {
    const frames = async (count: number): Promise<void> => {
      for (let frame = 0; frame < count; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    };
    /** Resolves once the browser has delivered `count` `close` events to `dialog`. */
    const closeEvents = (dialog: HTMLDialogElement, count: number): Promise<void> => {
      const { promise, resolve } = Promise.withResolvers<void>();
      let delivered = 0;
      dialog.addEventListener('close', () => {
        delivered += 1;
        if (delivered === count) resolve();
      });
      return promise;
    };
    const filledField = (): { content: HTMLElement; field: HTMLInputElement } => {
      const content = document.createElement('div');
      const field = document.createElement('input');
      field.value = 'Quarterly report';
      content.append(field);
      return { content, field };
    };

    it('takes the focus once, after the open dialog has been laid out', async () => {
      const { content, field } = filledField();
      const events: string[] = [];
      for (const type of ['focus', 'blur']) {
        field.addEventListener(type, () => events.push(type));
      }
      const { element, onClose } = mount({ body: content });
      const dialog = dialogOf(element);
      expect(dialog.open).toBe(true);
      expect(document.activeElement).toBe(document.body);
      // The dialog closes and opens in place for the focus. The browser reports that closing in a later
      // task, which `nativeClose` below would take for its own.
      await closeEvents(dialog, 1);
      expect(document.activeElement).toBe(field);
      expect(events).toEqual(['focus']);
      expect(field.autofocus).toBe(false);
      expect(onClose).not.toHaveBeenCalled();
      await nativeClose(dialog);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('reports a close that comes before the browser reported the one made for the focus', async () => {
      const { content, field } = filledField();
      const { promise: focused, resolve: onFocus } = Promise.withResolvers<Event>();
      field.addEventListener('focus', onFocus, { once: true });
      const { element, onClose } = mount({ body: content });
      const dialog = dialogOf(element);
      const reported = closeEvents(dialog, 2);
      await focused;
      dialog.close();
      expect(onClose).not.toHaveBeenCalled();
      await reported;
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('does not take the focus from where it went in the meantime', async () => {
      const { element } = mount({ body: filledField().content });
      closeButtonOf(element).focus();
      await frames(4);
      expect(document.activeElement).toBe(closeButtonOf(element));
    });

    it('stays closed, with the focus on the opener, when it closes before that', async () => {
      const opener = document.createElement('button');
      document.body.append(opener);
      opener.focus();
      const { element } = mount({ body: filledField().content });
      closeButtonOf(element).click();
      await frames(4);
      expect(dialogOf(element).open).toBe(false);
      expect(document.activeElement).toBe(opener);
    });

    it('keeps a selection made before the dialog opened, and takes the focus at once', async () => {
      const { content, field } = filledField();
      document.body.append(content);
      field.select();
      mount({ body: content });
      expect(document.activeElement).toBe(field);
      await frames(4);
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    });

    it('stays under a dialog that opened on top of it', async () => {
      mount({ body: filledField().content });
      const { content, field } = filledField();
      const { element: top } = mount({ body: content });
      await expect.poll(() => document.activeElement).toBe(field);
      await frames(4);
      expect(document.activeElement).toBe(field);
      closeButtonOf(top).focus();
      expect(document.activeElement).toBe(closeButtonOf(top));
    });
  });

  // Chrome reports the row as selected when the dialog shows it, and NVDA drops the dialog's name for a
  // selection in what the focused field controls (#468).
  it('a field that controls a selected row takes the focus after the open dialog was laid out', async () => {
    const content = document.createElement('div');
    content.innerHTML = `<input role="combobox" aria-label="Commands" aria-controls="rows" />
      <div role="grid" id="rows"><div role="row"><span role="gridcell" aria-selected="false">New</span></div></div>`;
    const field = content.querySelector('input')!;
    const { element } = mount({ body: content });
    expect(document.activeElement).toBe(field);
    element.open = false;

    const list = content.querySelector<HTMLElement>('[role="grid"]')!;
    list.querySelector('[role="gridcell"]')!.setAttribute('aria-selected', 'true');
    list.hidden = true;
    const { element: closedList } = mount({ body: content });
    expect(document.activeElement).toBe(field);
    closedList.open = false;

    list.hidden = false;
    mount({ body: content });
    expect(document.activeElement).toBe(document.body);
    await expect.poll(() => document.activeElement).toBe(field);
  });

  it('restores focus to the previously-focused element after close', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const { element } = mount();
    expect(element.contains(document.activeElement)).toBe(true);

    closeButtonOf(element).click();
    expect(document.activeElement).toBe(trigger);
  });

  describe('persistent', () => {
    it('does not close on Escape or backdrop click', () => {
      const { element, onClose } = mount({ persistent: true });
      // A cancelable `cancel` is what the browser fires while the page may still veto Escape.
      const cancel = new Event('cancel', { cancelable: true });
      dialogOf(element).dispatchEvent(cancel);
      dialogOf(element).click();
      expect(cancel.defaultPrevented).toBe(true);
      expect(dialogOf(element).hasAttribute('open')).toBe(true);
      expect(onClose).not.toHaveBeenCalled();
    });

    it('still closes via the explicit close button', () => {
      const { element, onClose } = mount({ persistent: true });
      closeButtonOf(element).click();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});

// Each instance renders its own title/description ids. With shared ids, two coexisting overlays
// would produce duplicate ids, and `aria-labelledby` would resolve to whichever element comes first in
// document order, so the second dialog would announce the first dialog's title (in Chromium, an
// `alertDialog()` titled "Discard changes?" reports the accessible name of the other open overlay).
// Nesting is reachable (an `openConfirmDialog` raised from inside an open form modal).
describe('OverlayElement — coexisting instances do not collide on ARIA ids', () => {
  it('gives each overlay its own title/description ids', () => {
    const first = mount({ description: 'First description', heading: 'First dialog' });
    const second = mount({ description: 'Second description', heading: 'Second dialog' });

    const firstTitle = first.element.querySelector('h2')!;
    const secondTitle = second.element.querySelector('h2')!;
    expect(firstTitle.id).not.toBe(secondTitle.id);

    expect(document.getElementById(firstTitle.id)).not.toBeNull();

    // Each dialog points at its own title, and a document-wide lookup of that id finds exactly one
    // node, which is what makes the accessible name correct.
    expect(dialogOf(first.element).getAttribute('aria-labelledby')).toBe(firstTitle.id);
    expect(dialogOf(second.element).getAttribute('aria-labelledby')).toBe(secondTitle.id);
    expect(document.querySelectorAll(`[id="${firstTitle.id}"]`)).toHaveLength(1);
    expect(document.querySelectorAll(`[id="${secondTitle.id}"]`)).toHaveLength(1);
  });

  it('resolves each overlay title to its own text, not the first one in the document', () => {
    const first = mount({ heading: 'First dialog' });
    const second = mount({ heading: 'Second dialog' });

    // Simulate what an AT does: follow aria-labelledby to the referenced node and read it.
    const labelFor = (element: OverlayElement): string => {
      const id = dialogOf(element).getAttribute('aria-labelledby')!;
      return document.getElementById(id)?.textContent?.trim() ?? '';
    };
    expect(labelFor(first.element)).toContain('First dialog');
    // With colliding ids this would read "First dialog".
    expect(labelFor(second.element)).toContain('Second dialog');
  });

  it('gives each overlay its own description id when descriptions are supplied', () => {
    const first = mount({ description: 'First description', heading: 'First dialog' });
    const second = mount({ description: 'Second description', heading: 'Second dialog' });

    const firstId = dialogOf(first.element).getAttribute('aria-describedby')!;
    const secondId = dialogOf(second.element).getAttribute('aria-describedby')!;
    expect(firstId).not.toBe(secondId);
    expect(document.getElementById(firstId)?.textContent).toContain('First description');
    expect(document.getElementById(secondId)?.textContent).toContain('Second description');
  });
});

// The async before-close seam. Because the display utilities are `[open]`-gated (see the module
// header), a synchronous `dialog.close()` makes the surface `display: none` before any code outside
// the class can run, so no overlay could animate its exit. `beforeClose` is the awaited seam; these
// tests pin (a) the opt-in path holds the dialog open and painted for the hook's whole duration, and
// (b) the no-hook path still completes on the same synchronous tick.
describe('OverlayElement — the beforeClose seam', () => {
  /** Drain the microtask queue deeply enough for the awaited-hook chain to settle. */
  const flushMicrotasks = async (): Promise<void> => {
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }
  };

  it('runs the whole no-hook close path on the SAME synchronous tick as the trigger', () => {
    // The reason `handleClose` branches explicitly instead of becoming unconditionally `async`: a
    // microtask queued before the click cannot run until the synchronous block yields, so its
    // absence from `order` at the assertion proves `dialog.close()` + `overlay-close` + focus
    // restore all completed with no await in between.
    const { element, onClose } = mount();
    const order: string[] = [];
    element.addEventListener('overlay-close', () =>
      order.push(`overlay-close, open: ${element.open}`)
    );
    void Promise.resolve().then(() => order.push('microtask'));

    closeButtonOf(element).click();
    order.push('after-click');

    expect(order).toEqual(['overlay-close, open: false', 'after-click']);
    expect(dialogOf(element).hasAttribute('open')).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open and painted until an awaited beforeClose resolves', async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const beforeClose = vi.fn(() => gate);
    const { element, onClose } = mount({ beforeClose });

    closeButtonOf(element).click();

    // The hook has been invoked, but nothing else has: the `[open]` attribute is what keeps
    // `open:flex` applying, so this is the assertion that an exit animation has a paint window.
    expect(beforeClose).toHaveBeenCalledTimes(1);
    expect(dialogOf(element).hasAttribute('open')).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    release();
    await flushMicrotasks();

    expect(dialogOf(element).hasAttribute('open')).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes in order: hook, dialog, `open`, then overlay-close', async () => {
    const order: string[] = [];
    const { element }: { element: OverlayElement } = mount({
      beforeClose: () => {
        order.push(`beforeClose, open: ${element.open}`);
      },
    });
    const dialog = dialogOf(element);
    const close = dialog.close.bind(dialog);
    dialog.close = () => {
      order.push('dialog.close');
      close();
    };
    element.addEventListener('overlay-close', () =>
      order.push(`overlay-close, open: ${element.open}`)
    );

    dialog.dispatchEvent(new Event('cancel'));
    await flushMicrotasks();

    expect(order).toEqual([
      'beforeClose, open: true',
      'dialog.close',
      'overlay-close, open: false',
    ]);
  });

  it('restores focus to the invoker only after the hook resolves', async () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();

    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { element } = mount({ beforeClose: () => gate });
    expect(element.contains(document.activeElement)).toBe(true);

    closeButtonOf(element).click();
    // Focus must stay inside the still-open dialog while it animates out: handing it back to the
    // trigger early would move the focus ring off a surface that is still visible.
    expect(element.contains(document.activeElement)).toBe(true);

    release();
    await flushMicrotasks();
    expect(document.activeElement).toBe(trigger);
  });

  it('does not run the hook twice when a second dismissal arrives mid-close', async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const beforeClose = vi.fn(() => gate);
    const { element, onClose } = mount({ beforeClose });

    // The dialog stays `[open]` for the hook's duration, so Escape/backdrop/close-button are all
    // still reachable during it, a window the synchronous path does not have.
    closeButtonOf(element).click();
    dialogOf(element).dispatchEvent(new Event('cancel'));
    closeButtonOf(element).click();

    expect(beforeClose).toHaveBeenCalledTimes(1);

    release();
    await flushMicrotasks();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes again through the hook after the same instance is reopened (closing flag resets)', async () => {
    const beforeClose = vi.fn((): Promise<void> => Promise.resolve());
    const { element, onClose } = mount({ beforeClose });

    closeButtonOf(element).click();
    await flushMicrotasks();
    expect(beforeClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialogOf(element).hasAttribute('open')).toBe(false);

    element.open = true;
    await element.updateComplete;
    expect(dialogOf(element).hasAttribute('open')).toBe(true);

    closeButtonOf(element).click();
    await flushMicrotasks();

    expect(beforeClose).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(dialogOf(element).hasAttribute('open')).toBe(false);
  });

  it('still closes when the hook rejects, so a failed exit animation cannot strand the overlay', async () => {
    const { element, onClose } = mount({
      beforeClose: () => Promise.reject(new Error('animation engine exploded')),
    });

    dialogOf(element).dispatchEvent(new Event('cancel'));
    await flushMicrotasks();

    expect(dialogOf(element).hasAttribute('open')).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('honors persistent — the hook only runs on the paths that actually close', async () => {
    const beforeClose = vi.fn();
    const { element, onClose } = mount({ beforeClose, persistent: true });

    dialogOf(element).dispatchEvent(new Event('cancel', { cancelable: true }));
    await flushMicrotasks();
    expect(beforeClose).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    closeButtonOf(element).click();
    await flushMicrotasks();
    expect(beforeClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides the dialog surface in print so it does not repeat on every page', () => {
    const { element } = mount();
    expect(dialogOf(element).classList.contains('sb:print:open:hidden')).toBe(true);
  });

  it('hides a drawer surface in print', () => {
    const { element } = mount({ placement: 'inline-end' });
    expect(dialogOf(element).classList.contains('sb:print:open:hidden')).toBe(true);
  });
});

// A modal `<dialog>` does not stop the page behind it scrolling (PageDown scrolls the page in
// Chrome), so the overlay locks the document's scroll while it is open.
describe('OverlayElement — page scroll lock while open', () => {
  afterEach(() => {
    document.documentElement.style.overflow = '';
  });

  it('locks the page scroll while open and restores it on close, nested modals included', () => {
    document.documentElement.style.overflow = 'clip';
    const first = mount();
    expect(document.documentElement.style.overflow).toBe('hidden');
    const second = mount();
    closeButtonOf(second.element).click();
    expect(document.documentElement.style.overflow).toBe('hidden'); // the first is still open
    closeButtonOf(first.element).click();
    expect(document.documentElement.style.overflow).toBe('clip'); // the author's value comes back
  });

  it('releases the lock when `open` is cleared and when removed while open', () => {
    const cleared = mount();
    cleared.element.open = false;
    expect(document.documentElement.style.overflow).toBe('');
    const removed = mount();
    removed.element.remove();
    expect(document.documentElement.style.overflow).toBe('');
  });
});

// The dialog can close without the element asking: the browser force-closes a modal on repeated
// Escape even when `cancel` is prevented (it then fires `cancel` with `cancelable: false`), and a
// `<form method="dialog">` or any script calling `dialog.close()` closes it directly. Each of those
// fires the dialog's native `close` event, which must complete the close exactly as the element's
// own dismissal does.
describe('OverlayElement — closes the element did not initiate', () => {
  afterEach(() => {
    document.documentElement.style.overflow = '';
  });

  /** Drain the microtask queue deeply enough for an awaited `beforeClose` chain to settle. */
  const flushMicrotasks = async (): Promise<void> => {
    for (let i = 0; i < 8; i += 1) {
      await Promise.resolve();
    }
  };

  /**
   * Hold back the browser's own `close` event, which arrives in a later task, so a test decides
   * when the element hears it. Returns that "later task": it delivers every queued event.
   */
  const deferCloseEvent = (dialog: HTMLDialogElement): (() => void) => {
    let queued = 0;
    dialog.addEventListener(
      'close',
      (event) => {
        if (event.isTrusted) event.stopImmediatePropagation();
      },
      true
    );
    const close = dialog.close.bind(dialog);
    dialog.close = () => {
      if (dialog.open) queued += 1;
      close();
    };
    return () => {
      for (; queued > 0; queued -= 1) {
        dialog.dispatchEvent(new Event('close'));
      }
    };
  };

  /** The browser's default action after a non-cancelable `cancel`: close the dialog if still open. */
  const browserForcedEscape = (dialog: HTMLDialogElement): void => {
    dialog.dispatchEvent(new Event('cancel', { cancelable: false }));
    if (dialog.open) {
      dialog.close();
    }
  };

  it('a non-cancelable cancel on a persistent overlay does not leave the page scroll-locked or the host un-notified', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const { element, onClose } = mount({ persistent: true });
    expect(document.documentElement.style.overflow).toBe('hidden');

    browserForcedEscape(dialogOf(element));

    expect(dialogOf(element).hasAttribute('open')).toBe(false);
    expect(document.documentElement.style.overflow).toBe('');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it('a native dialog.close() not initiated by the element (form method=dialog) releases the scroll lock and calls onClose exactly once', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const { element, onClose } = mount();
    const deliverClose = deferCloseEvent(dialogOf(element));

    // What a `<form method="dialog">` submission or outside script does.
    dialogOf(element).close();
    deliverClose();

    expect(document.documentElement.style.overflow).toBe('');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it('drawer: same, with beforeClose configured', async () => {
    // The dialog is already hidden, so there is nothing left for an exit animation to play on and
    // nothing for the hook to veto: the close completes at once and `beforeClose` is skipped.
    const beforeClose = vi.fn((): Promise<void> => Promise.resolve());
    const { element, onClose } = mount({ beforeClose, placement: 'inline-end' });
    const deliverClose = deferCloseEvent(dialogOf(element));

    dialogOf(element).close();
    deliverClose();
    await flushMicrotasks();

    expect(beforeClose).not.toHaveBeenCalled();
    expect(document.documentElement.style.overflow).toBe('');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('drawer: a forced Escape on a persistent drawer runs beforeClose once and onClose once', async () => {
    // A non-cancelable `cancel` arrives while the dialog is still open, so it enters the ordinary
    // close path (hook included); the browser's own close that follows must not complete it twice.
    const beforeClose = vi.fn((): Promise<void> => Promise.resolve());
    const { element, onClose } = mount({
      beforeClose,
      persistent: true,
      placement: 'inline-end',
    });
    const deliverClose = deferCloseEvent(dialogOf(element));

    browserForcedEscape(dialogOf(element));
    deliverClose();
    await flushMicrotasks();
    deliverClose();

    expect(beforeClose).toHaveBeenCalledTimes(1);
    expect(dialogOf(element).hasAttribute('open')).toBe(false);
    expect(document.documentElement.style.overflow).toBe('');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('an element-initiated close calls onClose exactly once', async () => {
    const plain = mount();
    const deliverPlainClose = deferCloseEvent(dialogOf(plain.element));
    closeButtonOf(plain.element).click();
    deliverPlainClose();
    expect(plain.onClose).toHaveBeenCalledTimes(1);

    const hooked = mount({ beforeClose: () => Promise.resolve() });
    const deliverHookedClose = deferCloseEvent(dialogOf(hooked.element));
    dialogOf(hooked.element).dispatchEvent(new Event('cancel', { cancelable: true }));
    await flushMicrotasks();
    deliverHookedClose();
    expect(hooked.onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps clearing `open` and removal while open silent, once the close event arrives too', () => {
    const cleared = mount();
    const deliverClose = deferCloseEvent(dialogOf(cleared.element));
    cleared.element.open = false;
    deliverClose();
    expect(cleared.onClose).not.toHaveBeenCalled();

    const removed = mount();
    const dialog = dialogOf(removed.element);
    removed.element.remove();
    dialog.close();
    expect(removed.onClose).not.toHaveBeenCalled();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('keeps the counted scroll lock across stacked overlays closed natively', async () => {
    document.documentElement.style.overflow = 'clip';
    const outer = mount();
    const inner = mount();
    await nativeClose(dialogOf(inner.element));
    expect(inner.onClose).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.overflow).toBe('hidden'); // the outer is still open
    await nativeClose(dialogOf(outer.element));
    expect(outer.onClose).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.overflow).toBe('clip');
  });

  it('completes a native close on the non-modal fallback (no showModal)', async () => {
    const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')!;
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value: undefined,
    });
    try {
      const { element, onClose } = mount();
      expect(dialogOf(element).hasAttribute('open')).toBe(true);
      await nativeClose(dialogOf(element));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(document.documentElement.style.overflow).toBe('');
    } finally {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal);
    }
  });

  it('reports two closes for close, re-open, close before either close event fires', async () => {
    // A browser fires the `close` event in a later task, so both own closes are pending at once.
    const { element, onClose } = mount();
    const dialog = dialogOf(element);
    const pending: Event[] = [];
    dialog.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      pending.push(new Event('close'));
    };

    closeButtonOf(element).click();
    element.open = true;
    await element.updateComplete;
    expect(dialog.hasAttribute('open')).toBe(true);
    closeButtonOf(element).click();
    expect(pending).toHaveLength(2);
    for (const event of pending) dialog.dispatchEvent(event);

    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('OverlayElement: open', () => {
  const opener = (): HTMLButtonElement => {
    const button = document.createElement('button');
    button.textContent = 'Open';
    document.body.append(button);
    button.focus();
    return button;
  };
  const closed = (): OverlayElement => mount({ open: false }).element;

  it('works from HTML, with the body set as a property', async () => {
    document.body.innerHTML = '<sb-overlay heading="Rename" size="lg" open></sb-overlay>';
    const element = document.querySelector('sb-overlay')!;
    expect(element.querySelector('dialog')).toBeNull();
    element.body = 'New name';
    await element.updateComplete;
    expect(dialogOf(element).matches(':modal')).toBe(true);
    expect(element.textContent).toContain('New name');
  });

  it('opens at the end of the task in which it is written, and shows in the attribute at once', async () => {
    const button = opener();
    const element = closed();
    element.open = true;
    expect(element.hasAttribute('open')).toBe(true);
    expect(dialogOf(element).open).toBe(false);
    await element.updateComplete;
    expect(dialogOf(element).open).toBe(true);
    expect(element.contains(document.activeElement)).toBe(true);
    element.removeAttribute('open');
    expect(dialogOf(element).open).toBe(false);
    expect(document.activeElement).toBe(button);
  });

  it('does not open for a write that is taken back in the same task', async () => {
    const element = closed();
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
    element.open = true;
    element.open = false;
    await element.updateComplete;
    expect(showModal).not.toHaveBeenCalled();
    showModal.mockRestore();
  });

  it('clearing it closes at once with the focus back, and runs no hook and no event', async () => {
    const button = opener();
    const beforeClose = vi.fn();
    const { element, onClose } = mount({ beforeClose });
    element.open = false;
    expect(dialogOf(element).open).toBe(false);
    expect(document.activeElement).toBe(button);
    await element.updateComplete;
    expect(beforeClose).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clearing it during beforeClose ends that close without an event, also after it opened again', async () => {
    const exits: Array<() => void> = [];
    const { element, onClose } = mount({
      beforeClose: () => new Promise((resolve) => exits.push(resolve)),
    });
    closeButtonOf(element).click();
    element.open = false;
    expect(dialogOf(element).open).toBe(false);
    element.open = true;
    await element.updateComplete;
    exits[0]!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dialogOf(element).open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    closeButtonOf(element).click();
    exits[1]!();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(element.open).toBe(false);
  });

  it('is false after a <form method="dialog">, which skips the hook, with the focus back', async () => {
    const button = opener();
    const body = document.createElement('form');
    body.method = 'dialog';
    body.innerHTML = '<button>Done</button>';
    const beforeClose = vi.fn();
    const { element, onClose } = mount({ beforeClose, body });
    await userEvent.click(body.querySelector('button')!);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(element.open).toBe(false);
    expect(beforeClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });

  it('a listener can open it again', async () => {
    const button = opener();
    const { element } = mount();
    element.addEventListener('overlay-close', () => (element.open = true), { once: true });
    closeButtonOf(element).click();
    expect(dialogOf(element).open).toBe(false);
    await element.updateComplete;
    expect(dialogOf(element).open).toBe(true);
    closeButtonOf(element).click();
    expect(document.activeElement).toBe(button);
  });

  it('gives the focus to what a listener put in the place of the opener', () => {
    const button = opener();
    const next = document.createElement('button');
    const { element } = mount({ fallbackFocus: () => next });
    element.addEventListener('overlay-close', () => button.replaceWith(next));
    closeButtonOf(element).click();
    expect(document.activeElement).toBe(next);
  });

  it('taken out of the document it gives the focus back, and put back it opens again', async () => {
    const button = opener();
    const { element, onClose } = mount();
    element.remove();
    expect(document.activeElement).toBe(button);
    document.body.append(element);
    expect(dialogOf(element).matches(':modal')).toBe(true);
    expect(element.contains(document.activeElement)).toBe(true);
    closeButtonOf(element).click();
    expect(document.activeElement).toBe(button);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes while a required option is missing, and opens once it is there', async () => {
    const button = opener();
    const { element } = mount();
    element.body = undefined;
    await element.updateComplete;
    expect(element.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(document.documentElement.style.overflow).toBe('');
    element.body = 'Back';
    await element.updateComplete;
    expect(dialogOf(element).open).toBe(true);
  });
});

// The browser fires a bubbling `cancel` at a file input whose picker the user dismissed, and it can not be
// cancelled. No driver can dismiss a real picker, so these dispatch the event (#852).
describe('OverlayElement: an event of the content is not one of the dialog', () => {
  it.each([false, true])(
    'stays open on the cancel and close of a control in the body, persistent %s',
    (persistent) => {
      const body = document.createElement('div');
      const file = document.createElement('input');
      file.type = 'file';
      body.append(file);
      const { element, onClose } = mount({ body, persistent });
      file.dispatchEvent(new Event('cancel', { bubbles: true }));
      file.dispatchEvent(new Event('close', { bubbles: true }));
      expect(dialogOf(element).open).toBe(true);
      expect(element.open).toBe(true);
      expect(onClose).not.toHaveBeenCalled();
    }
  );
});

describe('OverlayElement: options', () => {
  it('`alert` is an alertdialog and `root-class` styles the dialog', async () => {
    const { element } = mount({ alert: true, rootClass: 'wide' });
    expect(dialogOf(element).getAttribute('role')).toBe('alertdialog');
    expect(dialogOf(element).classList.contains('wide')).toBe(true);
    element.alert = false;
    await element.updateComplete;
    expect(dialogOf(element).hasAttribute('role')).toBe(false);
  });
});
