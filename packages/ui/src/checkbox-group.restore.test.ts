// The browser restores form state (Back, session restore, autofill): in one piece for
// `<sb-checkbox-group>`, and box by box for the handle `checkboxGroup()` returns. The group has to take
// each restored choice into its item array and summary, or the next toggle reports the old ones. The
// tests call the callback the browser calls; `checkbox-group.restore.browser.test.ts` goes Back.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  checkboxGroup,
  defineCheckboxGroup,
  type CheckboxGroupConfiguration,
  type CheckboxGroupElement,
  type CheckboxGroupItem,
} from './checkbox-group.js';
import type { CheckboxElement } from './checkbox.js';
import { ownState } from './form.test.support.js';

beforeAll(() => defineCheckboxGroup());
afterEach(() => document.body.replaceChildren());

const A: CheckboxGroupItem = { checked: false, label: 'A', value: 'a' };
const B: CheckboxGroupItem = { checked: false, label: 'B', value: 'b' };
const C: CheckboxGroupItem = { checked: true, label: 'C', value: 'c' };
const on = (item: CheckboxGroupItem): CheckboxGroupItem => ({ ...item, checked: true });
const off = (item: CheckboxGroupItem): CheckboxGroupItem => ({ ...item, checked: false });

/** The summary's host, then each item's. */
const hosts = (element: Element): CheckboxElement[] => [
  ...element.querySelectorAll<CheckboxElement>('sb-checkbox'),
];
const boxes = (element: Element): HTMLButtonElement[] => [
  ...element.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'),
];
/** `aria-checked` of the summary, then of each item. */
const states = (element: Element): Array<string | null> =>
  boxes(element).map((box) => box.getAttribute('aria-checked'));
const entries = (form: HTMLFormElement): FormDataEntryValue[] => new FormData(form).getAll('g');

const restore = (element: CheckboxGroupElement, values: readonly string[]): void =>
  element.formStateRestoreCallback(JSON.stringify(values), 'restore');

function mount(
  items: readonly CheckboxGroupItem[],
  more: Partial<CheckboxGroupConfiguration> = {}
) {
  const onChange = vi.fn<(items: readonly CheckboxGroupItem[]) => void>();
  const onEvent = vi.fn();
  const element = document.createElement('sb-checkbox-group') as CheckboxGroupElement;
  const configure = (next: readonly CheckboxGroupItem[]): void => {
    element.configuration = { items: next, label: 'Group', name: 'g', onChange, ...more };
  };
  configure(items);
  element.addEventListener('items-change', onEvent);
  const form = document.createElement('form');
  form.append(element);
  document.body.append(form);
  return { configure, element, form, onChange, onEvent };
}

describe('restored form state in <sb-checkbox-group>', () => {
  it('reaches the summary at once and the item array of the next toggle', async () => {
    const { element, form, onChange, onEvent } = mount([A, B]);
    const nodes = boxes(element);

    restore(element, ['a']);

    expect(states(element)).toEqual(['mixed', 'true', 'false']);
    expect(entries(form)).toEqual(['a']);
    expect(boxes(element)).toEqual(nodes);
    expect(onChange).not.toHaveBeenCalled();
    expect(onEvent).not.toHaveBeenCalled();

    await userEvent.click(nodes[2]!);
    expect(onChange.mock.calls).toEqual([[[on(A), on(B)]]]);
    expect(states(element)).toEqual(['true', 'true', 'true']);
    expect(entries(form)).toEqual(['a', 'b']);
  });

  it('takes every item, checked or not', async () => {
    const { element, form, onChange } = mount([A, B, C]);
    restore(element, ['b', 'a']);
    expect(states(element)).toEqual(['mixed', 'true', 'true', 'false']);
    expect(element.value).toEqual(['a', 'b']);
    expect(entries(form)).toEqual(['a', 'b']);
    await userEvent.click(boxes(element)[1]!);
    expect(onChange.mock.calls).toEqual([[[A, on(B), off(C)]]]);
  });

  it('does not make a restored choice the default of a reset', async () => {
    const { element, form } = mount([A, C]);
    restore(element, ['a']);
    expect(entries(form)).toEqual(['a']);
    form.reset();
    expect(entries(form)).toEqual(['c']);
    expect(states(element)).toEqual(['mixed', 'false', 'true']);
  });

  it('keeps a restored choice when the host repeats its configuration', () => {
    const { configure, element, form } = mount([A, B]);
    restore(element, ['a']);
    configure([{ ...A }, { ...B }]);
    expect(entries(form)).toEqual(['a']);
    configure([on(A), on(B)]);
    configure([A, B]); // the host's own change wins
    expect(entries(form)).toEqual([]);
  });

  it('ignores a state for one of its boxes, which only show what the items are', async () => {
    const { element, form, onChange } = mount([A, C]);
    for (const state of ['on', null]) {
      for (const host of hosts(element)) host.formStateRestoreCallback(state, 'restore');
      expect(states(element)).toEqual(['mixed', 'false', 'true']);
    }
    expect(entries(form)).toEqual(['c']);
    await userEvent.click(boxes(element)[0]!);
    expect(onChange.mock.calls).toEqual([[[on(A), C]]]);
  });

  it('gives the browser the choice of a disabled item, and takes it back', async () => {
    const setFormValue = vi.spyOn(ElementInternals.prototype, 'setFormValue');
    const locked: CheckboxGroupItem = { ...C, disabled: true };
    const { element, form, onChange } = mount([A, locked]);
    // It submits nothing, but its choice is stored like any other.
    expect(setFormValue.mock.calls.at(-1)?.map(ownState)).toEqual([null, '["c"]']);
    setFormValue.mockRestore();

    restore(element, ['c']);
    expect(states(element)).toEqual(['false', 'false', 'true']);
    expect(entries(form)).toEqual([]);
    await userEvent.click(boxes(element)[1]!);
    expect(onChange.mock.calls).toEqual([[[on(A), locked]]]);
  });

  it('restores an item added after the group was first configured', async () => {
    const { configure, element, onChange } = mount([A]);
    configure([A, B]);
    restore(element, ['b']);
    expect(states(element)).toEqual(['mixed', 'false', 'true']);
    await userEvent.click(boxes(element)[1]!);
    expect(onChange.mock.calls).toEqual([[[on(A), on(B)]]]);
  });
});

it('a checkboxGroup() handle takes a restored choice, and update() replaces it', async () => {
  const onChange = vi.fn();
  const group = checkboxGroup({ items: [A, B], label: 'Group', name: 'g', onChange });
  const form = document.createElement('form');
  form.append(group.element);
  document.body.append(form);
  hosts(form)[1]!.formStateRestoreCallback('a', 'restore');
  expect(onChange).not.toHaveBeenCalled();
  await userEvent.click(boxes(form)[2]!);
  expect(onChange.mock.calls).toEqual([[[on(A), on(B)]]]);
  group.update([A]);
  expect(entries(form)).toEqual(['b']);
  expect(states(form)).toEqual(['mixed', 'false', 'true']);
});
