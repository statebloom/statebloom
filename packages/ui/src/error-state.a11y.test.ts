// a11y coverage for the generic ErrorState primitive. Contract: `role="alert"` is unconditional, so
// every rendered error is announced, and the two variants (`page`, `banner`) map to the two shapes
// a consuming application typically needs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@statebloom/view';
import { errorState, errorStateClass } from './error-state.js';

let container: HTMLDivElement;

function mount(node: unknown): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container.firstElementChild as HTMLElement;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('errorState — semantics', () => {
  it('always renders role="alert"', () => {
    const el = mount(errorState({ message: 'Failed to load members' }));
    expect(el.getAttribute('role')).toBe('alert');
    expect(el.textContent?.trim()).toBe('Failed to load members');
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(
      mount(errorState({ message: 'x', testId: 'member.error' })).getAttribute('data-testid')
    ).toBe('member.error');
    expect(mount(errorState({ message: 'x' })).hasAttribute('data-testid')).toBe(false);
  });
});

describe('errorStateClass — layout mapping (bridged @theme utilities only, danger not destructive)', () => {
  it('defaults to the page (centered) layout', () => {
    const cls = errorStateClass({});
    expect(cls).toContain('sb:text-center');
    expect(cls).toContain('sb:text-danger-soft-text');
  });

  it('maps the banner layout', () => {
    const cls = errorStateClass({ layout: 'banner' });
    expect(cls).toContain('sb:bg-danger-soft');
  });

  it('appends escape-hatch class last', () => {
    expect(errorStateClass({ class: 'mt-4' }).endsWith('mt-4')).toBe(true);
  });

  // both layouts rely purely on `text-danger-soft-text`/`bg-danger-soft`, which
  // collapse identically under forced-colors; each must carry a non-color channel too.
  it('carries a forced-colors channel on both layouts, and never opts out via forced-color-adjust', () => {
    for (const layout of ['page', 'banner'] as const) {
      const cls = errorStateClass({ layout });
      expect(cls, `${layout} must carry a forced-colors: class`).toMatch(/forced-colors:\S+/);
      expect(cls).not.toContain('forced-color-adjust');
    }
  });
});

// Recovery actions. See packages/ui/DESIGN.md, "error-state.ts", for the AC1/AC2/AC5 reasoning (typed action
// labels vs. arbitrary markup, `actionPending` ownership, `disabled` vs. `aria-disabled`, and the
// `role="alert"` re-announcement analysis).
describe('errorState — message-only stays supported', () => {
  it('renders no <button> at all when neither action is supplied', () => {
    const el = mount(errorState({ message: 'Failed to load members' }));
    expect(el.querySelector('button')).toBeNull();
    // Exactly the message, nothing appended.
    expect(el.textContent?.trim()).toBe('Failed to load members');
  });
});

describe('errorState — primary action', () => {
  it('renders a real <button> carrying the label as its accessible name, in StateBloom button styling', () => {
    const onActivate = vi.fn();
    const el = mount(
      errorState({
        message: 'Failed to load members',
        actionLabel: 'Retry',
        onActionActivate: onActivate,
      })
    );
    const btn = el.querySelector('button');
    expect(btn).not.toBeNull();
    expect(btn?.textContent?.trim()).toBe('Retry');
    expect(btn?.type).toBe('button');
    // StateBloom button behavior (AC4): reuses buttonClass's focus-ring/interactive classes, not a
    // hand-rolled element.
    expect(btn?.className).toContain('sb:focus-visible:ring-focus');
  });

  it('fires onActivate on click, and passes testId through', () => {
    const onActivate = vi.fn();
    const el = mount(
      errorState({
        message: 'x',
        actionLabel: 'Retry',
        testIds: { action: 'members.error.retry' },
        onActionActivate: onActivate,
      })
    );
    const btn = el.querySelector('button')!;
    expect(btn.getAttribute('data-testid')).toBe('members.error.retry');
    btn.click();
    expect(onActivate).toHaveBeenCalledOnce();
  });

  it('is a real, keyboard-focusable <button> in tab order — Enter/Space-activates via the platform, not app logic', () => {
    // Mirrors button.a11y.test.ts's own "keyboard-focusable (native button, real focus)" test: jsdom
    // does not simulate the browser's native default action (Enter/Space on a focused <button>
    // dispatching a synthetic `click`), so a unit test cannot observe that platform behavior directly.
    // What is verifiable here, and is the actual AC4 requirement, is that this renders a real
    // `<button type="button">` (not a hand-rolled `<div role="button">`, which would need Enter/Space
    // wired manually and would drop out of native tab order) and that its one activation path is the
    // same `click` every `button()` call site relies on.
    const onActivate = vi.fn();
    const el = mount(
      errorState({ message: 'x', actionLabel: 'Retry', onActionActivate: onActivate })
    );
    const btn = el.querySelector('button')!;
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.type).toBe('button');
    expect(btn.tabIndex).toBe(0);
    btn.focus();
    expect(document.activeElement).toBe(btn);
    btn.click();
    expect(onActivate).toHaveBeenCalledOnce();
  });
});

describe('errorState — accessible naming', () => {
  it('gives each action button an accessible name equal to its visible label, with no separate aria-label needed', () => {
    const el = mount(
      errorState({
        message: 'x',
        actionLabel: 'Retry loading members',
        secondaryActionLabel: 'Return to workspace',
      })
    );
    const [primary, secondary] = [...el.querySelectorAll('button')];
    // No aria-label override: the visible text content is the accessible name (WCAG 2.5.3 Label in
    // Name), so a screen reader and a sighted user hear/read the identical string.
    expect(primary?.hasAttribute('aria-label')).toBe(false);
    expect(primary?.textContent?.trim()).toBe('Retry loading members');
    expect(secondary?.hasAttribute('aria-label')).toBe(false);
    expect(secondary?.textContent?.trim()).toBe('Return to workspace');
  });
});

describe('errorState — secondary action', () => {
  it('renders both actions, primary first in DOM/keyboard order, secondary visually subordinate', () => {
    const el = mount(
      errorState({
        message: 'x',
        actionLabel: 'Retry',
        secondaryActionLabel: 'Go back',
      })
    );
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.textContent?.trim()).toBe('Retry');
    expect(buttons[1]?.textContent?.trim()).toBe('Go back');
    // Structural hierarchy: primary is buttonClass's filled `primary` variant, secondary the
    // lower-emphasis `outline` variant, never both the same weight.
    expect(buttons[0]?.className).toContain('sb:bg-neutral-strong');
    expect(buttons[1]?.className).not.toContain('sb:bg-neutral-strong');
    expect(buttons[1]?.className).toContain('sb:border-border-strong');
  });

  it('supports a secondary-only call (e.g. pure alternative navigation, no retry)', () => {
    const onActivate = vi.fn();
    const el = mount(
      errorState({ message: 'x', secondaryActionLabel: 'Go back', onActionActivate: onActivate })
    );
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons).toHaveLength(1);
    buttons[0]?.click();
    expect(onActivate).toHaveBeenCalledOnce();
  });
});

describe('errorState — pending retry', () => {
  it('sets aria-busy/aria-disabled (NOT native disabled) while pending, and keeps the label text present', () => {
    const el = mount(
      errorState({
        message: 'Failed to load members',
        actionLabel: 'Retry',
        actionPending: true,
      })
    );
    const btn = el.querySelector('button')!;
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    // Not native `disabled`: the button must stay in tab order and in the accessibility tree.
    expect(btn.hasAttribute('disabled')).toBe(false);
    expect(btn.disabled).toBe(false);
    // The error message itself stays visible; pending never blanks it out.
    expect(el.textContent).toContain('Failed to load members');
    // The label text node is retained (visually hidden, not removed), so the button is never blank.
    expect(btn.textContent?.trim()).toBe('Retry');
  });

  it('does not fire onActivate on click or repeat activation while pending', () => {
    const onActivate = vi.fn();
    const el = mount(
      errorState({
        message: 'x',
        actionLabel: 'Retry',
        actionPending: true,
        onActionActivate: onActivate,
      })
    );
    const btn = el.querySelector('button')!;
    btn.click();
    btn.click();
    btn.click();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('fires once per click when not pending, and stops firing the instant a re-render marks it pending', () => {
    const onActivate = vi.fn();
    const el = mount(
      errorState({ message: 'x', actionLabel: 'Retry', onActionActivate: onActivate })
    );
    const notPendingBtn = el.querySelector('button')!;
    notPendingBtn.click();
    expect(onActivate).toHaveBeenCalledOnce();

    // Simulate the caller re-rendering with its own pending flag set (the controlled idiom).
    render(
      errorState({
        message: 'x',
        actionLabel: 'Retry',
        actionPending: true,
        onActionActivate: onActivate,
      }),
      container
    );
    const pendingBtn = container.querySelector('button')!;
    pendingBtn.click();
    expect(onActivate).toHaveBeenCalledOnce(); // only the earlier, non-pending call
  });
});
