// History and session restore hand a form-associated element back the string its `setFormValue`
// stored as the state.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineSwitch, type SwitchElement } from './switch.js';

beforeAll(() => defineSwitch());
afterEach(() => document.body.replaceChildren());

const create = (checked: boolean): SwitchElement =>
  Object.assign(document.createElement('sb-switch'), { defaultChecked: checked, label: 'Label' });

describe('SwitchElement formStateRestoreCallback', () => {
  it.each([
    [false, 'on', true],
    [true, 'off', false],
    [true, null, false],
  ])('from default %s takes the state %j', async (initial, state, expected) => {
    const el = create(initial);
    document.body.append(el);
    el.formStateRestoreCallback(state, 'restore');
    expect(el.checked).toBe(expected);
    await el.updateComplete;
    expect(el.querySelector('button')!.getAttribute('aria-checked')).toBe(String(expected));
    el.formResetCallback();
    expect(el.checked).toBe(initial);
  });

  it('keeps a state restored before the element is in the document', () => {
    const el = create(false);
    el.formStateRestoreCallback('on', 'restore');
    document.body.append(el);
    expect(el.querySelector('button')!.getAttribute('aria-checked')).toBe('true');
  });
});
