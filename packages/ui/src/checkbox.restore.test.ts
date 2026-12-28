// History/session restore hands a form-associated element back the string its `setFormValue`
// stored as the state.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineCheckbox } from './checkbox.js';
import { submittedBy } from './form.test.support.js';

beforeAll(() => defineCheckbox());
afterEach(() => document.body.replaceChildren());

describe('CheckboxElement formStateRestoreCallback', () => {
  it.each([
    [false, 'on', true],
    [true, 'off', false],
    [true, null, false],
  ])('from default %s takes the state %j, which is not mixed', async (initial, state, expected) => {
    const el = Object.assign(document.createElement('sb-checkbox'), {
      defaultChecked: initial,
      indeterminate: true,
      label: 'Label',
    });
    document.body.append(el);
    el.formStateRestoreCallback(state, 'restore');
    await el.updateComplete;
    expect(el.querySelector('button')!.getAttribute('aria-checked')).toBe(String(expected));
    expect(submittedBy(el)).toBe(expected ? 'on' : null);
    el.formResetCallback();
    expect(el.checked).toBe(initial);
  });
});
