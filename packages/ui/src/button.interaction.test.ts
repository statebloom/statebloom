// Documented interactions of the button, driven with real input in each engine.
import './test-setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from '@statebloom/view/view';
import { button, type ButtonOptions } from './button.js';
import { between, tab } from './tab.test.support.js';

afterEach(() => document.body.replaceChildren());

function mount(options: ButtonOptions = {}): {
  clicked: () => number;
  element: HTMLButtonElement;
} {
  const click = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  render(button({ ...options, onClick: click }, 'Save'), host);
  return {
    element: host.querySelector('button')!,
    clicked: () => click.mock.calls.length,
  };
}

describe('button with real input', () => {
  it('a click, Enter and Space each activate it once', async () => {
    const { element, clicked } = mount();
    await userEvent.click(element);
    expect(clicked()).toBe(1);
    element.focus();
    await userEvent.keyboard('{Enter}');
    expect(clicked()).toBe(2);
    await userEvent.keyboard(' ');
    expect(clicked()).toBe(3);
  });

  it.each(['disabled', 'loading'] as const)('a %s button ignores the pointer', async (state) => {
    const { element, clicked } = mount({ [state]: true });
    await userEvent.click(element, { force: true });
    expect(clicked()).toBe(0);
  });

  it('Tab and Shift+Tab move between buttons and skip a disabled one', async () => {
    const row = document.createElement('div');
    const [first, disabled, last] = [mount(), mount({ disabled: true }), mount()].map(
      ({ element }) => element
    );
    document.body.append(row);
    row.append(first!, disabled!, last!);
    const { before } = between(row);
    before.focus();
    await tab();
    expect(document.activeElement).toBe(first);
    await tab();
    expect(document.activeElement).toBe(last);
    await tab({ shift: true });
    expect(document.activeElement).toBe(first);
  });
});
