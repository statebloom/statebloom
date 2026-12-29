// `disabled` on the form controls: the property, the attribute and a disabled `<fieldset>`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineCheckbox } from './checkbox.js';
import { defineDeclarativeForm } from './forms/declarative-form-element.js';
import { defineFileInput } from './file-input.js';
import { defineNumberInput } from './number-input.js';
import { defineOtpInput } from './otp-input.js';
import { defineInput } from './input.js';
import { defineSwitch } from './switch.js';
import { defineTextarea } from './textarea.js';

beforeAll(() => {
  defineCheckbox();
  defineDeclarativeForm();
  defineFileInput();
  defineNumberInput();
  defineInput();
  defineOtpInput();
  defineSwitch();
  defineTextarea();
});

afterEach(() => {
  document.body.replaceChildren();
});

type Control = HTMLElement & {
  disabled: boolean;
  readonly updateComplete?: Promise<void>;
};

const toggle = { checked: true, label: 'Sync', name: 'field' };
const text = { defaultValue: '123', label: 'Note', name: 'field' };
const cases = [
  ['sb-checkbox', toggle],
  ['sb-switch', toggle],
  ['sb-input', text],
  ['sb-textarea', text],
  ['sb-otp-input', text],
  ['sb-number-input', { label: 'Count', name: 'field', value: 5 }],
  [
    'sb-file-input',
    { files: [new File(['a'], 'a.txt')], label: 'Files', multiple: true, name: 'field' },
  ],
  [
    'sb-declarative-form',
    {
      fields: [{ kind: 'input', label: 'Name', name: 'name' }],
      initialValues: { name: 'Ada' },
      commit: () => {},
      parse: (data: unknown) => ({ data, success: true }),
      submitLabel: 'Save',
    },
  ],
] as const;

describe.each(cases)('<%s> disabled', (tag, options) => {
  function mount() {
    const form = document.createElement('form');
    const fieldset = document.createElement('fieldset');
    const el = document.createElement(tag) as unknown as Control;
    el.setAttribute('name', 'field');
    fieldset.append(el);
    form.append(fieldset);
    document.body.append(form);
    Object.assign(el, options);

    const expectState = async (disabled: boolean): Promise<void> => {
      await el.updateComplete;
      const controls = [...el.querySelectorAll('button, input, textarea')];
      expect(controls.length).toBeGreaterThan(0);
      expect(controls.map((control) => control.matches(':disabled'))).toEqual(
        controls.map(() => disabled)
      );
      expect([...new FormData(form).keys()]).toEqual(disabled ? [] : ['field']);
    };
    return { el, expectState, fieldset };
  }

  it('is the same through the property and the attribute', async () => {
    const { el, expectState } = mount();
    await expectState(false);

    el.disabled = true;
    expect(el.hasAttribute('disabled')).toBe(true);
    await expectState(true);
    Object.assign(el, options); // a render with the property set
    await expectState(true);

    el.disabled = false;
    expect(el.hasAttribute('disabled')).toBe(false);
    await expectState(false);
    el.disabled = true;
    await expectState(true);

    el.removeAttribute('disabled');
    expect(el.disabled).toBe(false);
    await expectState(false);
    el.setAttribute('disabled', '');
    expect(el.disabled).toBe(true);
    await expectState(true);
  });

  it('stays disabled in a disabled fieldset, whatever its own attribute says', async () => {
    const { el, expectState, fieldset } = mount();
    fieldset.disabled = true;
    expect(el.disabled).toBe(false);
    await expectState(true);

    el.disabled = true;
    el.disabled = false;
    await expectState(true);
    el.setAttribute('disabled', '');
    el.removeAttribute('disabled');
    await expectState(true);
    Object.assign(el, options);
    await expectState(true);

    fieldset.disabled = false;
    await expectState(false);
  });

  it.each([false, true])(
    'follows the property after markup with `disabled`, in a disabled fieldset: %s',
    async (inDisabledFieldset) => {
      document.body.innerHTML = `<form><fieldset><${tag} name="field" disabled></${tag}></fieldset></form>`;
      const fieldset = document.querySelector('fieldset')!;
      fieldset.disabled = inDisabledFieldset;
      const el = document.querySelector(tag) as unknown as Control;
      Object.assign(el, options);

      el.disabled = false;
      await el.updateComplete;
      const controls = [...el.querySelectorAll('button, input, textarea')];
      expect(controls.map((control) => control.matches(':disabled'))).toEqual(
        controls.map(() => inDisabledFieldset)
      );
    }
  );
});
