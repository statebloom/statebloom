// `<sb-number-input>` in each engine: typing, stepping, what assistive technology is told, the messages,
// and that nothing moves under a press. Its form members are in `form-control.conformance.test.ts`, the
// reading of text in `number-text.test.ts`, and a page with a wheel, Back and other sizes in
// `number-input.browser.test.ts`.
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { signal } from '@statebloom/view';
import { messageLocale, provideMessages } from '@statebloom/view/messages';
import { renderInto, taskEnd } from './declared.test.support.js';
import { de } from './messages.de.test.support.js';
import { defineNumberInput, numberInput, type NumberInputElement } from './number-input.js';
import { pressKeys, tabFrom } from './user-input.test.support.js';

beforeAll(() => defineNumberInput());
beforeEach(() => messageLocale.set('en'));
afterEach(() => {
  document.body.replaceChildren();
  provideMessages(undefined);
  messageLocale.set(undefined);
});

type Options = Partial<Omit<NumberInputElement, keyof HTMLElement>>;

function mount(options: Options = {}) {
  const form = document.createElement('form');
  form.addEventListener('submit', (event) => event.preventDefault());
  const el = document.createElement('sb-number-input');
  Object.assign(el, { label: 'Seats', name: 'seats', ...options });
  // Tab goes here, and not around the page back into the field.
  const after = document.createElement('input');
  form.append(el, after);
  document.body.append(form);
  const heard: string[] = [];
  for (const type of ['input', 'change']) {
    form.addEventListener(type, () => heard.push(`${type} ${String(el.value)}`));
  }
  const button = (direction: -1 | 1) =>
    el.querySelector<HTMLButtonElement>(`[data-number-step="${direction}"]`)!;
  return {
    down: button(-1),
    el,
    form,
    heard,
    input: el.querySelector('input')!,
    submitted: () => new FormData(form).get('seats'),
    up: button(1),
  };
}

const type = async (input: HTMLInputElement, keys: string): Promise<void> => {
  input.focus();
  await pressKeys(keys);
};
const alertOf = (el: Element) => el.querySelector('[role="alert"]')?.textContent.trim();

describe('typing', () => {
  it('follows the text with the number, and writes the format only when it is committed', async () => {
    const { el, heard, input, submitted } = mount();
    await type(input, '1234.50');
    expect([input.value, el.value, submitted()]).toEqual(['1234.50', 1234.5, '1234.5']);
    await tabFrom(input);
    expect([input.value, el.value, submitted()]).toEqual(['1,234.5', 1234.5, '1234.5']);
    expect(heard.at(-1)).toBe('change 1234.5');
    expect(heard.filter((entry) => entry.startsWith('change'))).toHaveLength(1);
  });

  it.each([
    ['en', '1,5', 'Enter a number, such as 1,234.5.'],
    ['de', '1.5', 'Enter a number, such as 1.234,5.'],
  ])('keeps a text it cannot read in %s and says so', async (locale, text, message) => {
    const { el, form, heard, input, submitted } = mount({ defaultValue: 5, locale });
    input.select();
    await type(input, text);
    expect(el.validity.badInput).toBe(true);
    expect(alertOf(el), 'while typing').toBeUndefined();
    await tabFrom(input);
    await taskEnd();
    expect(input.value).toBe(text);
    expect([el.value, submitted()]).toEqual([null, '']);
    expect(el.validationMessage).toBe(message);
    expect(alertOf(el)).toBe(message);
    await expect.element(page.elementLocator(input)).toHaveAccessibleDescription(message);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(el.hasAttribute('data-invalid')).toBe(true);
    expect(form.checkValidity()).toBe(false);
    expect(heard.at(-1)).toBe('change null');

    await userEvent.fill(input, '1');
    await taskEnd();
    expect([el.validity.valid, el.value, alertOf(el)]).toEqual([true, 1, undefined]);
  });

  it('writes no separators while the user is in the field, and takes those that are pasted', async () => {
    const { el, heard, input } = mount({ step: 1, value: 1234 });
    expect(input.value).toBe('1,234');
    input.focus();
    expect(input.value).toBe('1234');
    el.value = 5678;
    expect(input.value).toBe('5678');
    expect(heard).toEqual([]);
    await pressKeys('{ArrowUp}');
    await el.updateComplete;
    expect([input.value, input.getAttribute('aria-valuetext')]).toEqual(['5679', '5,679']);
    await userEvent.fill(input, '9,876');
    expect([input.value, el.value]).toEqual(['9,876', 9876]);
    await tabFrom(input);
    expect(input.value).toBe('9,876');
  });

  it('puts the caret back when the user comes back from another window', () => {
    const { input } = mount({ value: 1234 });
    input.focus();
    input.setSelectionRange(3, 3);
    // The field keeps the focus of its page meanwhile.
    input.dispatchEvent(new FocusEvent('blur'));
    expect(input.value).toBe('1,234');
    input.dispatchEvent(new FocusEvent('focus'));
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['1234', 3, 3]);
  });

  it('is formatted again when it was removed with the focus', async () => {
    const { el, form, input } = mount({ value: 1234 });
    input.focus();
    el.remove();
    form.append(el);
    await el.updateComplete;
    expect(input.value).toBe('1,234');
  });

  it('leaves the text of a readonly field as it is', () => {
    const { input } = mount({ value: 1234 });
    input.readOnly = true;
    input.focus();
    expect(input.value).toBe('1,234');
  });

  it('keeps the text while the host writes the same value, and drops it for another', async () => {
    const value = signal<number | null>(null);
    const host = renderInto(numberInput({ label: 'Seats', value: value() }));
    const el = host.querySelector('sb-number-input')!;
    const input = el.querySelector('input')!;
    await type(input, '1,');
    el.value = null;
    await el.updateComplete;
    expect(input.value).toBe('1,');
    el.value = 7;
    expect(input.value).toBe('7');
    expect(el.validity.valid).toBe(true);
  });

  it('drops a text that is no number on a reset', async () => {
    const { el, form, input } = mount({ defaultValue: 5 });
    await type(input, 'abc');
    await tabFrom(input);
    form.reset();
    await el.updateComplete;
    expect([input.value, el.value, el.validity.valid]).toEqual(['5', 5, true]);
    expect(alertOf(el)).toBeUndefined();
  });

  it('can be emptied over a default', async () => {
    const { el, input, submitted } = mount({ defaultValue: 5 });
    await type(input, '{Backspace}');
    await tabFrom(input);
    await el.updateComplete;
    expect([input.value, el.value, submitted()]).toEqual(['', null, '']);
  });

  it('leaves the message to the page once the page has one', async () => {
    const { el, input } = mount();
    await type(input, 'abc');
    await tabFrom(input);
    await taskEnd();
    expect(alertOf(el)).toBeDefined();
    el.setCustomValidity('Not today.');
    await el.updateComplete;
    expect(alertOf(el)).toBeUndefined();
    expect(el.validationMessage).toBe('Not today.');
    expect(el.validity.badInput).toBe(true);
  });

  it('shows the message only when the press that took the focus has ended', async () => {
    const { el, form, input } = mount();
    const send = document.createElement('button');
    form.append(send);
    await type(input, 'abc');
    send.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    send.focus();
    await taskEnd();
    expect(alertOf(el)).toBeUndefined();
    send.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await expect.poll(() => alertOf(el)).toBeDefined();
  });

  it('follows the language of the page', async () => {
    const { el, input } = mount({ value: 1234.5 });
    expect(input.value).toBe('1,234.5');
    messageLocale.set('de');
    await el.updateComplete;
    expect(input.value).toBe('1.234,5');
    el.locale = 'fr';
    expect(input.value.replaceAll(/\s/g, ' ')).toBe('1 234,5');
  });
});

describe('stepping', () => {
  it('changes by the step and the large step, and reports both events each time', async () => {
    const { el, heard, input } = mount({ step: 0.1 });
    await type(input, '{ArrowUp}{ArrowUp}{ArrowUp}{PageUp}{ArrowDown}{PageDown}');
    expect(heard).toEqual(
      [0.1, 0.2, 0.3, 1.3, 1.2, 0.2].flatMap((value) => [`input ${value}`, `change ${value}`])
    );
    expect(el.value).toBe(0.2);
    el.largeStep = 5;
    await pressKeys('{PageUp}');
    expect(el.value).toBe(5.2);
  });

  it.each([
    ['{ArrowUp}', 1],
    ['{ArrowDown}', -1],
    ['{PageUp}', 10],
    ['{PageDown}', -10],
  ])('starts from an empty field with %s', async (key, value) => {
    const { el, input } = mount();
    await type(input, key);
    expect(el.value).toBe(value);
  });

  it('leaves the keys that edit the text to the browser', async () => {
    const { el, input } = mount({ value: 1234 });
    const prevented: string[] = [];
    el.addEventListener('keydown', (event) => {
      if (event.defaultPrevented) prevented.push(event.key);
    });
    await type(
      input,
      '{Home}{End}{ArrowLeft}{ArrowRight}{Shift>}{ArrowUp}{ArrowDown}{Home}{End}{/Shift}'
    );
    expect(prevented).toEqual([]);
    expect(el.value).toBe(1234);
  });

  it('includes the number being typed, and reports one change for both', async () => {
    const { heard, input, up } = mount();
    await type(input, '5');
    up.click();
    expect(input.value).toBe('6');
    await tabFrom(input);
    expect(heard).toEqual(['input 5', 'input 6', 'change 6']);
  });

  it('does not replace a text that is no number', async () => {
    const { el, input } = mount();
    await type(input, '1,5{ArrowUp}');
    await taskEnd();
    expect(input.value).toBe('1,5');
    expect(alertOf(el)).toBeDefined();
  });

  it('has buttons that stop at the limits without losing the focus', async () => {
    const { down, el, heard, up } = mount({ max: 2, min: 0, value: 1 });
    // As a screen reader does, which can put the focus on a button outside of the Tab order.
    up.focus();
    up.click();
    await el.updateComplete;
    expect(document.activeElement).toBe(up);
    expect(up.getAttribute('aria-disabled')).toBe('true');
    expect(up.disabled).toBe(false);
    up.click();
    expect(heard).toEqual(['input 2', 'change 2']);
    down.click();
    down.click();
    await el.updateComplete;
    expect([up, down].map((button) => button.getAttribute('aria-disabled'))).toEqual([
      null,
      'true',
    ]);
    expect([up.tabIndex, down.tabIndex]).toEqual([-1, -1]);
  });

  it('names the buttons after the field, in the language of the page', async () => {
    const { down, el, up } = mount();
    const names = () => [down, up].map((button) => button.getAttribute('aria-label'));
    expect(names()).toEqual(['Decrease Seats', 'Increase Seats']);
    provideMessages((locale) => (locale === 'de' ? de : undefined));
    messageLocale.set('de');
    await el.updateComplete;
    expect(names()).toEqual(['Seats verringern', 'Seats erhöhen']);
    el.disabled = true;
    await el.updateComplete;
    expect([up.disabled, down.disabled]).toEqual([true, true]);
  });
});

describe('what assistive technology is told', () => {
  const values = (input: HTMLInputElement) =>
    ['now', 'min', 'max', 'text'].map((name) => input.getAttribute(`aria-value${name}`));

  it('has the number, its limits, and always a text, so no percentage is made up', async () => {
    const { el, input } = mount({ max: 5000, min: 0, value: 999 });
    expect(input.getAttribute('role')).toBe('spinbutton');
    expect(values(input)).toEqual(['999', '0', '5000', '999']);
    await type(input, '{ArrowUp}');
    await el.updateComplete;
    expect(values(input)).toEqual(['1000', '0', '5000', '1,000']);
    input.select();
    await pressKeys('1,5');
    await el.updateComplete;
    expect(values(input)).toEqual([null, '0', '5000', '1,5']);
    el.value = null;
    el.min = undefined;
    el.max = undefined;
    await el.updateComplete;
    // The field still shows that text.
    expect(values(input)).toEqual([null, null, null, '1,5']);
    await userEvent.clear(input);
    await el.updateComplete;
    expect(values(input)).toEqual([null, null, null, '\u00a0']);
    el.formatOptions = { currency: 'USD', style: 'currency' };
    el.value = 5;
    await el.updateComplete;
    expect(values(input)).toEqual(['5', null, null, '$5.00']);
  });

  it('asks for a keyboard with digits alone only when no minus sign is needed', async () => {
    const { el, input } = mount({ min: 0 });
    expect(input.inputMode).toBe('decimal');
    el.min = -5;
    await el.updateComplete;
    expect(input.inputMode).toBe('');
  });
});

describe('the limits', () => {
  it.each<[string, Options, keyof ValidityState, string]>([
    ['under both', { max: 10, min: 1, value: 0 }, 'rangeUnderflow', 'Enter a number from 1 to 10.'],
    ['under the minimum', { min: 1000, value: 0 }, 'rangeUnderflow', 'Enter 1,000 or more.'],
    ['over the maximum', { max: 10, value: 11 }, 'rangeOverflow', 'Enter 10 or less.'],
    ['between two steps', { step: 5, value: 7 }, 'stepMismatch', 'Enter 5 or 10.'],
    ['after the last step', { max: 10, min: 0, step: 3, value: 10 }, 'stepMismatch', 'Enter 9.'],
  ])('keeps a number %s and reports it', (_name, options, flag, message) => {
    const { el, submitted } = mount(options);
    expect(el.validity[flag]).toBe(true);
    expect(el.validationMessage).toBe(message);
    expect([el.value, submitted()]).toEqual([options.value, String(options.value)]);
  });

  it('takes any number without a step', () => {
    expect(mount({ value: 1.234 }).el.validity.valid).toBe(true);
  });
});

it('reads its attributes as plain numbers and a wrong one as its default', () => {
  const host = document.createElement('div');
  host.innerHTML = `<sb-number-input label="A" value="1234.5" min="0" locale="de"></sb-number-input>
    <sb-number-input label="B" value="" min="" max=" " step=""></sb-number-input>`;
  document.body.append(host);
  const [first, second] = host.querySelectorAll('sb-number-input');
  expect([first!.value, first!.querySelector('input')!.value]).toEqual([1234.5, '1.234,5']);
  expect(second!.value).toBeNull();
  second!.value = 1.5; // empty limits are none
  expect(second!.validity.valid).toBe(true);
});
