// What `<sb-textarea>` hands `ElementInternals.setFormValue`: the raw string as the submission value
// and the serialised draft as the restorable state. jsdom's `attachInternals()` has no
// `setFormValue`, so the internals are recorded (as in `input.restore.test.ts`).
import './test-setup.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextareaElement, type TextareaConfiguration } from './textarea.js';
import { ownState } from './form.test.support.js';

type FormValue = File | FormData | string | null;

const recorded = new WeakMap<HTMLElement, (readonly [FormValue, FormValue | undefined])[]>();

beforeAll(() => {
  if (!customElements.get('sb-textarea')) customElements.define('sb-textarea', TextareaElement);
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

function mount(config: Partial<TextareaConfiguration> = {}): TextareaElement {
  const el = document.createElement('sb-textarea') as TextareaElement;
  document.body.append(el);
  el.configuration = { label: 'Notes', ...config };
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
  it('submits the raw string and stores the serialised draft as restorable state', () => {
    const el = mount();
    typeValue(el, 'line one\nline two');
    expect(lastCall(el)).toEqual([
      'line one\nline two',
      JSON.stringify({ value: 'line one\nline two' }),
    ]);
  });

  it('restores the typed value from the state it stored', () => {
    const el = mount();
    typeValue(el, 'typed notes');
    const stored = lastCall(el)[1];
    if (typeof stored !== 'string') throw new Error('expected a string restorable state');

    const restored = mount();
    restored.formStateRestoreCallback(stored, 'restore');
    expect(restored.querySelector('textarea')!.value).toBe('typed notes');
    expect(restored.isDirty).toBe(true);
    expect(restored.value).toBe('typed notes');
  });

  it('restores a state stored by a version that submitted the JSON draft', () => {
    const el = mount();
    el.formStateRestoreCallback('{"value":"kept"}', 'restore');
    expect(el.querySelector('textarea')!.value).toBe('kept');
    expect(el.value).toBe('kept');
  });

  it('an empty textarea submits an empty string, like a native textarea', () => {
    const el = mount();
    expect(lastCall(el)).toEqual(['', JSON.stringify({ value: '' })]);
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
    el.configuration = { label: 'Notes' };
    typeValue(el, '654321');
    expect(lastCall(el)).toEqual(['654321', null]);
  });

  it('a secret textarea ignores a restored state', () => {
    const el = mount({ autocomplete: 'one-time-code' });
    el.formStateRestoreCallback('{"value":"123456"}', 'restore');
    expect(el.querySelector('textarea')!.value).toBe('');
    expect(el.isDirty).toBe(false);
  });

  it('a configuration-disabled textarea submits nothing but keeps its restorable state', () => {
    const el = mount({ disabled: true, value: 'seed' });
    expect(lastCall(el)).toEqual([null, JSON.stringify({ value: 'seed' })]);
    el.configuration = { disabled: false, label: 'Notes', value: 'seed' };
    expect(lastCall(el)).toEqual(['seed', JSON.stringify({ value: 'seed' })]);
  });

  it('form reset returns the seed as the submitted value', () => {
    const el = mount({ value: 'seed' });
    typeValue(el, 'edited');
    expect(el.value).toBe('edited');
    el.formResetCallback();
    expect(lastCall(el)).toEqual(['seed', JSON.stringify({ value: 'seed' })]);
    expect(el.querySelector('textarea')!.value).toBe('seed');
  });
});
