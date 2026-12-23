// `<sb-checkbox-group>` with real input, in a host that owns the items and re-renders with new ones.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineCheckboxGroup, type CheckboxGroupItem } from './checkbox-group.js';
import { mountElement } from './elements.test.support.js';

beforeAll(() => defineCheckboxGroup());
afterEach(() => document.body.replaceChildren());

const EMAIL: CheckboxGroupItem = { checked: true, label: 'Email', value: 'email' };
const TEXT: CheckboxGroupItem = { checked: false, label: 'Text', value: 'sms' };
const PUSH: CheckboxGroupItem = { checked: false, label: 'Push', value: 'push' };

const boxes = (element: Element): HTMLButtonElement[] => [
  ...element.querySelectorAll<HTMLButtonElement>('[role="checkbox"]'),
];
const states = (element: Element): Array<string | null> =>
  boxes(element).map((box) => box.getAttribute('aria-checked'));
const names = (element: Element): string[] =>
  [...element.querySelectorAll('label')].map((label) => label.textContent.trim());

describe('<sb-checkbox-group>', () => {
  it('reports a toggle through the callback and the event, with every item', async () => {
    const onChange = vi.fn();
    const heard: unknown[] = [];
    const element = mountElement('sb-checkbox-group', {
      items: [EMAIL, TEXT],
      label: 'Notify me by',
      onChange,
    });
    element.addEventListener('items-change', (event) => heard.push(event.detail.items));
    await userEvent.click(boxes(element)[2]!);
    const next = [EMAIL, { ...TEXT, checked: true }];
    expect(onChange.mock.calls).toEqual([[next]]);
    expect(heard).toEqual([next]);
    expect(states(element)).toEqual(['true', 'true', 'true']);
  });

  it('adds, removes and reorders items around a focused box', () => {
    const element = mountElement('sb-checkbox-group', { items: [EMAIL, TEXT], label: 'Channels' });
    const text = boxes(element)[2]!;
    text.focus();
    element.configuration = { items: [PUSH, TEXT, EMAIL], label: 'Channels' };
    expect(names(element)).toEqual(['Select all', 'Push', 'Text', 'Email']);
    expect(document.activeElement).toBe(text);
    element.configuration = { items: [TEXT], label: 'Channels' };
    expect(names(element)).toEqual(['Select all', 'Text']);
    expect(document.activeElement).toBe(text);
  });

  it('follows a change of the group-wide options', () => {
    const element = mountElement('sb-checkbox-group', { items: [EMAIL], label: 'Channels' });
    element.configuration = {
      disabled: true,
      items: [EMAIL],
      label: 'Locked',
      selectAllLabel: 'Everything',
    };
    expect(element.querySelector('legend')!.textContent).toBe('Locked');
    expect(names(element)).toEqual(['Everything', 'Email']);
    expect(boxes(element).every((box) => box.disabled)).toBe(true);
  });

  it('keeps the user’s choice when the host re-renders with the items it started with', async () => {
    const element = mountElement('sb-checkbox-group', { items: [EMAIL, TEXT], label: 'Channels' });
    await userEvent.click(boxes(element)[2]!);
    element.configuration = { items: [{ ...EMAIL }, { ...TEXT }], label: 'Channels' };
    expect(states(element)).toEqual(['true', 'true', 'true']);
    element.configuration = { items: [{ ...EMAIL, checked: false }, TEXT], label: 'Channels' };
    expect(states(element)).toEqual(['mixed', 'false', 'true']);
  });

  it('submits the checked items with the enclosing form', () => {
    const element = mountElement('sb-checkbox-group', {
      items: [EMAIL, TEXT, { ...PUSH, checked: true }],
      label: 'Channels',
      name: 'channel',
    });
    const form = document.createElement('form');
    document.body.append(form);
    form.append(element);
    expect(new FormData(form).getAll('channel')).toEqual(['email', 'push']);
  });
});
