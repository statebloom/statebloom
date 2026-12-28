// A native `form.reset()` puts a checkbox group back to the choices its host configured: in the item
// boxes, the summary, the submitted entries and what the next toggle reports.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineCheckboxGroup, type CheckboxGroupItem } from './checkbox-group.js';

beforeAll(() => defineCheckboxGroup());
afterEach(() => document.body.replaceChildren());

const EMAIL: CheckboxGroupItem = { checked: true, label: 'Email', value: 'email' };
const TEXT: CheckboxGroupItem = { label: 'Text', value: 'sms' };
const PUSH: CheckboxGroupItem = { label: 'Push', value: 'push' };

const boxes = (element: Element): HTMLButtonElement[] => [
  ...element.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'),
];
/** `aria-checked` of the summary, then of each item. */
const states = (element: Element): Array<string | null> =>
  boxes(element).map((box) => box.getAttribute('aria-checked'));
const entries = (form: HTMLFormElement): FormDataEntryValue[] =>
  new FormData(form).getAll('channel');

function newForm(): HTMLFormElement {
  const form = document.createElement('form');
  document.body.append(form);
  return form;
}

function mount(items: readonly CheckboxGroupItem[]) {
  const element = Object.assign(document.createElement('sb-checkbox-group'), {
    items,
    label: 'Channels',
    name: 'channel',
  });
  const onChange = vi.fn();
  for (const type of ['input', 'change']) {
    element.addEventListener(type, () => onChange(type, element.value));
  }
  const form = newForm();
  form.append(element);
  return { element, form, onChange };
}

describe('form.reset() on <sb-checkbox-group>', () => {
  it('restores the configured choices, without an event', async () => {
    const { element, form, onChange } = mount([EMAIL, TEXT, PUSH]);
    const nodes = boxes(element);
    await userEvent.click(nodes[2]!);
    expect(entries(form)).toEqual(['email', 'sms']);
    onChange.mockClear();
    nodes[2]!.focus(); // WebKit does not focus a button on click

    form.reset();
    await element.updateComplete;

    expect(entries(form)).toEqual(['email']);
    expect(states(element)).toEqual(['mixed', 'true', 'false', 'false']);
    expect(boxes(element)).toEqual(nodes);
    expect(document.activeElement).toBe(nodes[2]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('undoes a toggle of the summary, and again after the next edit', async () => {
    const { element, form } = mount([{ ...EMAIL, checked: false }, TEXT]);
    for (let round = 0; round < 2; round += 1) {
      await userEvent.click(boxes(element)[0]!);
      expect(entries(form)).toEqual(['email', 'sms']);
      form.reset();
      await element.updateComplete;
      expect(entries(form)).toEqual([]);
      expect(states(element)).toEqual(['false', 'false', 'false']);
    }
  });

  it('starts the next toggle from the reset choices', async () => {
    const { element, form, onChange } = mount([EMAIL, TEXT, PUSH]);
    await userEvent.click(boxes(element)[2]!);
    form.reset();
    await element.updateComplete;
    onChange.mockClear();
    await userEvent.click(boxes(element)[3]!);
    expect(onChange.mock.lastCall).toEqual(['change', ['email', 'push']]);
    expect(entries(form)).toEqual(['email', 'push']);
  });

  it('does nothing when the reset is cancelled', async () => {
    const { element, form } = mount([EMAIL, TEXT]);
    await userEvent.click(boxes(element)[2]!);
    form.addEventListener('reset', (event) => event.preventDefault(), { once: true });
    form.reset();
    await element.updateComplete;
    expect(entries(form)).toEqual(['email', 'sms']);
    expect(states(element)).toEqual(['true', 'true', 'true']);
  });

  it('leaves a disabled item as configured', async () => {
    const locked = { ...PUSH, checked: true, disabled: true };
    const { element, form } = mount([EMAIL, TEXT, locked]);
    await userEvent.click(boxes(element)[2]!);
    form.reset();
    await element.updateComplete;
    expect(states(element)).toEqual(['mixed', 'true', 'false', 'true']);
    expect(entries(form)).toEqual(['email']);
  });

  it('restores the defaults the host set last, in the items or as `defaultValue`', async () => {
    const { element, form } = mount([EMAIL, TEXT]);
    await userEvent.click(boxes(element)[2]!);
    element.items = [
      { ...EMAIL, checked: false },
      { ...TEXT, checked: true },
    ];
    expect(entries(form)).toEqual(['email', 'sms']); // the user's choice stays
    form.reset();
    expect(entries(form)).toEqual(['sms']);
    element.defaultValue = ['email'];
    expect(entries(form)).toEqual(['email']);
    element.value = [];
    form.reset();
    expect(element.value).toEqual(['email']);
  });

  it('keeps each item’s own default when the items are reordered, added and removed', async () => {
    const { element, form } = mount([EMAIL, TEXT]);
    await userEvent.click(boxes(element)[2]!);
    element.items = [{ ...PUSH, checked: true }, TEXT, EMAIL];
    expect(entries(form)).toEqual(['push', 'sms', 'email']);
    form.reset();
    expect(entries(form)).toEqual(['push', 'email']);
    element.items = [TEXT];
    form.reset();
    expect(entries(form)).toEqual([]);
  });

  it('follows the group to another form', async () => {
    const { element, form } = mount([EMAIL, TEXT]);
    await userEvent.click(boxes(element)[2]!);
    const other = newForm();
    other.append(element);
    form.reset(); // no longer its form
    expect(entries(other)).toEqual(['email', 'sms']);
    other.reset();
    await element.updateComplete;
    expect(entries(other)).toEqual(['email']);
  });
});
