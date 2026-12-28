// `kind: 'number'` typed with real input in each engine. The field is an `<sb-number-input>`, whose value is
// `null` for text that is not a number yet (`1e`, `-`), so the draft and the visible text disagree while
// typing.
import '../test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { html } from '@statebloom/view';
import { messageLocale } from '@statebloom/view/messages';
import { userEvent } from 'vitest/browser';
import { defineDeclarativeForm, type DeclarativeFormElement } from './declarative-form-element.js';
import { taskEnd } from '../declared.test.support.js';
import { pressKeys, tabFrom } from '../user-input.test.support.js';
import { configure, type FormTestOptions } from './declarative-form.test.support.js';

beforeAll(() => defineDeclarativeForm());
afterEach(() => {
  document.body.replaceChildren();
  messageLocale.set(undefined);
});

function mount(count = '') {
  const commit = vi.fn();
  const configuration: FormTestOptions = {
    cancelLabel: 'Cancel',
    fields: [{ kind: 'number', label: 'Count', name: 'count' }],
    initialValues: { count },
    onFormCancel: vi.fn(),
    commit,
    parse: (draft) => ({ data: draft, success: true }),
    submitLabel: 'Save',
  };
  const element = document.createElement('sb-declarative-form') as DeclarativeFormElement;
  configure(element, configuration);
  document.body.append(element);
  const field = element.querySelector('sb-number-input')!;
  return { configuration, element, field, input: field.querySelector('input')!, commit };
}

/** Leaves partial text in the field: the draft holds `''` while the input still shows `1e`. */
async function typePartial(input: HTMLInputElement): Promise<void> {
  await userEvent.click(input);
  await pressKeys('1e');
  expect((input.closest('sb-number-input') ?? input).validity.badInput).toBe(true);
}

describe('DeclarativeFormElement number field', () => {
  // A native number input drops the comma in Chromium and WebKit, and `1,5` is 15 without an error.
  it('reads 1,5 as one and a half in German, and refuses it in English', async () => {
    messageLocale.set('de');
    const german = mount();
    await userEvent.click(german.element.querySelector('input')!);
    await pressKeys('1,5{Enter}');
    expect(german.commit.mock.calls).toEqual([[{ count: '1.5' }]]);

    german.element.remove();
    messageLocale.set('en');
    const english = mount();
    await userEvent.click(english.element.querySelector('input')!);
    await pressKeys('1,5{Enter}');
    expect(english.commit).not.toHaveBeenCalled();
  });

  it.each([
    ['-5', '-5'],
    ['.5', '0.5'],
    ['1.50', '1.5'],
    ['1,234.5', '1234.5'],
    ['12345', '12345'],
  ])('typing %s keeps every keystroke and commits %s', async (text, count) => {
    const { input, commit } = mount();
    await userEvent.click(input);
    await pressKeys(text);
    expect(input.value).toBe(text);
    await pressKeys('{Enter}');
    expect(commit).toHaveBeenCalledWith({ count });
  });

  it('writes the draft in the format of the field, and leaves the draft as it is', async () => {
    const { element, field, input, configuration, commit } = mount('1234.50');
    expect(input.value).toBe('1,234.5');
    await configure(element, {
      ...configuration,
      fields: [
        {
          formatOptions: { currency: 'EUR', style: 'currency' },
          kind: 'number',
          label: 'Count',
          name: 'count',
        },
      ],
    });
    await field.updateComplete;
    expect(input.value).toBe('€1,234.50');
    await userEvent.click(input);
    await pressKeys('{Enter}');
    expect(commit).toHaveBeenCalledWith({ count: '1234.50' });
  });

  it.each(['', '7'])('reset replaces partial text with the initial value %j', async (initial) => {
    const { element, field, input } = mount(initial);
    await typePartial(input);
    element.resetDraft();
    expect(field.validity.badInput).toBe(false);
    expect(input.value).toBe(initial);
  });

  it.each(['', '42'])('a restored draft replaces partial text with %j', async (count) => {
    const { element, field, input } = mount();
    await typePartial(input);
    element.formStateRestoreCallback(JSON.stringify({ count }), 'restore');
    expect(field.validity.badInput).toBe(false);
    expect(input.value).toBe(count);
  });

  it('refuses to submit partial text, which the draft can only hold as empty', async () => {
    const { element, input, commit } = mount();
    await typePartial(input);
    await pressKeys('{Enter}');
    expect(commit).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    await taskEnd();
    // The form says it, and the field inside not a second time.
    const alerts = [...element.querySelectorAll('[role="alert"]')];
    expect(alerts.map(({ textContent }) => textContent.trim())).toEqual(['Enter a number.']);

    await pressKeys('{Backspace}3{Enter}');
    expect(commit).toHaveBeenCalledWith({ count: '13' });
  });

  it('takes the error away when the text goes, although the draft stays empty', async () => {
    const { element, input } = mount();
    await typePartial(input);
    await pressKeys('{Enter}');
    await pressKeys('{Backspace}{Backspace}');
    await taskEnd();
    expect(input.value).toBe('');
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(element.querySelector('[role="alert"]')).toBeNull();
  });

  it('says it with the words of the form when the user leaves the field', async () => {
    const { element, input } = mount();
    await typePartial(input);
    await tabFrom(input);
    await taskEnd();
    expect(element.querySelector('[role="alert"]')!.textContent.trim()).toBe('Enter a number.');
  });

  it('the step buttons change nothing while the form is readonly', async () => {
    const { element, field, input } = mount('7');
    const up = field.querySelector<HTMLElement>('[data-number-step="1"]')!;
    element.readOnly = true;
    await element.updateComplete;
    up.click();
    input.focus();
    await pressKeys('{ArrowUp}{PageDown}');
    expect(field.value).toBe(7);
    element.readOnly = false;
    await element.updateComplete;
    up.click();
    expect(field.value).toBe(8);
  });

  it('leaves a number input inside `body` to the consumer', async () => {
    const { configuration, element, commit } = mount('7');
    await configure(element, {
      ...configuration,
      body: html`<input name="extra" type="number" />`,
    });
    const extra = element.querySelector<HTMLInputElement>('[name="extra"]')!;
    await typePartial(extra);
    element.resetDraft();
    expect(extra.validity.badInput).toBe(true);
    await userEvent.click(element.querySelector('button[type="submit"]')!);
    expect(commit).toHaveBeenCalledWith({ count: '7' });
  });

  it('a reset before the first configuration does nothing', () => {
    const element = document.createElement('sb-declarative-form') as DeclarativeFormElement;
    expect(() => element.resetDraft()).not.toThrow();
  });
});
