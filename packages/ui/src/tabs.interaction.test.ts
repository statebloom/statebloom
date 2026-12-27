// Documented interactions of the tabs, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineTabs, type TabsElement } from './tabs.js';
import { between, tab } from './tab.test.support.js';

beforeAll(() => defineTabs());
afterEach(() => document.body.replaceChildren());

function mount(orientation: 'horizontal' | 'vertical' = 'horizontal') {
  const onChange = vi.fn();
  const element = document.createElement('sb-tabs') as TabsElement;
  Object.assign(element, {
    label: 'Sections',
    orientation,
    tabs: [
      { content: 'One', value: 'one' },
      { content: 'Two', value: 'two' },
      { content: 'Three', value: 'three', disabled: true },
    ],
    value: 'one',
  });
  element.addEventListener('change', () => onChange(element.value));
  document.body.append(element);
  const tabs = [...element.querySelectorAll<HTMLElement>('[role="tab"]')];
  return { one: tabs[0]!, two: tabs[1]!, onChange };
}

describe('tabs with real input', () => {
  it('a click selects a tab', async () => {
    const { two, onChange } = mount();
    await userEvent.click(two);
    expect(onChange).toHaveBeenLastCalledWith('two');
    expect(two.getAttribute('aria-selected')).toBe('true');
  });

  it('arrows and Home and End select and focus, wrapping past the disabled tab', async () => {
    const { one, two } = mount();
    one.focus();
    for (const [key, target] of [
      ['{ArrowRight}', two],
      ['{ArrowRight}', one],
      ['{ArrowLeft}', two],
      ['{Home}', one],
      ['{End}', two],
    ] as const) {
      await userEvent.keyboard(key);
      expect(document.activeElement).toBe(target);
      expect(target.getAttribute('aria-selected')).toBe('true');
    }
  });

  it('a vertical strip takes Arrow Down and Arrow Up', async () => {
    const { one, two } = mount('vertical');
    one.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(two);
    await userEvent.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(one);
  });

  it('Tab enters on the selected tab and leaves the strip', async () => {
    const { two } = mount();
    const { after, before } = between(document.querySelector('sb-tabs')!);
    await userEvent.click(two);
    before.focus();
    await tab();
    expect(document.activeElement).toBe(two);
    await tab();
    expect(document.activeElement).toBe(after);
    await tab({ shift: true });
    expect(document.activeElement).toBe(two);
  });

  it('swaps the horizontal arrows in right-to-left', async () => {
    const { one, two } = mount();
    document.querySelector('sb-tabs')!.setAttribute('dir', 'rtl');
    one.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(two);
    expect(two.getAttribute('aria-selected')).toBe('true');
  });
});
