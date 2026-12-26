// A native `form.reset()` puts a checkbox group back to the choices its host configured: in the item
// boxes, the summary, the submitted entries and what the next toggle reports.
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

beforeAll(() => defineCheckboxGroup());
afterEach(() => document.body.replaceChildren());

const EMAIL: CheckboxGroupItem = { checked: true, label: 'Email', value: 'email' };
const TEXT: CheckboxGroupItem = { checked: false, label: 'Text', value: 'sms' };
const PUSH: CheckboxGroupItem = { checked: false, label: 'Push', value: 'push' };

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

function mount(
  items: readonly CheckboxGroupItem[],
  more: Partial<CheckboxGroupConfiguration> = {}
) {
  const onChange = vi.fn<(items: readonly CheckboxGroupItem[]) => void>();
  const onEvent = vi.fn();
  const element = document.createElement('sb-checkbox-group') as CheckboxGroupElement;
  const configure = (next: readonly CheckboxGroupItem[]): void => {
    element.configuration = { items: next, label: 'Channels', name: 'channel', onChange, ...more };
  };
  configure(items);
  element.addEventListener('items-change', onEvent);
  const form = newForm();
  form.append(element);
  return { configure, element, form, onChange, onEvent };
}

describe('form.reset() on <sb-checkbox-group>', () => {
  it('restores the configured choices, without a change callback or event', async () => {
    const { element, form, onChange, onEvent } = mount([EMAIL, TEXT, PUSH]);
    const nodes = boxes(element);
    await userEvent.click(nodes[2]!);
    expect(entries(form)).toEqual(['email', 'sms']);
    onChange.mockClear();
    onEvent.mockClear();
    nodes[2]!.focus(); // WebKit does not focus a button on click

    form.reset();

    expect(entries(form)).toEqual(['email']);
    expect(states(element)).toEqual(['mixed', 'true', 'false', 'false']);
    expect(boxes(element)).toEqual(nodes);
    expect(document.activeElement).toBe(nodes[2]);
    expect(onChange).not.toHaveBeenCalled();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('undoes a toggle of the summary, and again after the next edit', async () => {
    const { element, form } = mount([{ ...EMAIL, checked: false }, TEXT]);
    for (let round = 0; round < 2; round += 1) {
      await userEvent.click(boxes(element)[0]!);
      expect(entries(form)).toEqual(['email', 'sms']);
      form.reset();
      expect(entries(form)).toEqual([]);
      expect(states(element)).toEqual(['false', 'false', 'false']);
    }
  });

  it('starts the next toggle from the reset choices', async () => {
    const { element, form, onChange } = mount([EMAIL, TEXT, PUSH]);
    await userEvent.click(boxes(element)[2]!);
    form.reset();
    onChange.mockClear();
    await userEvent.click(boxes(element)[3]!);
    expect(onChange.mock.calls).toEqual([[[EMAIL, TEXT, { ...PUSH, checked: true }]]]);
    expect(entries(form)).toEqual(['email', 'push']);
  });

  it('does nothing when the reset is cancelled', async () => {
    const { element, form } = mount([EMAIL, TEXT]);
    await userEvent.click(boxes(element)[2]!);
    form.addEventListener('reset', (event) => event.preventDefault(), { once: true });
    form.reset();
    expect(entries(form)).toEqual(['email', 'sms']);
    expect(states(element)).toEqual(['true', 'true', 'true']);
  });

  it('leaves a disabled item as configured', async () => {
    const locked = { ...PUSH, checked: true, disabled: true };
    const { element, form } = mount([EMAIL, TEXT, locked]);
    await userEvent.click(boxes(element)[2]!);
    form.reset();
    expect(states(element)).toEqual(['mixed', 'true', 'false', 'true']);
    expect(entries(form)).toEqual(['email']);
  });

  it('follows a host change of the choices, and not a repeated configuration', async () => {
    const { configure, element, form } = mount([EMAIL, TEXT]);
    await userEvent.click(boxes(element)[2]!);
    configure([{ ...EMAIL }, { ...TEXT }]);
    expect(entries(form)).toEqual(['email', 'sms']); // the user's choice stays
    form.reset();
    expect(entries(form)).toEqual(['email']);

    configure([
      { ...EMAIL, checked: false },
      { ...TEXT, checked: true },
    ]);
    await userEvent.click(boxes(element)[1]!);
    expect(entries(form)).toEqual(['email', 'sms']);
    form.reset();
    expect(entries(form)).toEqual(['sms']);
  });

  it('keeps each item’s own default when the items are reordered, added and removed', async () => {
    const { configure, element, form } = mount([EMAIL, TEXT]);
    await userEvent.click(boxes(element)[2]!);
    configure([{ ...PUSH, checked: true }, TEXT, EMAIL]);
    expect(entries(form)).toEqual(['push', 'sms', 'email']);
    form.reset();
    expect(entries(form)).toEqual(['push', 'email']);
    configure([TEXT]);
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
    expect(entries(other)).toEqual(['email']);
  });
});

describe('form.reset() on a checkboxGroup() handle', () => {
  function mountHandle() {
    const onChange = vi.fn();
    const group = checkboxGroup({
      items: [EMAIL, TEXT],
      label: 'Channels',
      name: 'channel',
      onChange,
    });
    const form = newForm();
    form.append(group.element);
    return { form, group, onChange };
  }

  it('restores the choices it was built with, and those update() names', async () => {
    const { form, group, onChange } = mountHandle();
    await userEvent.click(boxes(group.element)[2]!);
    form.reset();
    expect(entries(form)).toEqual(['email']);
    expect(states(group.element)).toEqual(['mixed', 'true', 'false']);
    expect(onChange).toHaveBeenCalledTimes(1);

    group.update([{ ...TEXT, checked: true }]);
    await userEvent.click(boxes(group.element)[0]!); // clears both
    expect(entries(form)).toEqual([]);
    form.reset();
    expect(entries(form)).toEqual(['email', 'sms']);
  });

  it('is left alone once destroyed', async () => {
    const { form, group } = mountHandle();
    await userEvent.click(boxes(group.element)[2]!);
    group.destroy();
    form.reset();
    expect(states(group.element)).toEqual(['true', 'true', 'true']);
  });
});
