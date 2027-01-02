// a11y coverage for PopoverElement, with plain DOM assertions (`@testing-library/dom` is not a
// dependency of this package): aria wiring, click/Escape/outside dismissal, initial focus.
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { PopoverElement } from './popover.js';

beforeAll(() => {
  if (!customElements.get('sb-popover')) {
    customElements.define('sb-popover', PopoverElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

function mount(): { content: HTMLElement; trigger: HTMLButtonElement } {
  const el = document.createElement('sb-popover');
  const trigger = document.createElement('button');
  trigger.dataset.popoverTrigger = '';
  trigger.textContent = 'Explain';
  const content = document.createElement('div');
  content.dataset.popoverContent = '';
  content.textContent = 'why this signal';
  el.append(trigger, content);
  document.body.append(el);
  return { content, trigger };
}

/** Resolves at the popover's next `toggle` event, which a browser fires in a later task. */
function toggled(content: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    content.addEventListener('toggle', () => resolve(), { once: true });
  });
}

/** Click the trigger and wait until the open or close it causes has reached the element. */
async function press(trigger: HTMLElement): Promise<void> {
  const content = trigger.parentElement!.querySelector<HTMLElement>('[data-popover-content]')!;
  const done = toggled(content);
  trigger.click();
  await done;
}

describe('PopoverElement a11y', () => {
  it('wires aria-controls / aria-expanded and starts closed', () => {
    const { content, trigger } = mount();
    expect(trigger.getAttribute('aria-controls')).toBe(content.id);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(content.hidden).toBe(true);
  });

  it('opens on trigger click and closes on a second click', async () => {
    const { content, trigger } = mount();
    await press(trigger);
    expect(content.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await press(trigger);
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on Escape and restores focus to the trigger', async () => {
    const { content, trigger } = mount();
    trigger.focus();
    await press(trigger);
    expect(content.hidden).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(content.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  // Escape is scoped to the topmost layer and to focus that belongs to this popover.
  describe('Escape scoping', () => {
    const escape = (): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      });
      document.dispatchEvent(event);
      return event;
    };

    it('leaves an unrelated focused input and the open popover alone', async () => {
      const { content, trigger } = mount();
      const input = document.createElement('input');
      document.body.append(input);
      await press(trigger);
      input.focus();

      const event = escape();

      expect(content.hidden).toBe(false);
      expect(document.activeElement).toBe(input);
      expect(event.defaultPrevented).toBe(false);
    });

    it('does not close together with an inner dialog that handled Escape', async () => {
      const { content, trigger } = mount();
      const dialog = document.createElement('dialog');
      const field = document.createElement('input');
      dialog.append(field);
      dialog.open = true; // a closed dialog is not rendered, so nothing in it takes focus
      document.body.append(dialog);
      await press(trigger);
      field.focus();

      // Focus is in the dialog: the popover must not act, whatever the dialog does.
      escape();
      expect(content.hidden).toBe(false);

      // Even with focus on the trigger, an Escape an inner layer already handled is ignored.
      trigger.focus();
      const handled = new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' });
      handled.preventDefault();
      document.dispatchEvent(handled);
      expect(content.hidden).toBe(false);
    });

    it('closes, claims the key and returns focus when focus is inside the content', async () => {
      const el = document.createElement('sb-popover');
      const trigger = document.createElement('button');
      trigger.dataset.popoverTrigger = '';
      const content = document.createElement('div');
      content.dataset.popoverContent = '';
      const field = document.createElement('input');
      content.append(field);
      el.append(trigger, content);
      document.body.append(el);
      await press(trigger);
      expect(document.activeElement).toBe(field);

      const event = escape();

      expect(event.defaultPrevented).toBe(true);
      await expect.poll(() => content.hidden).toBe(true);
      expect(document.activeElement).toBe(trigger);
    });
  });

  // NVDA with Firefox says "expanded" for a trigger that takes the focus any earlier (#1043).
  describe('Escape in the content', () => {
    async function openOnField() {
      const { content, trigger } = mount();
      const field = document.createElement('input');
      content.append(field);
      await press(trigger);
      expect(document.activeElement).toBe(field);
      return { content, el: trigger.closest('sb-popover')!, field, trigger };
    }
    /** One frame more than the close takes. */
    const frames = async (): Promise<void> => {
      for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
    };

    it('says collapsed a frame before the trigger takes the focus, and closes after that', async () => {
      const { content, trigger } = await openOnField();
      const steps: string[] = [];
      // While the content shows, a browser takes the state from it if the trigger has `popovertarget`.
      const note = (step: string): void => {
        const collapsed =
          trigger.ariaExpanded === 'false' && !trigger.hasAttribute('popovertarget');
        steps.push(`${step}, collapsed: ${collapsed}, open: ${content.matches(':popover-open')}`);
      };
      window.addEventListener('keydown', () => requestAnimationFrame(() => note('frame')), {
        once: true,
      });
      trigger.addEventListener('focus', () => note('focus'));
      const done = toggled(content);
      await userEvent.keyboard('{Escape}');
      await done;
      expect(steps).toEqual([
        'frame, collapsed: true, open: true',
        'focus, collapsed: true, open: true',
      ]);
      expect(content.hidden).toBe(true);
      await expect.poll(() => trigger.getAttribute('popovertarget')).toBe(content.id);
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await press(trigger);
      expect(content.hidden).toBe(false);
    });

    it('leaves the focus where it went before the content closed', async () => {
      const { content, trigger } = await openOnField();
      const outside = document.createElement('button');
      document.body.append(outside);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      outside.focus();
      expect(content.hidden).toBe(true);
      await frames();
      expect(document.activeElement).toBe(outside);
      await expect.poll(() => trigger.getAttribute('popovertarget')).toBe(content.id);
    });

    it('stays open when show() is called before the content closed', async () => {
      const { content, el, field, trigger } = await openOnField();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      el.show();
      await frames();
      expect(content.matches(':popover-open')).toBe(true);
      expect(document.activeElement).toBe(field);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(trigger.getAttribute('popovertarget')).toBe(content.id);
    });
  });

  it('closes on an outside pointer press', async () => {
    const { content } = mount();
    const outside = document.createElement('button');
    document.body.append(outside);
    await press(document.querySelector<HTMLElement>('[data-popover-trigger]')!);
    expect(content.hidden).toBe(false);
    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(content.hidden).toBe(true);
  });

  it('stays open when pressing inside the content', async () => {
    const { content } = mount();
    await press(document.querySelector<HTMLElement>('[data-popover-trigger]')!);
    content.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(content.hidden).toBe(false);
  });

  // A disconnect while open (e.g. a lit-html reorder, which is a disconnect+reconnect) must not leave
  // the private `open` flag stale `true` against the freshly-reset-closed DOM `connectedCallback`
  // produces, or the first post-reconnect click would run the close path (a visual no-op) instead of
  // opening.
  it('opens on the first click after a disconnect while open (reconnect resync)', async () => {
    const { content, trigger } = mount();
    const el = trigger.closest('sb-popover') as HTMLElement;

    await press(trigger);
    expect(content.hidden).toBe(false);

    el.remove(); // disconnect while open: fires disconnectedCallback
    document.body.append(el); // reconnect: fires connectedCallback, re-inits DOM to closed

    await press(trigger);
    expect(content.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  // PopoverElement is non-modal (see the class JSDoc): unlike DialogElement it must not trap
  // Tab-cycling, but it moves focus to the first focusable element inside the content on open;
  // content with nothing focusable (plain explanatory text) leaves focus wherever it already was.
  describe('initial focus on open', () => {
    it('moves focus to the first focusable element inside the content', async () => {
      const el = document.createElement('sb-popover');
      const trigger = document.createElement('button');
      trigger.dataset.popoverTrigger = '';
      const content = document.createElement('div');
      content.dataset.popoverContent = '';
      const link = document.createElement('a');
      link.href = '#';
      link.textContent = 'Learn more';
      const secondLink = document.createElement('a');
      secondLink.href = '#';
      content.append(link, secondLink);
      el.append(trigger, content);
      document.body.append(el);

      await press(trigger);
      expect(content.hidden).toBe(false);
      expect(document.activeElement).toBe(link);
    });

    it('leaves focus in place when the content has no focusable element', async () => {
      const { trigger, content } = mount();
      trigger.focus();
      await press(trigger);
      expect(content.hidden).toBe(false);
      expect(document.activeElement).toBe(trigger);
    });
  });

  // Declarative `popovertarget` as a progressive enhancement over the imperative click-listener
  // path, gated on `'command' in HTMLButtonElement.prototype` (the fallback tracked by Baseline
  // `newly` since 2025-12-12 for the Invoker Commands API that check probes; see
  // scripts/statebloom-guards/baseline-fallback-expiries.tsv and ADR-0011). Every engine here has both, so the tests
  // above run the declarative path; these pin what is particular to it.
  describe('declarative popovertarget progressive enhancement', () => {
    it('wires popovertarget, and one click opens exactly once', async () => {
      const { content, trigger } = mount();
      expect(trigger.getAttribute('popovertarget')).toBe(content.id);
      // Double-toggle guard: a click listener beside the native `popovertarget` action would open
      // the popover and close it again in the same click.
      await press(trigger);
      expect(content.matches(':popover-open')).toBe(true);
      expect(content.hidden).toBe(false);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
    });

    it('follows the popover toggle event, from any triggering mechanism', async () => {
      const { content, trigger } = mount();
      expect(trigger.getAttribute('data-state')).toBe('closed');
      let done = toggled(content);
      content.showPopover();
      await done;
      expect(content.hidden).toBe(false);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(trigger.getAttribute('data-state')).toBe('open');
      expect(content.getAttribute('data-state')).toBe('open');

      done = toggled(content);
      content.hidePopover();
      await done;
      expect(content.hidden).toBe(true);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.getAttribute('data-state')).toBe('closed');
      expect(content.getAttribute('data-state')).toBe('closed');
    });

    it('opens from the keyboard with no click listener', async () => {
      const { content, trigger } = mount();
      trigger.focus();
      const done = toggled(content);
      await userEvent.keyboard('{Enter}');
      await done;
      expect(content.hidden).toBe(false);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
    });
  });

  // The `toggle` event arrives in a later task; synthetic events keep the dismissal inside the task
  // of the opening click.
  describe('dismissal before the toggle event', () => {
    it.each([
      ['an outside press', () => new MouseEvent('mousedown', { bubbles: true })],
      ['Escape', () => new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })],
    ])('closes on %s made in the task of the opening click', async (_name, dismissal) => {
      const { content, trigger } = mount();
      const done = toggled(content);
      trigger.click();
      document.body.dispatchEvent(dismissal());
      await done;
      expect(content.matches(':popover-open')).toBe(false);
      expect(content.hidden).toBe(true);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });

    it('closes on focus leaving in the task of the opening click', async () => {
      const { content, trigger } = mount();
      const outside = document.createElement('button');
      document.body.append(outside);
      const done = toggled(content);
      trigger.focus();
      trigger.click();
      outside.focus();
      await done;
      expect(content.matches(':popover-open')).toBe(false);
      expect(content.hidden).toBe(true);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(outside);
    });

    it('leaves Escape unclaimed when the open is canceled', () => {
      const { content, trigger } = mount();
      content.addEventListener('beforetoggle', (event) => event.preventDefault());
      trigger.click();
      const escape = new KeyboardEvent('keydown', { cancelable: true, key: 'Escape' });
      document.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(false);
    });
  });

  describe.each(['invoker', 'click fallback'])('show() and close(), %s path', (path) => {
    const command = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, 'command')!;
    beforeEach(() => {
      if (path !== 'invoker') delete (HTMLButtonElement.prototype as { command?: unknown }).command;
    });
    afterEach(() => {
      Object.defineProperty(HTMLButtonElement.prototype, 'command', command);
    });

    function state(content: HTMLElement, trigger: HTMLElement): unknown[] {
      return [
        content.hidden,
        content.matches(':popover-open'),
        content.getAttribute('data-state'),
        trigger.getAttribute('aria-expanded'),
      ];
    }

    it('open and close from code, staying put through the queued toggle events', async () => {
      const { content, trigger } = mount();
      const el = trigger.closest('sb-popover')!;
      const outside = document.createElement('button');
      outside.textContent = 'Submit';
      outside.addEventListener('click', () => el.show());
      document.body.append(outside);

      let done = toggled(content);
      await userEvent.click(outside);
      await done;
      el.show();
      expect(state(content, trigger)).toEqual([false, true, 'open', 'true']);

      // WebKit does not focus a clicked button.
      outside.focus();
      done = toggled(content);
      el.close();
      await done;
      el.close();
      expect(state(content, trigger)).toEqual([true, false, 'closed', 'false']);
      expect(document.activeElement).toBe(outside);

      done = toggled(content);
      el.show();
      await done;
      expect(state(content, trigger)).toEqual([false, true, 'open', 'true']);
    });

    it('says collapsed on close() from the content before the focus returns to the trigger', async () => {
      const { content, trigger } = mount();
      const el = trigger.closest('sb-popover')!;
      const field = document.createElement('input');
      content.append(field);
      el.show();
      expect(document.activeElement).toBe(field);

      const now = (): unknown[] => [
        document.activeElement,
        content.matches(':popover-open'),
        trigger.getAttribute('aria-expanded'),
        trigger.hasAttribute('popovertarget'),
      ];
      const closed = el.close();
      expect(el.close()).toBe(closed);
      expect(now()).toEqual([field, true, 'false', false]);
      await new Promise(requestAnimationFrame);
      expect(now()).toEqual([field, true, 'false', false]);
      await closed;
      expect(document.activeElement).toBe(trigger);
      expect(state(content, trigger)).toEqual([true, false, 'closed', 'false']);
      // Closed already.
      await el.close();
    });

    it.each(['show()', 'removal', 'an outside press'])(
      'resolves the promise of a close that %s ends before its frames',
      async (end) => {
        const { content, trigger } = mount();
        const el = trigger.closest('sb-popover')!;
        content.append(document.createElement('input'));
        el.show();
        // No frame comes: what ends the close has to resolve it.
        const frame = window.requestAnimationFrame;
        window.requestAnimationFrame = () => 0;
        try {
          const closed = el.close();
          if (end === 'show()') el.show();
          else if (end === 'removal') el.remove();
          else document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
          await closed;
        } finally {
          window.requestAnimationFrame = frame;
        }
        expect(content.matches(':popover-open')).toBe(end === 'show()');
      }
    );

    it('does nothing before connect or without content', () => {
      const detached = new PopoverElement();
      detached.innerHTML = '<button data-popover-trigger></button><div data-popover-content></div>';
      detached.show();
      detached.close();
      expect(detached.querySelector('[aria-expanded], [data-state]')).toBeNull();

      const partial = new PopoverElement();
      partial.innerHTML = '<button data-popover-trigger></button>';
      document.body.append(partial);
      partial.show();
      partial.close();
      expect(partial.querySelector('[aria-expanded]')).toBeNull();
    });
  });

  // An engine without invoker commands takes the imperative click-listener path.
  describe('imperative fallback', () => {
    const command = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, 'command')!;
    beforeEach(() => {
      delete (HTMLButtonElement.prototype as { command?: unknown }).command;
    });
    afterEach(() => {
      Object.defineProperty(HTMLButtonElement.prototype, 'command', command);
    });

    it('opens on a click, or the click Enter and Space dispatch, and closes on the next', () => {
      const { content, trigger } = mount();
      expect(trigger.hasAttribute('popovertarget')).toBe(false);
      trigger.click();
      expect(content.hidden).toBe(false);
      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      trigger.click();
      expect(content.hidden).toBe(true);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });
  });
});
