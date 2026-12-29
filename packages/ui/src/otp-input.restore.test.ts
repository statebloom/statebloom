// A one-time code must never become restorable form state (see `input.restore.test.ts`). jsdom's
// `attachInternals()` has no `setFormValue`, so the internals are recorded.
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineOtpInput, type OtpInputElement } from './otp-input.js';

type FormValue = File | FormData | string | null;

const recorded = new WeakMap<HTMLElement, (readonly [FormValue, FormValue | undefined])[]>();

beforeAll(() => defineOtpInput());

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'attachInternals').mockImplementation(function (
    this: HTMLElement
  ) {
    const calls: (readonly [FormValue, FormValue | undefined])[] = [];
    recorded.set(this, calls);
    return {
      ariaInvalid: null,
      form: this.closest('form'),
      reportValidity: (): boolean => true,
      setFormValue: (value: FormValue, state?: FormValue): void => {
        calls.push([value, state]);
      },
      setValidity: (): void => {},
    } as unknown as ElementInternals;
  });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mount(options: Partial<OtpInputElement> = {}): OtpInputElement {
  const el = Object.assign(document.createElement('sb-otp-input'), { label: 'Code', ...options });
  document.body.append(el);
  return el;
}

describe('OtpInputElement restorable state', () => {
  it('the code is never offered as restorable state', () => {
    const el = mount();
    const input = el.querySelector('input')!;
    input.value = '123456';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const calls = recorded.get(el)!;
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(([, state]) => state === null)).toBe(true);
    // The submission value is untouched: the code still reaches the form, as the raw string.
    expect(calls.at(-1)![0]).toBe('123456');
  });

  it('an empty code submits an empty string, like a native text control', () => {
    const el = mount();
    expect(recorded.get(el)!.at(-1)).toEqual(['', null]);
  });

  it('a restored state is ignored, and text the browser fills in is taken', () => {
    const el = mount();
    el.formStateRestoreCallback(`sb-otp-input \u001f123456`, 'restore');
    expect(el.value).toBe('');
    el.formStateRestoreCallback('123456', 'autocomplete');
    expect(el.value).toBe('123456');
  });
});
