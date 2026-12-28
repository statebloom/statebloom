// Documented interactions of the textarea, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineTextarea } from './textarea.js';
import { between, tab } from './tab.test.support.js';

beforeAll(() => defineTextarea());
afterEach(() => document.body.replaceChildren());

describe('textarea with real input', () => {
  it('a label click focuses it, Enter starts a new line and the form gets the text', async () => {
    const onInput = vi.fn();
    const form = document.createElement('form');
    const element = document.createElement('sb-textarea');
    Object.assign(element, { label: 'Notes', name: 'notes' });
    element.addEventListener('input', () => onInput(element.value));
    form.append(element);
    document.body.append(form);
    const control = element.querySelector('textarea')!;
    await userEvent.click(element.querySelector('label')!);
    expect(document.activeElement).toBe(control);
    await userEvent.keyboard('a{Enter}b');
    expect(control.value).toBe('a\nb');
    expect(onInput).toHaveBeenLastCalledWith('a\nb');
    expect(new FormData(form).get('notes')).toBe('a\nb');
  });

  it('Tab and Shift+Tab move to the next and previous field', async () => {
    const element = document.createElement('sb-textarea');
    Object.assign(element, { label: 'Notes', name: 'notes' });
    document.body.append(element);
    const control = element.querySelector('textarea')!;
    const { after, before } = between(element);
    before.focus();
    await tab();
    expect(document.activeElement).toBe(control);
    await tab();
    expect(document.activeElement).toBe(after);
    await tab({ shift: true });
    await tab({ shift: true });
    expect(document.activeElement).toBe(before);
  });
});
