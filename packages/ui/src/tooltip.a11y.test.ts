// Integration coverage: mounts the unmodified `TooltipElement` from `@statebloom/view/overlays` with
// `tooltipContentClass()` applied through `class`, and checks that the composition leaves the
// element's role, `aria-describedby` wiring and focus/Escape behaviour untouched. The module is
// styling only (see `tooltip.ts`'s file header);
// `packages/view/src/overlays/tooltip.a11y.test.ts` covers the element itself.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineTooltip } from '@statebloom/view/overlays';
import { tooltipContentClass } from './tooltip.js';

beforeAll(() => {
  // A distinct tag from the view package's own 'sb-tooltip' registration.
  defineTooltip('sb-styled-tooltip');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  readonly content: HTMLElement;
  readonly host: HTMLElement;
  readonly trigger: HTMLButtonElement;
}

function mount(styled: boolean): Mounted {
  const host = document.createElement('sb-styled-tooltip');
  host.innerHTML = `
    <button type="button" data-tooltip-trigger aria-label="Download">D</button>
    <div data-tooltip-content class="${styled ? tooltipContentClass() : ''}">Download as CSV</div>`;
  document.body.append(host);
  return {
    content: host.querySelector<HTMLElement>('[data-tooltip-content]')!,
    host,
    trigger: host.querySelector<HTMLButtonElement>('[data-tooltip-trigger]')!,
  };
}

describe('tooltip styling: ARIA matches the plain element', () => {
  it('a styled and a plain tooltip expose the same role, state and wiring; only class differs', () => {
    const styled = mount(true);
    const plain = mount(false);
    for (const attr of ['role', 'hidden', 'popover', 'data-state']) {
      expect(styled.content.getAttribute(attr)).toBe(plain.content.getAttribute(attr));
    }
    expect(styled.content.getAttribute('role')).toBe('tooltip');
    expect(styled.trigger.getAttribute('aria-describedby')).toBe(styled.content.id);
    expect(plain.trigger.getAttribute('aria-describedby')).toBe(plain.content.id);
    expect(styled.content.className).not.toBe('');
    expect(plain.content.className).toBe('');
  });
});

describe('tooltip styling: behaviour is the element’s', () => {
  it('keyboard focus opens the bubble and blur closes it', () => {
    const { content, trigger } = mount(true);
    expect(content.hidden).toBe(true);
    trigger.focus();
    expect(content.hidden).toBe(false);
    expect(content.getAttribute('data-state')).toBe('open');
    trigger.blur();
    expect(content.hidden).toBe(true);
  });

  it('Escape closes it and leaves focus on the trigger', () => {
    const { content, trigger } = mount(true);
    trigger.focus();
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
    expect(content.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  it('the bubble never takes focus: the class adds no tabindex and the trigger is the only stop', () => {
    const { content, host, trigger } = mount(true);
    trigger.focus();
    expect(content.hasAttribute('tabindex')).toBe(false);
    expect(Array.from(host.querySelectorAll('button, a[href], input, [tabindex]'))).toEqual([
      trigger,
    ]);
  });
});
