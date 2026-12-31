// Documented interactions of the tabs, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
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
  element.addEventListener('tab-change', () => onChange(element.value));
  document.body.append(element);
  const tabs = [...element.querySelectorAll<HTMLElement>('[role="tab"]')];
  return { one: tabs[0]!, two: tabs[1]!, onChange };
}

/** The tab button with `value`, as the page has it now. */
const byValue = (element: Element, value: string): HTMLButtonElement =>
  element.querySelector<HTMLButtonElement>(`[data-tab-value="${value}"]`)!;

describe('tabs while the list changes', () => {
  const spec = (value: string) => ({ content: value.toUpperCase(), value });
  it.each([
    ['removed', ['b', 'c']],
    ['prepended', ['new', 'a', 'b', 'c']],
  ])('focus stays on its tab when another one is %s before it', async (_change, next) => {
    const element = document.createElement('sb-tabs');
    Object.assign(element, { label: 'Files', tabs: ['a', 'b', 'c'].map(spec), value: 'b' });
    document.body.append(element);
    const focused = byValue(element, 'b');
    focused.focus();

    element.tabs = next.map(spec);
    await element.updateComplete;

    expect(document.activeElement).toBe(focused);
    expect(focused.dataset.tabValue).toBe('b');
    await expect.element(focused).toHaveAccessibleName('B');
    await userEvent.keyboard('{Enter}');
    expect(element.value).toBe('b');
  });
});

describe('a tab whose value is the empty string', () => {
  const filters = [
    { content: 'All', value: '' },
    { content: 'Open', value: 'open' },
  ];

  it('is selected by a click like any other, and the strip stays', async () => {
    const element = document.createElement('sb-tabs');
    Object.assign(element, { label: 'Filter', tabs: filters, value: 'open' });
    document.body.append(element);

    await userEvent.click(byValue(element, ''));

    expect(element.value).toBe('');
    expect(element.querySelectorAll('[role="tab"]')).toHaveLength(2);
    await expect.element(page.getByRole('tab', { name: 'All', selected: true })).toBeVisible();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(byValue(element, 'open'));
    expect(element.value).toBe('open');
  });

  it('without a value no tab is selected, and the first enabled one is the Tab stop', () => {
    const element = document.createElement('sb-tabs');
    element.tabs = [
      { content: 'Old', disabled: true, value: 'old' },
      { content: 'Open', value: 'open' },
      { content: 'Done', value: 'done' },
    ];
    element.label = 'Filter';
    document.body.append(element);

    const tabs = [...element.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([-1, 0, -1]);
    expect(page.getByRole('tab', { selected: true }).elements()).toEqual([]);
  });
});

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
