import './test-setup.js';
import axe from 'axe-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { configureDefaultFormMessages, refreshMountedForms } from '@statebloom/view/forms';
import { render } from '@statebloom/view/view';
import { renderInto, taskEnd } from './declared.test.support.js';
import { loadStyles } from './elements.test.support.js';
import { defineSwitch, switchControl, SwitchElement } from './switch.js';

let warnings: string[];

beforeAll(async () => {
  await loadStyles();
  defineSwitch();
});
beforeEach(() => {
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((message: string) => void warnings.push(message));
});
afterEach(() => {
  configureDefaultFormMessages(undefined);
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mount(markup: string) {
  document.body.innerHTML = markup;
  const el = document.querySelector('sb-switch')!;
  const heard: string[] = [];
  for (const type of ['input', 'change']) {
    document.body.addEventListener(
      type,
      (event) => {
        heard.push(`${event.type} ${(event.target as SwitchElement).checked}`);
      },
      { signal: teardown.signal }
    );
  }
  return { control: el.querySelector<HTMLElement>('[role="switch"]')!, el, heard };
}
let teardown: AbortController;
beforeEach(() => {
  teardown = new AbortController();
});
afterEach(() => teardown.abort());

const entries = (): Array<[string, FormDataEntryValue]> => [
  ...new FormData(document.querySelector('form')!),
];

describe('<sb-switch>, attribute form', () => {
  it('renders a switch with its label and state from HTML alone, and submits', () => {
    const { control, el } = mount(
      '<form><sb-switch name="x" label="Alerts" checked></sb-switch></form>'
    );
    expect(page.getByRole('switch', { exact: true, name: 'Alerts' }).elements()).toEqual([control]);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('data-state', 'on');
    expect(el.getAttribute('name')).toBe('x');
    expect(entries()).toEqual([['x', 'on']]);
  });

  it.each([' ', '{Enter}'])(
    'toggles once on the key "%s" and fires input, then change',
    async (key) => {
      const { control, el, heard } = mount(
        '<form><sb-switch name="x" label="Wi-Fi"></sb-switch></form>'
      );
      el.focus();
      expect(document.activeElement).toBe(control);
      await userEvent.keyboard(key);
      expect(el.checked).toBe(true);
      expect(heard).toEqual(['input true', 'change true']);
      await userEvent.keyboard(key);
      expect(heard.slice(2)).toEqual(['input false', 'change false']);
      expect(control).toHaveAttribute('aria-checked', 'false');
      expect(control).toHaveAttribute('data-state', 'off');
    }
  );

  it('toggles on a click, with the form value already right for the listener', async () => {
    const { control } = mount('<form><sb-switch name="x" label="Wi-Fi"></sb-switch></form>');
    const submitted: unknown[] = [];
    document.querySelector('form')!.addEventListener('change', () => submitted.push(entries()));
    await userEvent.click(control);
    expect(submitted).toEqual([[['x', 'on']]]);
  });

  it('a held key does not toggle again, and another key is left alone', () => {
    const { control, el } = mount('<sb-switch label="Wi-Fi"></sb-switch>');
    const press = (key: string, repeat: boolean): boolean =>
      control.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, repeat })
      );
    expect(press('Enter', false)).toBe(false);
    expect(press('Enter', true)).toBe(false);
    expect(el.checked).toBe(true);
    expect(press('Tab', true)).toBe(true);
  });

  it('writing `checked` shows and submits at once and fires nothing', async () => {
    const { control, el, heard } = mount(
      '<form><sb-switch name="x" label="Wi-Fi"></sb-switch></form>'
    );
    el.checked = true;
    expect(entries()).toEqual([['x', 'on']]);
    el.value = 'yes';
    expect(entries()).toEqual([['x', 'yes']]);
    await el.updateComplete;
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(heard).toEqual([]);
  });

  it('is off limits while disabled, by itself and by a fieldset', async () => {
    const { control, el, heard } = mount(
      '<form><fieldset><sb-switch name="x" label="Wi-Fi" checked disabled></sb-switch></fieldset></form>'
    );
    const fieldset = document.querySelector('fieldset')!;
    expect(control).toHaveAttribute('data-disabled');
    expect(control.matches(':disabled')).toBe(true);
    el.click();
    expect(entries()).toEqual([]);
    el.disabled = false;
    fieldset.disabled = true;
    await el.updateComplete;
    expect(control.matches(':disabled')).toBe(true);
    expect(heard).toEqual([]);
    fieldset.disabled = false;
    await el.updateComplete;
    await userEvent.click(control);
    expect(heard).toEqual(['input false', 'change false']);
  });

  it('hides its label from sight only', () => {
    const { control, el } = mount('<sb-switch label="Dark mode" hide-label></sb-switch>');
    expect(el.querySelector('label')!.className).toContain('sr-only');
    expect(page.getByRole('switch', { name: 'Dark mode' }).elements()).toEqual([control]);
  });

  it('takes its name from outside: `labelledby`, or a label whose click reaches it', async () => {
    mount('<b id="n">Night</b><sb-switch labelledby="n"></sb-switch>');
    expect(page.getByRole('switch', { exact: true, name: 'Night' }).elements()).toHaveLength(1);
    const { control, el, heard } = mount(
      '<label for="s">Alerts</label><sb-switch id="s"></sb-switch>'
    );
    expect(page.getByRole('switch', { exact: true, name: 'Alerts' }).elements()).toEqual([control]);
    await userEvent.click(document.querySelector('label')!);
    expect(el.checked).toBe(true);
    expect(heard).toEqual(['input true', 'change true']);
    expect(document.activeElement).toBe(control);
    await taskEnd();
    expect(warnings).toEqual([]);
  });

  it('restores `defaultChecked` on a form reset', async () => {
    const { control, el } = mount(
      '<form><sb-switch name="x" label="Wi-Fi" checked></sb-switch></form>'
    );
    await userEvent.click(control);
    expect(entries()).toEqual([]);
    document.querySelector('form')!.reset();
    expect(entries()).toEqual([['x', 'on']]);
    el.defaultChecked = false;
    expect(el.checked).toBe(false);
  });

  it('describes itself by `describedby` and by its error', () => {
    const { control, el } = mount(
      '<i id="d">Help</i><sb-switch label="A" describedby="d" invalid error-message="Turn it on."></sb-switch>'
    );
    expect(control).toHaveAccessibleDescription('Help Turn it on.');
    expect(el).toHaveAttribute('data-invalid');
    expect(el.querySelector('[role="alert"]')!.textContent!.trim()).toBe('Turn it on.');
  });
});

describe('switchControl()', () => {
  it('gives the same element as attributes and properties', () => {
    const { el } = mount(
      '<sb-switch label="A" name="n" value="v" checked required root-class="mine" test-id="t"></sb-switch>'
    );
    const options = {
      defaultChecked: true,
      label: 'A',
      name: 'n',
      required: true,
      testId: 't',
      value: 'v',
    };
    const fromProperties = Object.assign(document.createElement('sb-switch'), options, {
      rootClass: 'mine',
    });
    document.body.append(fromProperties);
    const fromFactory = renderInto(switchControl({ ...options, class: 'mine' })).querySelector(
      'sb-switch'
    )!;
    const markup = (element: Element): string =>
      element.innerHTML.replaceAll(/sb-switch-\d+/g, 'id').replaceAll(/<!--.*?-->/g, '');
    expect(markup(fromProperties)).toBe(markup(el));
    expect(markup(fromFactory)).toBe(markup(el));
  });

  it('reports the state, and undoes a change the host did not accept', async () => {
    const onChange = vi.fn();
    const host = renderInto(switchControl({ checked: false, label: 'A', onChange }));
    const el = host.querySelector('sb-switch')!;
    await userEvent.click(el.querySelector('button')!);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true, expect.any(Event));
    render(switchControl({ checked: false, label: 'A', onChange }), host);
    expect(el.checked).toBe(false);
  });
});

describe('<sb-switch>, authored form', () => {
  const authored = '<label>Alerts <input type="checkbox" name="x" checked></label>';

  it('gives a native checkbox the role and look of a switch, and leaves the form to it', async () => {
    const { control, el, heard } = mount(`<form><sb-switch>${authored}</sb-switch></form>`);
    expect(page.getByRole('switch', { exact: true, name: 'Alerts' }).elements()).toEqual([control]);
    expect(control).toBeChecked();
    const { height, width } = control.getBoundingClientRect();
    expect([width, height]).toEqual([44, 24]);
    expect(getComputedStyle(control, '::before').width).toBe('20px');
    const on = getComputedStyle(control).backgroundColor;
    expect(entries()).toEqual([['x', 'on']]);
    await userEvent.click(control);
    expect(el.checked).toBe(false);
    expect(heard).toHaveLength(2);
    await expect.poll(() => getComputedStyle(control).backgroundColor).not.toBe(on);
    expect(entries()).toEqual([]);
    const { violations } = await axe.run(el, { rules: { region: { enabled: false } } });
    expect(violations).toEqual([]);
  });

  it('shows an error under it, and reports a role it cannot work with', async () => {
    const { el } = mount(
      '<sb-switch invalid error-message="Turn it on."><input type="checkbox" role="checkbox" aria-label="A"></sb-switch>'
    );
    const control = el.querySelector('input')!;
    expect(control).toHaveAccessibleDescription('Turn it on.');
    expect(control).toHaveAttribute('aria-invalid', 'true');
    expect(el).toHaveAttribute('data-invalid');
    await taskEnd();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('[SB406] <sb-switch> needs role="switch"');
  });
});

it('a locale change reaches the validity message', async () => {
  const setValidity = vi.spyOn(ElementInternals.prototype, 'setValidity');
  const { el } = mount('<form><sb-switch name="x" label="Terms" required></sb-switch></form>');
  expect(document.querySelector('form')!.checkValidity()).toBe(false);
  expect(setValidity.mock.lastCall![1]).toBe('Terms is not valid.');
  configureDefaultFormMessages(() => ({
    invalid: (field) => `${field} fehlt.`,
    saveFailed: '',
    validationSummary: '',
  }));
  refreshMountedForms();
  await el.updateComplete;
  expect(setValidity.mock.lastCall![1]).toBe('Terms fehlt.');
  el.messages = { invalid: () => 'Please accept.' };
  expect(setValidity.mock.lastCall![1]).toBe('Please accept.');
});
