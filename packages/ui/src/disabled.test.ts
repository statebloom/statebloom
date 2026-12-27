// `disabled` on the form controls: the property, the attribute and a disabled `<fieldset>`.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineCheckbox } from './checkbox.js';
import { defineDeclarativeForm } from './forms/declarative-form-element.js';
import { defineInputOtp } from './input-otp.js';
import { defineInput } from './input.js';
import { defineSwitch } from './switch.js';
import { defineTextarea } from './textarea.js';

beforeAll(() => {
  defineCheckbox();
  defineDeclarativeForm();
  defineInput();
  defineInputOtp();
  defineSwitch();
  defineTextarea();
});

afterEach(() => {
  document.body.replaceChildren();
});

type Control = HTMLElement & {
  configuration: object;
  disabled: boolean;
  readonly updateComplete?: Promise<void>;
};

/** A render of the host: the options again, through `configuration` or as properties. */
const configure = (el: Control, options: object): void => {
  if (el.localName === 'sb-switch') Object.assign(el, options);
  else el.configuration = { ...options };
};

const toggle = { checked: true, label: 'Sync', name: 'field' };
const text = { label: 'Note', name: 'field', value: '123' };
const cases = [
  ['sb-checkbox', toggle],
  ['sb-switch', toggle],
  ['sb-input', text],
  ['sb-textarea', text],
  ['sb-input-otp', text],
  [
    'sb-declarative-form',
    {
      cancelLabel: 'Cancel',
      fields: [{ kind: 'input', label: 'Name', name: 'name' }],
      initialValues: { name: 'Ada' },
      onCancel: () => {},
      onCommit: () => {},
      parse: (data: unknown) => ({ data, success: true }),
      submitLabel: 'Save',
      title: 'Edit',
    },
  ],
] as const;

describe.each(cases)('<%s> disabled', (tag, configuration) => {
  function mount() {
    const form = document.createElement('form');
    const fieldset = document.createElement('fieldset');
    const el = document.createElement(tag) as unknown as Control;
    el.setAttribute('name', 'field');
    fieldset.append(el);
    form.append(fieldset);
    document.body.append(form);
    configure(el, configuration);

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
    configure(el, configuration); // a render with the property set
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
    configure(el, configuration);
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
      configure(el, configuration);

      el.disabled = false;
      await el.updateComplete;
      const controls = [...el.querySelectorAll('button, input, textarea')];
      expect(controls.map((control) => control.matches(':disabled'))).toEqual(
        controls.map(() => inDisabledFieldset)
      );
    }
  );

  // `sb-switch` has no `configuration`.
  it.skipIf(tag === 'sb-switch')('leaves the property alone for `configuration.disabled`', () => {
    const { el } = mount();
    el.configuration = { ...configuration, disabled: true };
    expect(el.disabled).toBe(false);
    expect(el.hasAttribute('disabled')).toBe(false);
  });
});
