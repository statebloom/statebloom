// `<sb-checkbox-group>`: the derived summary, the roles and names, and the keys of its boxes.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import {
  type CheckboxGroupElement,
  type CheckboxGroupItem,
  checkboxGroupSummaryState,
  defineCheckboxGroup,
} from './checkbox-group.js';

beforeAll(() => defineCheckboxGroup());
afterEach(() => document.body.replaceChildren());

const ITEMS: readonly CheckboxGroupItem[] = [
  { label: 'Free', value: 'free' },
  { label: 'Pro', value: 'pro' },
  { disabled: true, label: 'Enterprise', value: 'enterprise' },
];

const boxes = (element: Element): HTMLButtonElement[] => [
  ...element.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'),
];
/** `aria-checked` of "select all", then of each item. */
const states = (element: Element): Array<string | null> =>
  boxes(element).map((box) => box.getAttribute('aria-checked'));

function mount(options: Partial<CheckboxGroupElement> = {}) {
  const el = Object.assign(document.createElement('sb-checkbox-group'), {
    items: ITEMS,
    label: 'Plans',
    ...options,
  });
  const onChange = vi.fn();
  el.addEventListener('change', () => onChange(el.value));
  document.body.append(el);
  return { el, onChange };
}

describe('checkboxGroupSummaryState — the pure derivation', () => {
  it('all checked -> checked', () => {
    expect(checkboxGroupSummaryState([{ checked: true }, { checked: true }])).toBe('checked');
  });

  it('none checked -> unchecked', () => {
    expect(checkboxGroupSummaryState([{ checked: false }, { checked: false }])).toBe('unchecked');
  });

  it('some checked -> indeterminate', () => {
    expect(checkboxGroupSummaryState([{ checked: true }, { checked: false }])).toBe(
      'indeterminate'
    );
  });

  it('empty set -> unchecked (nothing to be indeterminate about)', () => {
    expect(checkboxGroupSummaryState([])).toBe('unchecked');
  });
});

describe('<sb-checkbox-group> structure', () => {
  it('is a group named by its legend, with "select all" and one box per item', () => {
    const { el } = mount();
    const group = page.getByRole('group', { exact: true, name: 'Plans' }).element();
    expect(group).toBe(el.querySelector('fieldset'));
    expect(boxes(group).map((box) => box.getAttribute('aria-labelledby'))).toEqual(
      [...el.querySelectorAll('label')].map((label) => label.id)
    );
    for (const name of ['Select all', 'Free', 'Pro', 'Enterprise']) {
      expect(page.getByRole('checkbox', { exact: true, name }).elements()).toHaveLength(1);
    }
    expect(group.className).not.toMatch(/(^|\s)(?:sb:)?h-\d/);
  });

  it('takes its name from an outside label, whose click moves focus and checks nothing', () => {
    document.body.innerHTML =
      '<label for="g">Channels</label><sb-checkbox-group id="g"></sb-checkbox-group>';
    const el = document.querySelector('sb-checkbox-group')!;
    expect(el.childElementCount).toBe(0); // nothing without items
    el.items = ITEMS;
    el.focus(); // does the pending render first
    expect(page.getByRole('group', { exact: true, name: 'Channels' }).elements()).toHaveLength(1);
    el.blur();
    document.querySelector('label')!.click();
    expect(document.activeElement).toBe(boxes(el)[0]);
    expect(el.value).toEqual([]);
  });

  it('says "required" at the end of its name, in the language of the page', async () => {
    const { el } = mount({ required: true });
    const group = page.getByRole('group').first();
    await expect.element(group).toHaveAccessibleName('Plans required');
    await expect.element(group).toHaveAccessibleDescription('');
    const legend = el.querySelector('legend')!.cloneNode(true) as Element;
    for (const hidden of legend.querySelectorAll('[aria-hidden]')) hidden.remove();
    expect(legend.textContent).toBe('Plans required');

    el.messages = { required: 'erforderlich' };
    await el.updateComplete;
    await expect.element(group).toHaveAccessibleName('Plans erforderlich');
    el.required = false;
    await el.updateComplete;
    await expect.element(group).toHaveAccessibleName('Plans');
    expect(el.textContent).not.toContain('erforderlich');
  });

  it.each([
    ['beside', '<label for="g">Channels</label><sb-checkbox-group id="g"></sb-checkbox-group>'],
    ['around', '<label>Channels <sb-checkbox-group></sb-checkbox-group></label>'],
  ])('named by a label %s it, says "required" in its description', async (_, markup) => {
    document.body.innerHTML = markup;
    const el = document.querySelector('sb-checkbox-group')!;
    el.items = ITEMS;
    await el.updateComplete;
    const group = page.elementLocator(el.querySelector('fieldset')!);
    await expect.element(group).toHaveAccessibleName('Channels');
    await expect.element(group).toHaveAccessibleDescription('');

    el.required = true;
    await el.updateComplete;
    await expect.element(group).toHaveAccessibleName('Channels');
    await expect.element(group).toHaveAccessibleDescription('required');
  });

  it('nests each box in its label in the card layout', () => {
    const { el } = mount({ layout: 'card' });
    const labels = [...el.querySelectorAll('label')];
    expect(labels.map((label) => label.querySelector('[role="checkbox"]'))).toEqual(boxes(el));
  });

  it('shows its options: the summary name, the marker, test ids and classes', async () => {
    const { el } = mount({
      items: [{ label: 'Free', testId: 'free', value: 'free' }],
      required: true,
      rootClass: 'gap-4',
      selectAllLabel: 'Everything',
      testId: 'plans',
    });
    expect(el.querySelector('legend')!.textContent).toBe('Plans * required');
    expect(el.querySelector('label')!.textContent!.trim()).toBe('Everything');
    expect(boxes(el).map((box) => box.dataset.testid)).toEqual(['plans.select-all', 'free']);
    expect(el.querySelector('fieldset')).toHaveClass('gap-4');
    el.selectAllLabel = undefined;
    el.messages = { selectAll: 'All plans' };
    await el.updateComplete;
    expect(el.querySelector('label')!.textContent!.trim()).toBe('All plans');
  });
});

describe('<sb-checkbox-group> summary and keys', () => {
  it.each([
    [[], 'false'],
    [['free'], 'mixed'],
    [['free', 'pro'], 'true'],
  ])('with %j the summary is %s', (value, expected) => {
    const { el } = mount({ value });
    expect(states(el)[0]).toBe(expected);
  });

  it('"select all" checks every enabled item, then clears them', async () => {
    const { el, onChange } = mount();
    boxes(el)[0]!.click();
    await el.updateComplete;
    expect(states(el)).toEqual(['true', 'true', 'true', 'false']);
    boxes(el)[0]!.click();
    expect(onChange.mock.calls).toEqual([[['free', 'pro']], [[]]]);
  });

  it('reports nothing for a "select all" that changes nothing, and for a disabled item', () => {
    const { el, onChange } = mount({
      items: [
        { checked: true, disabled: true, label: 'Free', value: 'free' },
        { disabled: true, label: 'Pro', value: 'pro' },
      ],
    });
    const heard = vi.fn();
    el.addEventListener('input', heard);
    for (const box of boxes(el)) box.click();
    expect(heard).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(el.value).toEqual(['free']);
  });

  it('a held Space toggles once, and Enter submits the form in place of toggling', () => {
    const { el, onChange } = mount();
    const form = document.createElement('form');
    const submit = vi.fn((event: Event) => event.preventDefault());
    form.addEventListener('submit', submit);
    document.body.append(form);
    form.append(el);
    const press = (key: string, repeat: boolean): boolean =>
      boxes(el)[1]!.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, repeat })
      );
    for (const repeat of [false, true, true]) expect(press(' ', repeat)).toBe(false);
    expect(onChange.mock.calls).toEqual([[['free']]]);
    expect(press('Enter', false)).toBe(false);
    expect(submit).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('disables every box', async () => {
    const { el, onChange } = mount({ disabled: true });
    expect(el.querySelector('fieldset')).toBeDisabled();
    expect(boxes(el).every((box) => box.disabled)).toBe(true);
    for (const box of boxes(el)) box.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('one click changes the box and the summary, and no other node', async () => {
    const { el } = mount({
      items: Array.from({ length: 50 }, (_, i) => ({ label: `Item ${i}`, value: `v${i}` })),
    });
    const touched = new Set<Element>();
    const observer = new MutationObserver((records) => {
      for (const { target } of records) touched.add((target as Element).closest('button')!);
    });
    observer.observe(el, { attributes: true, childList: true, subtree: true });
    const [all, first] = boxes(el);
    first!.click();
    await el.updateComplete;
    await vi.waitFor(() => expect(touched.size).toBeGreaterThan(0));
    observer.disconnect();
    expect(touched).toEqual(new Set([all, first]));
  });
});
