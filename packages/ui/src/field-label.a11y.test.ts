// The visible required marker rendered by the shared `fieldLabel()` template into `sb-input`,
// `sb-textarea`, `sb-input-otp`, `sb-file-input` and `sb-number-input`, and the same markup `field()` renders in `@statebloom/view/forms`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineFileInput } from './file-input.js';
import { defineInput } from './input.js';
import { defineInputOtp } from './input-otp.js';
import { defineNumberInput } from './number-input.js';
import { defineTextarea } from './textarea.js';

beforeAll(() => {
  defineFileInput();
  defineInput();
  defineInputOtp();
  defineNumberInput();
  defineTextarea();
});

afterEach(() => {
  document.body.replaceChildren();
});

const control = {
  'sb-file-input': 'input',
  'sb-input': 'input',
  'sb-input-otp': 'input',
  'sb-number-input': 'input',
  'sb-textarea': 'textarea',
} as const;

function mount(tag: keyof typeof control, required: boolean | undefined): HTMLElement {
  const el = document.createElement(tag);
  Object.assign(el, { label: 'Email', ...(required === undefined ? {} : { required }) });
  document.body.append(el);
  return el;
}

describe.each(Object.keys(control) as Array<keyof typeof control>)('%s required marker', (tag) => {
  it('shows an aria-hidden asterisk inside the label when required', () => {
    const el = mount(tag, true);
    const label = el.querySelector('label')!;
    const marker = label.querySelector('[data-required-marker]')!;
    expect(marker.getAttribute('aria-hidden')).toBe('true');
    expect(marker.textContent).toBe(' *');
    expect(label.textContent).toBe('Email *');
    // The control still says it to assistive tech, natively where the browser validates it.
    expect(el.querySelector(control[tag])!.matches('[required], [aria-required="true"]')).toBe(
      true
    );
    expect(label.getAttribute('for')).toBe(el.querySelector(control[tag])!.id);
  });

  it.each([false, undefined])('shows no marker when required is %s', (required) => {
    const el = mount(tag, required);
    expect(el.querySelector('[data-required-marker]')).toBeNull();
    expect(el.querySelector('label')!.textContent).toBe('Email');
  });

  it('adds and removes the marker when required changes', async () => {
    const el = mount(tag, false);
    const marker = () => el.querySelector('[data-required-marker]');
    Object.assign(el, { label: 'Email', required: true });
    await expect.poll(marker).not.toBeNull();
    Object.assign(el, { label: 'Email', required: false });
    await expect.poll(marker).toBeNull();
  });
});
