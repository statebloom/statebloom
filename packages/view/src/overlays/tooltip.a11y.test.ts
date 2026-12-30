// a11y coverage for TooltipElement, with plain DOM assertions: role=tooltip + aria-describedby
// wiring, show-on-focus/hover, hide-on-blur/leave/Escape without moving focus.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { TooltipElement } from './tooltip.js';

// Mirrors the module-level `HOVER_CLOSE_GRACE_MS` in tooltip.ts. Not imported directly (it is
// a private implementation constant, not part of the public module surface); keep the two in sync.
const HOVER_CLOSE_GRACE_MS = 200;

beforeAll(() => {
  if (!customElements.get('sb-tooltip')) {
    customElements.define('sb-tooltip', TooltipElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

/** Somewhere for the pointer to be that is clear of the trigger and its bubble. */
function mountElsewhere(): HTMLElement {
  const elsewhere = document.createElement('p');
  elsewhere.textContent = 'elsewhere';
  elsewhere.style.marginTop = '200px';
  document.body.append(elsewhere);
  return elsewhere;
}

function mount(): { content: HTMLElement; trigger: HTMLButtonElement } {
  const el = document.createElement('sb-tooltip');
  const trigger = document.createElement('button');
  trigger.dataset.tooltipTrigger = '';
  trigger.textContent = 'Save';
  const content = document.createElement('div');
  content.dataset.tooltipContent = '';
  content.textContent = 'Save plan · ⌘S';
  el.append(trigger, content);
  document.body.append(el);
  return { content, trigger };
}

describe('TooltipElement a11y', () => {
  it('wires role=tooltip + aria-describedby and starts closed', () => {
    const { content, trigger } = mount();
    expect(content.getAttribute('role')).toBe('tooltip');
    expect(trigger.getAttribute('aria-describedby')).toBe(content.id);
    expect(content.hidden).toBe(true);
    expect(content.getAttribute('data-state')).toBe('closed');
  });

  it('is keyboard-reachable — shows on focus and hides on blur (shortcut-hint path)', () => {
    const { content, trigger } = mount();
    trigger.dispatchEvent(new FocusEvent('focus'));
    expect(content.hidden).toBe(false);
    expect(content.getAttribute('data-state')).toBe('open');

    trigger.dispatchEvent(new FocusEvent('blur'));
    expect(content.hidden).toBe(true);
    expect(content.getAttribute('data-state')).toBe('closed');
  });

  it('shows on pointer hover and hides on pointer leave after the close grace period', () => {
    vi.useFakeTimers();
    try {
      const { content, trigger } = mount();
      trigger.dispatchEvent(new Event('pointerenter'));
      expect(content.hidden).toBe(false);

      trigger.dispatchEvent(new Event('pointerleave'));
      // SC 1.4.13 Hoverable: the tooltip must stay open immediately after pointerleave so the pointer
      // has time to travel onto the content.
      expect(content.hidden).toBe(false);
      expect(content.getAttribute('data-state')).toBe('open');

      vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS);
      expect(content.hidden).toBe(true);
      expect(content.getAttribute('data-state')).toBe('closed');
    } finally {
      vi.useRealTimers();
    }
  });

  // SC 1.4.13 Persistent, with real pointer input. Fake timers are installed before the pointer
  // moves, so advancing them runs any close the movement scheduled.
  it('stays open when the pointer passes over a focused trigger', async () => {
    const { content, trigger } = mount();
    const elsewhere = mountElsewhere();
    await userEvent.hover(elsewhere);
    vi.useFakeTimers();
    try {
      trigger.focus();
      await userEvent.hover(trigger);
      await userEvent.hover(elsewhere);
      vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS);
      expect(content.getAttribute('data-state')).toBe('open');

      trigger.blur();
      expect(content.getAttribute('data-state')).toBe('closed');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['trigger', 'content'] as const)(
    'stays open on blur while the pointer is over the %s, then closes when it leaves',
    async (part) => {
      const parts = mount();
      const elsewhere = mountElsewhere();
      await userEvent.hover(elsewhere);
      vi.useFakeTimers();
      try {
        parts.trigger.focus();
        await userEvent.hover(parts[part]);
        vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS);
        parts.trigger.blur();
        vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS);
        expect(parts.content.getAttribute('data-state')).toBe('open');

        await userEvent.hover(elsewhere);
        vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS);
        expect(parts.content.getAttribute('data-state')).toBe('closed');
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('forgets a hover on content that Escape hid, so a later blur still closes', () => {
    const { content, trigger } = mount();
    content.dispatchEvent(new Event('pointerenter'));
    trigger.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    trigger.focus();
    expect(content.getAttribute('data-state')).toBe('open');
    trigger.blur();
    expect(content.getAttribute('data-state')).toBe('closed');
  });

  it('keeps the tooltip open when the pointer travels from the trigger onto the content (SC 1.4.13 Hoverable)', () => {
    vi.useFakeTimers();
    try {
      const { content, trigger } = mount();
      trigger.dispatchEvent(new Event('pointerenter'));
      expect(content.hidden).toBe(false);

      trigger.dispatchEvent(new Event('pointerleave'));
      // Advance partway through the grace period — not far enough for the close to fire — to model
      // realistic pointer travel time across the anchor gap.
      vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS / 2);
      content.dispatchEvent(new Event('pointerenter'));
      // Re-entering the content must cancel the pending close entirely, not just delay it.
      vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS * 2);
      expect(content.hidden).toBe(false);
      expect(content.getAttribute('data-state')).toBe('open');
    } finally {
      vi.useRealTimers();
    }
  });

  it('dismisses once the pointer leaves both the trigger and the content', () => {
    vi.useFakeTimers();
    try {
      const { content, trigger } = mount();
      trigger.dispatchEvent(new Event('pointerenter'));
      trigger.dispatchEvent(new Event('pointerleave'));
      content.dispatchEvent(new Event('pointerenter'));
      expect(content.hidden).toBe(false);

      content.dispatchEvent(new Event('pointerleave'));
      expect(content.hidden).toBe(false); // still inside the grace period
      vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS);
      expect(content.hidden).toBe(true);
      expect(content.getAttribute('data-state')).toBe('closed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('Escape dismisses a hover-opened tooltip while focus is elsewhere ', () => {
    const { content, trigger } = mount();
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    trigger.dispatchEvent(new Event('pointerenter'));
    expect(content.getAttribute('data-state')).toBe('open');
    const esc = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
    document.body.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(content.getAttribute('data-state')).toBe('closed');
    expect(document.activeElement).toBe(other);
  });

  it('after Escape no document keydown listener remains', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    try {
      const { trigger } = mount();
      trigger.dispatchEvent(new Event('pointerenter'));
      const added = add.mock.calls.filter(([t]) => t === 'keydown').length;
      document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      const removed = remove.mock.calls.filter(([t]) => t === 'keydown').length;
      expect(added).toBe(1);
      expect(removed).toBe(1);
      const second = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Escape',
      });
      document.body.dispatchEvent(second);
      expect(second.defaultPrevented).toBe(false);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it('Escape from the trigger closes with focus unchanged on the trigger', () => {
    const { content, trigger } = mount();
    trigger.focus();
    trigger.dispatchEvent(new Event('pointerenter'));
    trigger.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    expect(content.getAttribute('data-state')).toBe('closed');
    expect(document.activeElement).toBe(trigger);
  });

  it('cancels a pending pointer-driven close on Escape and does not let it fire later', () => {
    vi.useFakeTimers();
    try {
      const { content, trigger } = mount();
      trigger.focus();
      trigger.dispatchEvent(new FocusEvent('focus'));
      trigger.dispatchEvent(new Event('pointerenter'));
      trigger.dispatchEvent(new Event('pointerleave'));
      expect(content.hidden).toBe(false);

      trigger.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
      expect(content.hidden).toBe(true);

      // If the pointer-driven close timer wasn't cancelled, it would fire here against a since-closed
      // tooltip — harmlessly idempotent in this exact sequence, but the real hazard this guards is a
      // *re-opened* tooltip getting clobbered by a stale timer (next test).
      vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS * 2);
      expect(content.hidden).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rapid enter/leave cycling leaves no stranded open tooltip and no leaked timer', () => {
    vi.useFakeTimers();
    try {
      const { content, trigger } = mount();
      for (let i = 0; i < 20; i += 1) {
        trigger.dispatchEvent(new Event('pointerenter'));
        trigger.dispatchEvent(new Event('pointerleave'));
        vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS / 4);
      }
      // Final state was mid-cycle leave with no re-entry after — let the last scheduled close resolve.
      vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS);
      expect(content.hidden).toBe(true);
      expect(vi.getTimerCount()).toBe(0);

      // A stale timer re-opening or re-closing the tooltip on a subsequent, independent interaction
      // would also show up as an unexpected state change here.
      trigger.dispatchEvent(new Event('pointerenter'));
      expect(content.hidden).toBe(false);
      vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS * 5);
      // Still open — no stray timer from the earlier cycling should have closed it.
      expect(content.hidden).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears a pending close timer on disconnect (no leaked timer)', () => {
    vi.useFakeTimers();
    try {
      const { content, trigger } = mount();
      const el = trigger.closest('sb-tooltip') as HTMLElement;
      trigger.dispatchEvent(new Event('pointerenter'));
      trigger.dispatchEvent(new Event('pointerleave'));
      expect(content.hidden).toBe(false);

      el.remove();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dismisses on Escape while keeping focus on the trigger', () => {
    const { content, trigger } = mount();
    trigger.focus();
    trigger.dispatchEvent(new FocusEvent('focus'));
    expect(content.hidden).toBe(false);

    trigger.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    expect(content.hidden).toBe(true);
    // A tooltip is not a dialog — Escape must not move focus off the trigger.
    expect(document.activeElement).toBe(trigger);
  });

  it('preserves a consumer-supplied aria-describedby by appending, not replacing', () => {
    const el = document.createElement('sb-tooltip');
    const trigger = document.createElement('button');
    trigger.dataset.tooltipTrigger = '';
    trigger.setAttribute('aria-describedby', 'existing-help');
    const content = document.createElement('div');
    content.dataset.tooltipContent = '';
    el.append(trigger, content);
    document.body.append(el);

    expect(trigger.getAttribute('aria-describedby')).toBe(`existing-help ${content.id}`);
  });

  // A disconnect while open (e.g. a lit-html reorder, which is a disconnect+reconnect) must not leave
  // the private `open` flag stale `true` against the freshly-reset-closed DOM `connectedCallback`
  // produces, or the first post-reconnect show would be a no-op (`setOpen`'s `next === this.open`
  // guard would trip).
  it('shows on the first interaction after a disconnect while open (reconnect resync)', () => {
    const { content, trigger } = mount();
    const el = trigger.closest('sb-tooltip') as HTMLElement;

    trigger.dispatchEvent(new Event('pointerenter'));
    expect(content.hidden).toBe(false);

    el.remove(); // disconnect while open: fires disconnectedCallback
    document.body.append(el); // reconnect: fires connectedCallback, re-inits DOM to closed

    trigger.dispatchEvent(new Event('pointerenter'));
    expect(content.hidden).toBe(false);
    expect(content.getAttribute('data-state')).toBe('open');
  });

  // `connectedCallback` must not append this tooltip's own id to aria-describedby again on every
  // reconnect (which would duplicate the token: "tt-1 tt-1 tt-1 …"), while still preserving any
  // consumer-supplied token.
  it('does not duplicate its own id in aria-describedby across reconnects, but keeps a consumer token', () => {
    const el = document.createElement('sb-tooltip');
    const trigger = document.createElement('button');
    trigger.dataset.tooltipTrigger = '';
    trigger.setAttribute('aria-describedby', 'existing-help');
    const content = document.createElement('div');
    content.dataset.tooltipContent = '';
    el.append(trigger, content);
    document.body.append(el);

    el.remove();
    document.body.append(el);
    el.remove();
    document.body.append(el);

    const tokens = (trigger.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    expect(tokens.filter((token) => token === content.id).length).toBe(1);
    expect(tokens).toContain('existing-help');
  });

  // Escape on an open tooltip must claim the key (preventDefault) so an enclosing modal
  // <dialog> does not also run its native cancel/close path.
  it('claims Escape (defaultPrevented) while open, leaves it untouched while closed ', () => {
    const { content, trigger } = mount();
    const closedEsc = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    trigger.dispatchEvent(closedEsc);
    expect(closedEsc.defaultPrevented).toBe(false); // AC2
    trigger.dispatchEvent(new FocusEvent('focus'));
    expect(content.getAttribute('data-state')).toBe('open');
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    trigger.dispatchEvent(esc);
    expect(content.getAttribute('data-state')).toBe('closed');
    expect(esc.defaultPrevented).toBe(true); // AC1
  });
});
