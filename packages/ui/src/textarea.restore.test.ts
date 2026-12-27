// What `<sb-textarea>` hands `ElementInternals.setFormValue`: the raw string as the submission value
// and as the restorable state. jsdom's `attachInternals()` has no
// `setFormValue`, so the internals are recorded (as in `input.restore.test.ts`).
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineTextarea, type TextareaElement } from './textarea.js';
import { ownState } from './form.test.support.js';

type FormValue = File | FormData | string | null;

const recorded = new WeakMap<HTMLElement, (readonly [FormValue, FormValue | undefined])[]>();

beforeAll(() => defineTextarea());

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
        calls.push([value, ownState(state)]);
      },
      setValidity: (): void => {},
    } as unknown as ElementInternals;
  });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mount(options: Partial<TextareaElement> = {}): TextareaElement {
  const el = Object.assign(document.createElement('sb-textarea'), { label: 'Notes', ...options });
  document.body.append(el);
  return el;
}

function typeValue(el: TextareaElement, value: string): void {
  const textarea = el.querySelector('textarea')!;
  textarea.value = value;
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

const lastCall = (el: TextareaElement): readonly [FormValue, FormValue | undefined] => {
  const call = recorded.get(el)?.at(-1);
  if (!call) throw new Error('setFormValue was never called');
  return call;
};

describe('TextareaElement form value and restorable state', () => {
  it('submits the raw string and stores it as restorable state', () => {
    const el = mount();
    typeValue(el, 'line one\nline two');
    expect(lastCall(el)).toEqual(['line one\nline two', 'line one\nline two']);
  });

  it('restores the typed value from the state it stored', () => {
    const el = mount();
    typeValue(el, 'typed notes');
    const stored = lastCall(el)[1];
    if (typeof stored !== 'string') throw new Error('expected a string restorable state');

    const restored = mount();
    restored.formStateRestoreCallback(stored, 'restore');
    expect(restored.querySelector('textarea')!.value).toBe('typed notes');
    expect(restored.value).toBe('typed notes');
  });

  it('an empty textarea submits an empty string, like a native textarea', () => {
    const el = mount();
    expect(lastCall(el)).toEqual(['', '']);
  });

  it('forwards autocomplete to the native textarea', () => {
    const el = mount({ autocomplete: 'shipping street-address' });
    expect(el.querySelector('textarea')!.getAttribute('autocomplete')).toBe(
      'shipping street-address'
    );
    expect(mount().querySelector('textarea')!.hasAttribute('autocomplete')).toBe(false);
  });

  it('a secret autocomplete token keeps the text out of restorable state, for good', () => {
    const el = mount({ autocomplete: 'one-time-code' });
    typeValue(el, '123456');
    expect(lastCall(el)).toEqual(['123456', null]);
    el.autocomplete = undefined;
    typeValue(el, '654321');
    expect(lastCall(el)).toEqual(['654321', null]);
  });

  it('a secret textarea ignores a restored state', () => {
    const el = mount({ autocomplete: 'one-time-code' });
    el.formStateRestoreCallback('123456', 'restore');
    expect(el.querySelector('textarea')!.value).toBe('');
  });

  it('form reset returns the seed as the submitted value', () => {
    const el = mount({ defaultValue: 'seed' });
    typeValue(el, 'edited');
    expect(el.value).toBe('edited');
    el.formResetCallback();
    expect(lastCall(el)).toEqual(['seed', 'seed']);
    expect(el.querySelector('textarea')!.value).toBe('seed');
  });
});
