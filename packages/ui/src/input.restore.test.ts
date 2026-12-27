// A password or one-time code must never become restorable form state: the browser persists what
// `ElementInternals.setFormValue` stores as `state` with the session-history entry and hands it back
// through `formStateRestoreCallback`. jsdom's `attachInternals()` has no `setFormValue`, so the
// internals are recorded (as in `slider.form-association.test.ts`).
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputElement, type InputConfiguration } from './input.js';
import { ownState } from './form.test.support.js';

type FormValue = File | FormData | string | null;

const recorded = new WeakMap<HTMLElement, (readonly [FormValue, FormValue | undefined])[]>();

beforeAll(() => {
  if (!customElements.get('sb-input')) customElements.define('sb-input', InputElement);
});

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

function mount(config: Partial<InputConfiguration> = {}): InputElement {
  const el = document.createElement('sb-input') as InputElement;
  document.body.append(el);
  el.configuration = { label: 'Field', ...config };
  return el;
}

function typeValue(el: InputElement, value: string): void {
  const input = el.querySelector('input')!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function calls(el: InputElement): readonly (readonly [FormValue, FormValue | undefined])[] {
  const list = recorded.get(el);
  if (!list) throw new Error('attachInternals was never called');
  return list;
}

const lastCall = (el: InputElement): readonly [FormValue, FormValue | undefined] =>
  calls(el).at(-1)!;

describe('InputElement restorable state', () => {
  it('a password input passes null restorable state to ElementInternals.setFormValue', () => {
    const el = mount({ autocomplete: 'current-password', type: 'password' });
    typeValue(el, 'hunter2');
    expect(calls(el).length).toBeGreaterThan(0);
    expect(calls(el).every(([, state]) => state === null)).toBe(true);
    // The submission value is untouched: a submitted password still reaches the form, as the raw
    // string.
    expect(lastCall(el)[0]).toBe('hunter2');
  });

  it.each([
    'current-password',
    'new-password',
    'one-time-code',
    'cc-number',
    'section-login current-password',
    'current-password webauthn',
    'section-pay billing cc-csc',
  ] as const)(
    'a text input with autocomplete="%s" passes null restorable state',
    (autocomplete) => {
      const el = mount({ autocomplete });
      typeValue(el, 'secret-value');
      expect(lastCall(el)).toEqual(['secret-value', null]);
    }
  );

  it('drops the restorable state as soon as a text input is reconfigured as a password', () => {
    const el = mount({ type: 'text' });
    typeValue(el, 'hunter2');
    expect(lastCall(el)).toEqual(['hunter2', JSON.stringify({ value: 'hunter2' })]);
    el.configuration = { label: 'Field', type: 'password' };
    expect(lastCall(el)).toEqual(['hunter2', null]);
  });

  it('formStateRestoreCallback does not repopulate a password input', () => {
    const el = mount({ type: 'password' });
    el.formStateRestoreCallback(JSON.stringify({ value: 'hunter2' }), 'restore');
    expect(el.querySelector('input')!.value).toBe('');
    expect(el.isDirty).toBe(false);

    const otp = mount({ autocomplete: 'one-time-code' });
    otp.formStateRestoreCallback(JSON.stringify({ value: '123456' }), 'restore');
    expect(otp.querySelector('input')!.value).toBe('');
  });

  it('ignores a state restored before the first configuration when that configuration is a password', () => {
    const el = document.createElement('sb-input') as InputElement;
    document.body.append(el);
    el.formStateRestoreCallback(JSON.stringify({ value: 'hunter2' }), 'restore');
    el.configuration = { autocomplete: 'new-password', label: 'Field' };
    expect(el.querySelector('input')!.value).toBe('');
    expect(el.isDirty).toBe(false);
  });

  it('ignores a restored state once a text input is reconfigured as a password', () => {
    const el = mount({ type: 'text' });
    el.configuration = { label: 'Field', type: 'password' };
    el.formStateRestoreCallback(JSON.stringify({ value: 'hunter2' }), 'restore');
    expect(el.querySelector('input')!.value).toBe('');
  });

  it('stays secret after a show/hide toggle reconfigures a password field as text', () => {
    const el = mount({ type: 'password' });
    typeValue(el, 'hunter2');
    expect(lastCall(el)).toEqual(['hunter2', null]);
    // The reveal toggle: same field, no credential autocomplete, now `type: 'text'`.
    el.configuration = { label: 'Field', type: 'text' };
    expect(lastCall(el)).toEqual(['hunter2', null]);
    typeValue(el, 'hunter22');
    expect(lastCall(el)).toEqual(['hunter22', null]);
    // Hiding it again changes nothing.
    el.configuration = { label: 'Field', type: 'password' };
    expect(lastCall(el)).toEqual(['hunter22', null]);
  });

  it('ignores a restore after a password field was toggled to text', () => {
    const el = mount({ type: 'password' });
    el.configuration = { label: 'Field', type: 'text' };
    el.formStateRestoreCallback(JSON.stringify({ value: 'hunter2' }), 'restore');
    expect(el.querySelector('input')!.value).toBe('');
    expect(el.isDirty).toBe(false);
  });

  it('a field reused as plain text after it was a password never restores', () => {
    const el = mount({ autocomplete: 'one-time-code' });
    el.configuration = { label: 'Field', type: 'text' };
    typeValue(el, 'abc');
    expect(lastCall(el)).toEqual(['abc', null]);
  });

  it('a text input still restores its draft', () => {
    const el = mount({ autocomplete: 'email', type: 'email' });
    typeValue(el, 'ada@example.com');
    // The submission value is the raw string; the restorable state stays the serialised draft.
    const saved = JSON.stringify({ value: 'ada@example.com' });
    expect(lastCall(el)).toEqual(['ada@example.com', saved]);

    // What the browser hands back is exactly what this element stored.
    const stored = lastCall(el)[1];
    if (typeof stored !== 'string') throw new Error('expected a string restorable state');
    const restored = mount({ autocomplete: 'email', type: 'email' });
    restored.formStateRestoreCallback(stored, 'restore');
    expect(restored.querySelector('input')!.value).toBe('ada@example.com');
    expect(restored.isDirty).toBe(true);
    expect(lastCall(restored)).toEqual(['ada@example.com', saved]);
  });

  it('restores a state stored by a version that submitted the JSON draft', () => {
    const el = mount();
    el.formStateRestoreCallback('{"value":"kept"}', 'restore');
    expect(el.querySelector('input')!.value).toBe('kept');
    expect(el.value).toBe('kept');
  });

  it('an empty text input submits an empty string, like a native text control', () => {
    const el = mount();
    expect(lastCall(el)).toEqual(['', JSON.stringify({ value: '' })]);
  });

  it('a configuration-disabled input submits nothing but keeps its restorable state', () => {
    const el = mount({ disabled: true, value: 'seed' });
    expect(lastCall(el)).toEqual([null, JSON.stringify({ value: 'seed' })]);
    el.configuration = { disabled: false, label: 'Field', value: 'seed' };
    expect(lastCall(el)).toEqual(['seed', JSON.stringify({ value: 'seed' })]);
  });
});
