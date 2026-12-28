// Documented interactions of the input OTP, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cdp, server, userEvent } from 'vitest/browser';
import type {} from '@vitest/browser-playwright';
import { taskEnd } from './declared.test.support.js';
import { defineInputOtp, type InputOtpElement } from './input-otp.js';
import { between, tab } from './tab.test.support.js';

beforeAll(() => defineInputOtp());
afterEach(() => document.body.replaceChildren());

function mount() {
  const onInput = vi.fn();
  const element = Object.assign(document.createElement('sb-input-otp'), {
    label: 'Code',
    length: 4,
  });
  element.addEventListener('input', () => onInput(element.value));
  document.body.append(element);
  return { input: element.querySelector('input')!, onInput };
}

describe('input OTP with real input', () => {
  it('a click focuses the one field, typed digits fill it and Backspace deletes', async () => {
    const { input, onInput } = mount();
    await userEvent.click(input);
    expect(document.activeElement).toBe(input);
    await userEvent.keyboard('12');
    expect(input.value).toBe('12');
    await userEvent.keyboard('{Backspace}');
    expect(input.value).toBe('1');
    expect(onInput).toHaveBeenLastCalledWith('1');
  });

  it('drops letters and cuts digits past the length', async () => {
    const { input } = mount();
    await userEvent.click(input);
    await userEvent.keyboard('1a2-34567');
    expect(input.value).toBe('1234');
  });

  it('a pasted code drops spaces and dashes and is cut to the length', async () => {
    const { input, onInput } = mount();
    const source = document.createElement('input');
    source.value = '12 3-456';
    document.body.append(source);
    await userEvent.click(source);
    await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}');
    await userEvent.copy();
    await userEvent.click(input);
    await userEvent.paste();
    expect(input.value).toBe('1234');
    expect(onInput).toHaveBeenLastCalledWith('1234');
  });

  it('the field is one tab stop', async () => {
    const { input } = mount();
    const { after, before } = between(input.closest('sb-input-otp')!);
    before.focus();
    await tab();
    expect(document.activeElement).toBe(input);
    await tab();
    expect(document.activeElement).toBe(after);
    await tab({ shift: true });
    expect(document.activeElement).toBe(input);
  });
});

/** An `input` event as an IME fires it while the text is still being composed. */
function compose(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, isComposing: true }));
}

const boxText = (input: HTMLInputElement): string =>
  [...input.parentElement!.querySelectorAll('[data-otp-index]')]
    .map((box) => box.textContent)
    .join('');

/** The highlighted boxes, once the engine has reported the last caret move. */
const highlighted = (input: HTMLInputElement) =>
  expect.poll(() =>
    [...input.parentElement!.querySelectorAll<HTMLElement>('[data-otp-active]')].map((box) =>
      Number(box.dataset['otpIndex'])
    )
  );

describe('input OTP highlight follows the caret and the selection', () => {
  it('moves with the caret, and typing lands in the highlighted box', async () => {
    const { input } = mount();
    await userEvent.click(input);
    await userEvent.keyboard('123');
    await highlighted(input).toEqual([3]);
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    await highlighted(input).toEqual([1]);
    await userEvent.keyboard('9');
    expect(boxText(input)).toBe('1923');
    await highlighted(input).toEqual([2]);
    await userEvent.keyboard('{Backspace}');
    expect(boxText(input)).toBe('123');
    await highlighted(input).toEqual([1]);
  });

  it('highlights every selected box, and typing replaces them', async () => {
    const { input } = mount();
    await userEvent.click(input);
    await userEvent.keyboard('1234');
    await highlighted(input).toEqual([3]);
    await userEvent.keyboard('{ArrowLeft}{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');
    await highlighted(input).toEqual([1, 2]);
    await userEvent.keyboard('9');
    expect(boxText(input)).toBe('194');
    await highlighted(input).toEqual([2]);
  });

  it('keeps the caret in place when the typed text is cleaned up', async () => {
    const { input } = mount();
    await userEvent.click(input);
    await userEvent.keyboard('1234{ArrowLeft}{ArrowLeft}{ArrowLeft}');
    await highlighted(input).toEqual([1]);
    await userEvent.keyboard('a');
    expect(input.value).toBe('1234');
    await highlighted(input).toEqual([1]);
    // A full code: the digit is inserted at the caret and the last one is cut.
    await userEvent.keyboard('9');
    expect(input.value).toBe('1923');
    await highlighted(input).toEqual([2]);
  });

  it('follows a value pushed from code', async () => {
    const { input } = mount();
    const element = input.closest('sb-input-otp') as InputOtpElement;
    element.value = '123';
    await userEvent.click(input);
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}');
    await highlighted(input).toEqual([0]);
    element.value = '12';
    await highlighted(input).toEqual([input.selectionStart]);
  });
});

describe('input OTP with Unicode digits and an IME', () => {
  it.each([
    ['full-width', '１２３'],
    ['Arabic-Indic', '١٢٣'],
    ['Devanagari', '१२३'],
    ['mathematical bold (outside the BMP)', '𝟏𝟐𝟑'],
  ])('turns %s digits into ASCII digits', async (_name, text) => {
    const { input, onInput } = mount();
    await userEvent.click(input);
    await userEvent.fill(input, text);
    expect(input.value).toBe('123');
    expect(onInput).toHaveBeenLastCalledWith('123');
  });

  it('turns pasted full-width digits into ASCII digits', async () => {
    const { input, onInput } = mount();
    const source = document.createElement('input');
    source.value = '１２３ ４';
    document.body.append(source);
    await userEvent.click(source);
    await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}');
    await userEvent.copy();
    await userEvent.click(input);
    await userEvent.paste();
    expect(input.value).toBe('1234');
    expect(onInput).toHaveBeenLastCalledWith('1234');
  });

  it('shows the digits being composed but publishes only the finished ones, once', async () => {
    const { input, onInput } = mount();
    compose(input, '１');
    compose(input, '１２');
    await taskEnd();
    expect(input.value).toBe('１２');
    expect(boxText(input)).toBe('12');
    expect(onInput).not.toHaveBeenCalled();

    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '１２' }));
    // Firefox fires the final `input` after `compositionend`; the others fire it before.
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: '１２' }));
    await taskEnd();
    expect(input.value).toBe('12');
    expect(boxText(input)).toBe('12');
    expect(onInput).toHaveBeenCalledTimes(1);
    expect(onInput).toHaveBeenCalledWith('12');
  });

  it.skipIf(server.browser !== 'chromium')(
    'keeps a real composition alive until it is committed',
    async () => {
      const { input, onInput } = mount();
      const starts = vi.fn();
      input.addEventListener('compositionstart', starts);
      await userEvent.click(input);
      const session = cdp();
      for (const text of ['１', '１２', '１２３']) {
        await session.send('Input.imeSetComposition', {
          selectionEnd: text.length,
          selectionStart: text.length,
          text,
        });
        expect(input.value).toBe(text);
      }
      expect(starts).toHaveBeenCalledTimes(1);
      expect(onInput).not.toHaveBeenCalled();
      await session.send('Input.insertText', { text: '１２３' });
      expect(input.value).toBe('123');
      expect(onInput).toHaveBeenCalledTimes(1);
      expect(onInput).toHaveBeenCalledWith('123');
    }
  );
});

describe('input OTP markup that was copied', () => {
  const reactionErrors: unknown[] = [];
  const record = (event: ErrorEvent): void => {
    event.preventDefault();
    reactionErrors.push(event.error);
  };
  beforeEach(() => {
    reactionErrors.length = 0;
    window.addEventListener('error', record);
  });
  afterEach(() => window.removeEventListener('error', record));

  it.each([
    ['cloned', (source: Element) => source.cloneNode(true) as InputOtpElement],
    [
      're-parsed',
      (source: Element) => {
        const template = document.createElement('div');
        template.innerHTML = source.outerHTML;
        return template.firstElementChild as InputOtpElement;
      },
    ],
  ])('%s markup works with the input of its own', async (_name, copy) => {
    const { input } = mount();
    const element = copy(input.closest('sb-input-otp')!);
    document.body.replaceChildren(element);
    element.setAttribute('name', 'code');
    element.formResetCallback();
    const stale = element.querySelector('input')!;
    expect(stale.id).toBe(input.id);
    stale.value = '12';
    stale.focus();
    stale.setSelectionRange(0, 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reactionErrors).toEqual([]);

    Object.assign(element, { label: 'Code', length: 4, value: '123' });
    element.focus();
    expect(document.activeElement).not.toBe(stale);
    await taskEnd();
    const active = [...element.querySelectorAll<HTMLElement>('[data-otp-active]')].at(-1);
    expect(active?.dataset['otpIndex']).toBe('3');
    expect(reactionErrors).toEqual([]);
  });
});

describe('input OTP with part of a code', () => {
  function mountInForm(options: Partial<InputOtpElement>) {
    const form = document.createElement('form');
    document.body.append(form);
    const posted: unknown[] = [];
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      posted.push(...new FormData(form).values());
    });
    const element = Object.assign(document.createElement('sb-input-otp'), {
      label: 'Code',
      length: 4,
      name: 'code',
      ...options,
    });
    form.append(element, document.createElement('button'));
    return { element, form, input: element.querySelector('input')!, posted };
  }

  it('is invalid and not submitted, until the last digit is typed', async () => {
    const { element, form, input, posted } = mountInForm({ required: true });
    expect(element.validity.valueMissing).toBe(true);
    await userEvent.click(input);
    await userEvent.keyboard('12{Enter}');
    expect(element.checkValidity()).toBe(false);
    expect(element.validity.patternMismatch).toBe(true);
    await userEvent.click(form.querySelector(':scope > button')!);
    expect(posted).toEqual([]);
    await userEvent.click(input);
    // A letter is dropped by the element, which writes the field itself.
    await userEvent.keyboard('3x{Enter}');
    expect(posted).toEqual([]);
    await userEvent.keyboard('4{Enter}');
    expect(element.checkValidity()).toBe(true);
    await expect.poll(() => posted).toEqual(['1234']);
  });

  it('is valid while empty and not required, and again once it is emptied', async () => {
    const { element, input } = mountInForm({});
    expect(element.checkValidity()).toBe(true);
    await userEvent.click(input);
    await userEvent.keyboard('1');
    expect(element.checkValidity()).toBe(false);
    await userEvent.keyboard('{Backspace}');
    expect(element.checkValidity()).toBe(true);
  });

  it('follows a value and a length written from code in the same call', () => {
    const { element } = mountInForm({});
    element.value = '123';
    expect(element.checkValidity()).toBe(false);
    element.length = 3;
    expect(element.checkValidity()).toBe(true);
    element.length = 6;
    expect(element.checkValidity()).toBe(false);
  });
});
