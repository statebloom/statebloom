// Documented interactions of the checkbox group, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineCheckboxGroup } from './checkbox-group.js';
import { between, tab } from './tab.test.support.js';

beforeAll(() => defineCheckboxGroup());
afterEach(() => document.body.replaceChildren());

function mount() {
  const element = Object.assign(document.createElement('sb-checkbox-group'), {
    items: [
      { checked: true, label: 'Email', value: 'email' },
      { label: 'Text', value: 'sms' },
      { disabled: true, label: 'Post', value: 'post' },
    ],
    label: 'Notify me by',
  });
  const onChange = vi.fn();
  element.addEventListener('change', onChange);
  document.body.append(element);
  const [all, email, sms, post] = element.querySelectorAll('button');
  return { element, all: all!, email: email!, sms: sms!, post: post!, onChange };
}

const checked = (box: HTMLElement): string | null => box.getAttribute('aria-checked');

describe('checkbox group with real input', () => {
  it('a click on a label toggles its box and leaves select-all mixed or checked', async () => {
    const { all, sms, onChange } = mount();
    expect(checked(all)).toBe('mixed');
    await userEvent.click(sms.parentElement!.querySelector('label')!);
    expect(checked(sms)).toBe('true');
    expect(checked(all)).toBe('true');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('Space toggles select-all, which leaves a disabled box alone', async () => {
    const { all, email, sms, post } = mount();
    all.focus();
    await userEvent.keyboard(' ');
    expect([email, sms, post].map(checked)).toEqual(['true', 'true', 'false']);
    await userEvent.keyboard(' ');
    expect([email, sms, post].map(checked)).toEqual(['false', 'false', 'false']);
  });

  it('each enabled box is a tab stop for Tab and Shift+Tab', async () => {
    const { element, all, email, sms } = mount();
    const { after, before } = between(element);
    before.focus();
    for (const stop of [all, email, sms, after]) {
      await tab();
      expect(document.activeElement).toBe(stop);
    }
    await tab({ shift: true });
    expect(document.activeElement).toBe(sms);
  });
});
