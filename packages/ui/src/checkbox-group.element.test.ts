// `<sb-checkbox-group>` in a host that owns the items and changes them, and its value in a form.
import './test-setup.js';
import { render } from '@statebloom/view';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  checkboxGroup,
  type CheckboxGroupElement,
  type CheckboxGroupItem,
  defineCheckboxGroup,
} from './checkbox-group.js';
import { renderInto } from './declared.test.support.js';

beforeAll(() => defineCheckboxGroup());
afterEach(() => document.body.replaceChildren());

const EMAIL: CheckboxGroupItem = { checked: true, label: 'Email', value: 'email' };
const TEXT: CheckboxGroupItem = { label: 'Text', value: 'sms' };
const PUSH: CheckboxGroupItem = { label: 'Push', value: 'push' };

const boxes = (element: Element): HTMLButtonElement[] => [
  ...element.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'),
];
/** `aria-checked` of "select all", then of each item. */
const states = (element: Element): Array<string | null> =>
  boxes(element).map((box) => box.getAttribute('aria-checked'));
const names = (element: Element): string[] =>
  [...element.querySelectorAll('label')].map((label) => label.textContent.trim());

function mount(options: Partial<CheckboxGroupElement>): CheckboxGroupElement {
  const el = Object.assign(document.createElement('sb-checkbox-group'), {
    label: 'Channels',
    ...options,
  });
  document.body.append(el);
  return el;
}
async function setItems(el: CheckboxGroupElement, items: readonly CheckboxGroupItem[]) {
  el.items = items;
  await el.updateComplete;
}

describe('<sb-checkbox-group> items', () => {
  it('keeps the focused box over added, removed and reordered items', async () => {
    const el = mount({ items: [EMAIL, TEXT, PUSH] });
    const [, email, text] = boxes(el);
    text!.focus();
    await setItems(el, [PUSH, TEXT, EMAIL]);
    expect(names(el)).toEqual(['Select all', 'Push', 'Text', 'Email']);
    expect(document.activeElement).toBe(text);
    email!.focus();
    await setItems(el, [EMAIL, PUSH, TEXT]);
    expect(boxes(el).slice(1, 4)).toEqual([email, expect.anything(), text]);
    expect(document.activeElement).toBe(email);
    await setItems(el, [EMAIL]);
    expect(document.activeElement).toBe(email);
  });

  it('hands focus on when the focused item is removed', async () => {
    const el = mount({ items: [EMAIL, TEXT, PUSH] });
    const [all, email, text, push] = boxes(el);
    text!.focus();
    await setItems(el, [EMAIL, PUSH]);
    expect(document.activeElement).toBe(push);
    // The one before it, when nothing follows; "select all", when no box left can take focus.
    await setItems(el, [EMAIL]);
    expect(document.activeElement).toBe(email);
    await setItems(el, [{ ...TEXT, disabled: true }]);
    expect(names(el)).toEqual(['Select all', 'Text']);
    expect(document.activeElement).toBe(all);
  });

  it('leaves focus outside the group alone when an item is removed', async () => {
    const el = mount({ items: [EMAIL, TEXT] });
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    await setItems(el, [TEXT]);
    expect(document.activeElement).toBe(other);
  });

  it('keeps the user’s choice when the items come again, and shows the default of a new one', async () => {
    const el = mount({ items: [EMAIL, TEXT] });
    await userEvent.click(boxes(el)[2]!);
    await setItems(el, [{ ...EMAIL, checked: false }, { ...TEXT }, { ...PUSH, checked: true }]);
    expect(el.value).toEqual(['email', 'sms', 'push']);
    expect(states(el)).toEqual(['true', 'true', 'true', 'true']);
  });
});

describe('checkboxGroup()', () => {
  it('reports the checked values, with the element already up to date', async () => {
    const onChange = vi.fn();
    const heard: unknown[] = [];
    const host = renderInto(checkboxGroup({ items: [EMAIL, TEXT], label: 'By', onChange }));
    const el = host.querySelector('sb-checkbox-group')!;
    for (const type of ['input', 'change']) {
      host.addEventListener(type, (event) => {
        heard.push([type, event.target === el, el.value]);
      });
    }
    await userEvent.click(boxes(el)[2]!);
    const value = ['email', 'sms'];
    expect(onChange.mock.calls).toEqual([[value, expect.any(Event)]]);
    expect(heard).toEqual([
      ['input', true, value],
      ['change', true, value],
    ]);
  });

  it('writes `value` on every render, which undoes a choice the host refused', async () => {
    const template = () => checkboxGroup({ items: [EMAIL, TEXT], label: 'By', value: ['sms'] });
    const host = renderInto(template());
    const el = host.querySelector('sb-checkbox-group')!;
    expect(states(el)).toEqual(['mixed', 'false', 'true']);
    await userEvent.click(boxes(el)[1]!);
    expect(el.value).toEqual(['email', 'sms']);
    render(template(), host);
    expect(el.value).toEqual(['sms']);
    await el.updateComplete;
    expect(states(el)).toEqual(['mixed', 'false', 'true']);
  });
});

it('submits each checked, enabled item under the name of the element', () => {
  const el = mount({
    items: [EMAIL, TEXT, { ...PUSH, checked: true }, { ...PUSH, disabled: true, value: 'fax' }],
    name: 'channel',
  });
  const form = document.createElement('form');
  document.body.append(form);
  form.append(el);
  const entries = () => new FormData(form).getAll('channel');
  expect(entries()).toEqual(['email', 'push']);
  el.value = ['fax', 'sms'];
  expect(el.value).toEqual(['sms', 'fax']);
  expect(entries()).toEqual(['sms']);
});
