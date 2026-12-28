// The browser restores form state (Back, session restore, autofill). The group takes the choice into its
// value and summary, or the next toggle would report the old one. The tests call the callback the
// browser calls; `checkbox-group.restore.browser.test.ts` goes Back.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  defineCheckboxGroup,
  type CheckboxGroupElement,
  type CheckboxGroupItem,
} from './checkbox-group.js';
import { ownState } from './form.test.support.js';

beforeAll(() => defineCheckboxGroup());
afterEach(() => document.body.replaceChildren());

const A: CheckboxGroupItem = { label: 'A', value: 'a' };
const B: CheckboxGroupItem = { label: 'B', value: 'b' };
const C: CheckboxGroupItem = { checked: true, label: 'C', value: 'c' };
const boxes = (element: Element): HTMLButtonElement[] => [
  ...element.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'),
];
/** `aria-checked` of the summary, then of each item. */
const states = (element: Element): Array<string | null> =>
  boxes(element).map((box) => box.getAttribute('aria-checked'));
const entries = (form: HTMLFormElement): FormDataEntryValue[] => new FormData(form).getAll('g');

const restore = (element: CheckboxGroupElement, values: readonly string[]): void =>
  element.formStateRestoreCallback(JSON.stringify(values), 'restore');

function mount(items: readonly CheckboxGroupItem[]) {
  const element = Object.assign(document.createElement('sb-checkbox-group'), {
    items,
    label: 'Group',
    name: 'g',
  });
  const onChange = vi.fn();
  element.addEventListener('change', () => onChange(element.value));
  const form = document.createElement('form');
  form.append(element);
  document.body.append(form);
  return { element, form, onChange };
}

describe('restored form state in <sb-checkbox-group>', () => {
  it('reaches the summary at once and the item array of the next toggle', async () => {
    const { element, form, onChange } = mount([A, B]);
    const nodes = boxes(element);

    restore(element, ['a']);
    await element.updateComplete;

    expect(states(element)).toEqual(['mixed', 'true', 'false']);
    expect(entries(form)).toEqual(['a']);
    expect(boxes(element)).toEqual(nodes);
    expect(onChange).not.toHaveBeenCalled();

    await userEvent.click(nodes[2]!);
    expect(onChange.mock.calls).toEqual([[['a', 'b']]]);
    expect(states(element)).toEqual(['true', 'true', 'true']);
    expect(entries(form)).toEqual(['a', 'b']);
  });

  it('takes every item, checked or not', async () => {
    const { element, form, onChange } = mount([A, B, C]);
    restore(element, ['b', 'a']);
    await element.updateComplete;
    expect(states(element)).toEqual(['mixed', 'true', 'true', 'false']);
    expect(element.value).toEqual(['a', 'b']);
    expect(entries(form)).toEqual(['a', 'b']);
    await userEvent.click(boxes(element)[1]!);
    expect(onChange.mock.calls).toEqual([[['b']]]);
  });

  it('does not make a restored choice the default of a reset', async () => {
    const { element, form } = mount([A, C]);
    restore(element, ['a']);
    await element.updateComplete;
    expect(entries(form)).toEqual(['a']);
    form.reset();
    await element.updateComplete;
    expect(entries(form)).toEqual(['c']);
    expect(states(element)).toEqual(['mixed', 'false', 'true']);
  });

  it('shows a choice restored before there were items', async () => {
    const element = document.createElement('sb-checkbox-group');
    document.body.append(element);
    restore(element, ['b']);
    element.items = [A, B, C];
    await element.updateComplete;
    expect(states(element)).toEqual(['mixed', 'false', 'true', 'false']);
  });

  it('gives the browser the choice of a disabled item, and takes it back', async () => {
    const setFormValue = vi.spyOn(ElementInternals.prototype, 'setFormValue');
    const locked: CheckboxGroupItem = { ...C, disabled: true };
    const { element, form, onChange } = mount([A, locked]);
    // It submits nothing, but its choice is stored like any other.
    expect(setFormValue.mock.calls.at(-1)?.map(ownState)).toEqual([null, '["c"]']);
    setFormValue.mockRestore();

    restore(element, ['c']);
    await element.updateComplete;
    expect(states(element)).toEqual(['false', 'false', 'true']);
    expect(entries(form)).toEqual([]);
    await userEvent.click(boxes(element)[1]!);
    expect(onChange.mock.calls).toEqual([[['a', 'c']]]);
  });
});
