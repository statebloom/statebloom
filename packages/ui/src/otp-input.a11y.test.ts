import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render } from '@statebloom/view';
import { page } from 'vitest/browser';
import { renderInto, taskEnd } from './declared.test.support.js';
import { defineOtpInput, otpInput, type OtpInputElement } from './otp-input.js';
import { descriptionIdOf } from './error-description.test.support.js';

beforeAll(() => defineOtpInput());

function mount(options: Partial<OtpInputElement> = {}, parent: HTMLElement = document.body) {
  const el = Object.assign(document.createElement('sb-otp-input'), {
    label: 'Verification code',
    ...options,
  });
  parent.append(el);
  return el;
}

const otpInputOf = (el: OtpInputElement): HTMLInputElement => el.querySelector('input')!;
const boxesOf = (el: OtpInputElement): HTMLElement =>
  el.querySelector<HTMLElement>('[aria-hidden="true"]')!;
const boxSpansOf = (el: OtpInputElement): HTMLElement[] => [
  ...boxesOf(el).querySelectorAll<HTMLElement>('[data-otp-index]'),
];
const activeBoxIndex = (el: OtpInputElement): number | undefined => {
  const active = boxSpansOf(el).find((span) => span.hasAttribute('data-otp-active'));
  return active ? Number(active.dataset.otpIndex) : undefined;
};

async function typeValue(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await taskEnd();
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('OtpInputElement a11y', () => {
  // ---------------------------------------------------------------------------------------------
  // One accessible field, one label: the architecture decision this whole file verifies.
  // ---------------------------------------------------------------------------------------------
  describe('single accessible field (architecture)', () => {
    it('renders exactly one focusable/labelled field: a real <input> associated with a <label>', () => {
      const el = mount({ label: 'Verification code' });
      const inputs = el.querySelectorAll('input');
      expect(inputs.length).toBe(1);
      const label = el.querySelector('label')!;
      const input = otpInputOf(el);
      expect(label.textContent?.trim()).toBe('Verification code');
      expect(label.getAttribute('for')).toBe(input.id);
      expect(input.id).not.toBe('');
    });

    it('exposes no other focusable control besides the single native input (no nested buttons/tabindex)', () => {
      const el = mount();
      const focusable = el.querySelectorAll('a, button, input, select, textarea, [tabindex]');
      expect(focusable.length).toBe(1);
      expect(focusable[0]?.tagName).toBe('INPUT');
    });

    it('hides the presentational digit boxes from the accessibility tree (aria-hidden)', () => {
      const el = mount();
      const boxes = boxesOf(el);
      expect(boxes.getAttribute('aria-hidden')).toBe('true');
      // The real field must still be reachable/operable: it lives outside the aria-hidden subtree.
      expect(boxes.contains(otpInputOf(el))).toBe(false);
    });

    it('never emits a second aria-describedby chain — describedby lives only on the one real input', () => {
      const el = mount({ errorMessage: 'Enter a valid code', hint: 'Six digits', invalid: true });
      const described = el.querySelectorAll('[aria-describedby]');
      expect(described.length).toBe(1);
      expect(described[0]).toBe(otpInputOf(el));
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Autofill / mobile-keyboard metadata: the main reason for a single real field.
  // ---------------------------------------------------------------------------------------------
  it('sets autocomplete="one-time-code" and inputmode="numeric" on the real input', () => {
    const el = mount();
    const input = otpInputOf(el);
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
    expect(input.getAttribute('inputmode')).toBe('numeric');
  });

  // ---------------------------------------------------------------------------------------------
  // Behavior: paste-splitting, auto-advance, backspace-to-previous, all observable on the one real
  // input, per the file's architecture (paste sets a value; "advance"/"back" is caret/active-box
  // movement derived from the value length).
  // ---------------------------------------------------------------------------------------------
  describe('paste-splitting', () => {
    it('populates the full value from a single paste of a complete code', async () => {
      const onInput = vi.fn();
      const el = mount();
      el.addEventListener('input', () => onInput(el.value));
      const input = otpInputOf(el);
      await typeValue(input, '123456');
      expect(input.value).toBe('123456');
      expect(onInput).toHaveBeenCalledWith('123456');
    });

    it('sanitizes a pasted value by stripping non-digits (including whitespace) and truncates to length', async () => {
      const el = mount({ length: 6 });
      const input = otpInputOf(el);
      await typeValue(input, '123 456 7890');
      expect(input.value).toBe('123456');
    });
  });

  describe('auto-advance and backspace-to-previous', () => {
    it('advances the active box index as digits are entered', async () => {
      const el = mount();
      const input = otpInputOf(el);
      expect(activeBoxIndex(el)).toBe(0);
      await typeValue(input, '1');
      expect(activeBoxIndex(el)).toBe(1);
      await typeValue(input, '12');
      expect(activeBoxIndex(el)).toBe(2);
    });

    it('moves the active box index back on backspace (deleting a character)', async () => {
      const el = mount({ value: '123' });
      const input = otpInputOf(el);
      await el.updateComplete;
      expect(activeBoxIndex(el)).toBe(3);
      await typeValue(input, '12');
      expect(activeBoxIndex(el)).toBe(2);
      await typeValue(input, '1');
      expect(activeBoxIndex(el)).toBe(1);
    });

    it('caps the active box index at the last box once the code is complete', async () => {
      const el = mount({ length: 4, value: '1234' });
      await el.updateComplete;
      expect(activeBoxIndex(el)).toBe(3);
    });
  });

  describe('digit-only input', () => {
    it('rejects non-digit characters, keeping only the digits typed', async () => {
      const el = mount();
      const input = otpInputOf(el);
      await typeValue(input, 'a1b2c3');
      expect(input.value).toBe('123');
    });

    it('never lets the value exceed the configured length, even from an oversized initial value', () => {
      const el = mount({ length: 4, value: '123456' });
      expect(otpInputOf(el).value).toBe('1234');
    });

    it('never lets typed/pasted input exceed the configured length', async () => {
      const el = mount({ length: 4 });
      const input = otpInputOf(el);
      await typeValue(input, '123456789');
      expect(input.value).toBe('1234');
    });

    it('sets no native maxlength so a formatted paste is not truncated before sanitizing', async () => {
      const el = mount({ length: 6 });
      expect(otpInputOf(el).hasAttribute('maxlength')).toBe(false);
      const onInput = vi.fn();
      const el2 = mount({ length: 6 });
      el2.addEventListener('input', () => onInput(el2.value));
      await typeValue(otpInputOf(el2), '123 456');
      expect(otpInputOf(el2).value).toBe('123456');
      expect(onInput).toHaveBeenCalledWith('123456');
    });

    it('defaults to a 6-digit length (a typical login code length) when length is not configured', () => {
      const el = mount();
      expect(boxSpansOf(el).length).toBe(6);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Validity channels (ADR-0008), mirroring input.ts exactly.
  // ---------------------------------------------------------------------------------------------
  describe('validity channels (ADR-0008)', () => {
    it('exposes validity on BOTH channels: aria-invalid (a11y) and data-invalid (styling seam) together', () => {
      const el = mount({ errorMessage: 'Enter a valid code', invalid: true });
      const input = otpInputOf(el);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(el.hasAttribute('data-invalid')).toBe(true);
      expect(el.getAttribute('data-invalid')).toBe('');
    });

    it('keeps aria-invalid while invalid stays true across input events ', async () => {
      const el = mount({ errorMessage: 'x', invalid: true });
      const control = otpInputOf(el);
      await typeValue(control, 'a');
      expect(control.getAttribute('aria-invalid')).toBe('true');
      expect(el.hasAttribute('data-invalid')).toBe(true);

      // clearing invalid renders "false"
      el.invalid = false;
      await el.updateComplete;
      expect(control.getAttribute('aria-invalid')).toBe('false');
    });

    it('drops data-invalid (absent, not "false") when valid', () => {
      const el = mount({ invalid: false });
      expect(el.hasAttribute('data-invalid')).toBe(false);
      expect(otpInputOf(el).getAttribute('aria-invalid')).toBe('false');
    });

    it('wires the error message via aria-describedby and renders it with role=alert', () => {
      const el = mount({ errorMessage: 'Enter a valid code', invalid: true });
      const input = otpInputOf(el);
      const error = el.querySelector('[role="alert"]')!;
      expect(error.textContent?.trim()).toBe('Enter a valid code');
      expect(input.getAttribute('aria-describedby')).toBe(descriptionIdOf(error));
    });

    // A color-only invalid signal collapses under forced-colors mode; every box must also carry a
    // non-color (border-style) channel, mirroring input.ts's own `forced-colors:border-dashed`.
    it('adds a forced-colors border-style channel (dashed) to every box when invalid', () => {
      const el = mount({ errorMessage: 'Enter a valid code', invalid: true });
      const spans = boxSpansOf(el);
      expect(spans.length).toBeGreaterThan(0);
      for (const span of spans) {
        expect(span.className).toContain('sb:forced-colors:border-dashed');
      }
      const validEl = mount({ invalid: false });
      for (const span of boxSpansOf(validEl)) {
        expect(span.className).not.toContain('sb:forced-colors:border-dashed');
      }
    });
  });

  it('reflects disabled onto the native input via the native attribute', () => {
    const el = mount({ disabled: true });
    const input = otpInputOf(el);
    expect(input.disabled).toBe(true);
    expect(input.hasAttribute('aria-disabled')).toBe(false);
  });

  it('reflects required onto the native input', () => {
    const el = mount({ required: true });
    expect(otpInputOf(el).required).toBe(true);
  });

  it('is keyboard-focusable (real focus lands on the native input)', () => {
    const el = mount();
    const input = otpInputOf(el);
    input.focus();
    expect(document.activeElement).toBe(input);
  });

  it('delegates host focus() to the inner native input', () => {
    const el = mount();
    el.focus();
    expect(document.activeElement).toBe(otpInputOf(el));
  });

  // The override contract: `class` is merged last via `cn`/tailwind-merge onto the visible
  // presentational surface (the boxes wrapper; the real input is invisible), so a conflicting
  // consumer utility deterministically beats the primitive's own default.
  it('lets a conflicting consumer class deterministically win the primitive default on the boxes wrapper', () => {
    const el = mount({ rootClass: 'gap-4' });
    const cls = boxesOf(el).getAttribute('class') ?? '';
    expect(cls).toContain('gap-4');
    expect(cls).not.toContain('sb:gap-2');
  });

  // SC 1.4.10 reflow: the boxes wrapper must be able to wrap onto multiple lines rather than force
  // horizontal overflow at 320 CSS px.
  it('lets the boxes wrap onto multiple lines instead of forcing horizontal overflow (SC 1.4.10)', () => {
    const el = mount();
    const cls = boxesOf(el).getAttribute('class') ?? '';
    expect(cls).toContain('sb:flex-wrap');
  });

  // SC 1.4.12: no fixed height on the text-bearing box nodes.
  it('never sizes a digit box with a fixed h-* class', () => {
    const el = mount({ value: '123456' });
    for (const span of boxSpansOf(el)) {
      expect(span.className).not.toMatch(/(?:^|\s)(?:sb:)?h-\d/);
    }
  });
});

describe('OtpInputElement native form reset', () => {
  // The browser empties the inner field before it tells the element.
  it('keeps an untouched default in the DOM and in FormData after reset', () => {
    const form = document.createElement('form');
    document.body.append(form);
    const el = mount({ defaultValue: '123', name: 'code' }, form);
    form.reset();
    expect(otpInputOf(el).value).toBe('123');
    expect(new FormData(form).get('code')).toBe('123');
  });
});

describe('OtpInputElement written from code', () => {
  it('a written value replaces the typed code, in the field and in the boxes', async () => {
    const el = mount();
    await typeValue(otpInputOf(el), '123456');
    // The code was refused, so the page empties the field.
    el.value = '';
    expect(otpInputOf(el).value).toBe('');
    await el.updateComplete;
    expect(boxSpansOf(el).every((span) => span.textContent === '')).toBe(true);
  });

  it('otpInput() with a value drives the field, and without one leaves it alone', async () => {
    const onInput = vi.fn();
    const driven = () => otpInput({ label: 'Code', onInput, value: '12' });
    const host = renderInto(driven());
    await typeValue(host.querySelector('input')!, '123');
    expect(onInput).toHaveBeenCalledExactlyOnceWith('123', expect.any(Event));
    render(driven(), host);
    expect(host.querySelector('input')!.value).toBe('12');

    const free = (hint: string) => otpInput({ hint, label: 'Code' });
    const other = renderInto(free('One'));
    await typeValue(other.querySelector('input')!, '123');
    render(free('Two'), other);
    expect(other.querySelector('input')!.value).toBe('123');
  });

  it('a smaller length trims the code and the submitted value', () => {
    const form = document.createElement('form');
    document.body.append(form);
    const el = mount({ defaultValue: '123456', name: 'code' }, form);
    el.length = 4;
    expect(otpInputOf(el).value).toBe('1234');
    expect(el.value).toBe('1234');
    expect(new FormData(form).get('code')).toBe('1234');
  });
});

it('works from HTML alone, named and described by the page', () => {
  document.body.innerHTML = `<form>
    <label for="otp">Code</label><p id="more">Sent by email.</p>
    <sb-otp-input id="otp" name="code" length="4" value="12-3" describedby="more" hint="Four digits."
      required></sb-otp-input></form>`;
  const el = document.querySelector('sb-otp-input')!;
  const input = page.getByRole('textbox', { exact: true, name: 'Code' }).element();
  expect(otpInputOf(el)).toBe(input);
  const texts = input
    .getAttribute('aria-describedby')!
    .split(' ')
    .map((id) => document.getElementById(id)!.textContent);
  expect(texts).toEqual(['Sent by email.', 'Four digits.']);
  expect(boxSpansOf(el)).toHaveLength(4);
  expect([...new FormData(document.querySelector('form')!)]).toEqual([['code', '123']]);
  el.value = '';
  expect(el.validity.valueMissing).toBe(true);
});
