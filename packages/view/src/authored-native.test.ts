// A `<select>` and radios the author wrote inside `sb-select` and `sb-radio-group` (ADR-0041 §4, #1180).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineSelect, type SelectElement } from './overlays/select.js';
import { defineRadioGroup, type RadioGroupElement } from './radio-group.js';

beforeAll(() => {
  defineSelect('zn');
  defineRadioGroup('zn');
});
afterEach(() => document.body.replaceChildren());

const entries = (form: HTMLFormElement): [string, string][] =>
  [...new FormData(form)].map(([name, value]) => [name, value as string]);

function select(attrs = ''): {
  control: HTMLSelectElement;
  element: SelectElement;
  form: HTMLFormElement;
} {
  document.body.innerHTML = `<form><zn-select ${attrs}><label>City <select name="city" required>
    <option value="">Choose</option><option value="bgo">Bergen</option><option value="osl" selected>Oslo</option>
  </select></label></zn-select></form>`;
  return {
    element: document.querySelector<SelectElement>('zn-select')!,
    control: document.querySelector('select')!,
    form: document.querySelector('form')!,
  };
}

describe('a `<select>` inside the select', () => {
  it('is submitted once, and the root reads and writes it', () => {
    const { element, control, form } = select();
    expect(entries(form)).toEqual([['city', 'osl']]);
    expect([element.value, element.name, element.required, element.type]).toEqual([
      'osl',
      'city',
      true,
      'select-one',
    ]);
    element.value = 'bgo';
    expect(control.value).toBe('bgo');
    expect(entries(form)).toEqual([['city', 'bgo']]);
    form.reset();
    expect(element.value).toBe('osl');
  });

  it('answers for validity, with no failure of the root beside it', () => {
    const { element, form } = select();
    element.value = '';
    expect(element.validity.valueMissing).toBe(true);
    expect([...form.querySelectorAll(':invalid')].map((node) => node.localName)).toEqual([
      'select',
    ]);
  });

  it('keeps its events: one `change` for one choice', () => {
    const { control } = select();
    const heard = vi.fn();
    document.addEventListener('change', heard);
    control.dispatchEvent(new Event('change', { bubbles: true }));
    document.removeEventListener('change', heard);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('takes no value from the tag, and says so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { element } = select('name="town" value="bgo"');
    expect([element.name, element.value]).toEqual(['city', 'osl']);
    expect(warn.mock.calls.flat().join()).toContain('has "name", "value" set on the tag');
    warn.mockRestore();
  });
});

const radio = (value: string, extra = ''): string =>
  `<zn-radio><label><input type="radio" name="plan" value="${value}" ${extra}> ${value}</label></zn-radio>`;

function group(extra = ''): {
  element: RadioGroupElement;
  form: HTMLFormElement;
  parts: HTMLElement[];
} {
  document.body.innerHTML = `<form><zn-radio-group aria-label="Plan">${radio('month', 'checked')}${radio('year', extra)}</zn-radio-group></form>`;
  return {
    element: document.querySelector<RadioGroupElement>('zn-radio-group')!,
    parts: [...document.querySelectorAll<HTMLElement>('zn-radio')],
    form: document.querySelector('form')!,
  };
}

const checked = (parts: HTMLElement[]): boolean[] =>
  parts.map((part) => part.matches(':state(checked)'));

describe('radios inside the radio group', () => {
  it('are submitted once, and the parts take no role or tab stop', () => {
    const { element, parts, form } = group();
    expect(entries(form)).toEqual([['plan', 'month']]);
    expect([element.value, element.name]).toEqual(['month', 'plan']);
    expect(parts.map((part) => [part.getAttribute('role'), part.getAttribute('tabindex')])).toEqual(
      [
        [null, null],
        [null, null],
      ]
    );
  });

  it('show on their parts what the user, a write and a reset choose', async () => {
    const { element, parts, form } = group();
    expect(checked(parts)).toEqual([true, false]);
    form.querySelectorAll('input')[1]!.click();
    expect(checked(parts)).toEqual([false, true]);
    expect([element.value, entries(form)]).toEqual(['year', [['plan', 'year']]]);
    form.reset();
    await Promise.resolve();
    expect(checked(parts)).toEqual([true, false]);
    element.value = 'year';
    expect(checked(parts)).toEqual([false, true]);
  });

  it('answer for validity', () => {
    const { element, form } = group('required');
    element.value = '';
    expect(element.required).toBe(true);
    expect(element.validity.valueMissing).toBe(true);
    expect(form.checkValidity()).toBe(false);
    element.value = 'year';
    expect(element.validity.valid).toBe(true);
  });

  it('take focus from a `<label>` of the group', () => {
    const { element } = group();
    element.id = 'plan';
    const label = document.createElement('label');
    label.htmlFor = 'plan';
    label.textContent = 'Plan';
    element.before(label);
    label.click();
    expect(document.activeElement).toBe(element.querySelector('input'));
  });

  it('are all disabled by a write on the group', () => {
    const { element, parts, form } = group();
    element.disabled = true;
    expect(entries(form)).toEqual([]);
    expect(parts.map((part) => part.matches(':state(disabled)'))).toEqual([true, true]);
  });

  it('are waited for while the parser is still inside a part', async () => {
    document.body.innerHTML = '<zn-radio-group aria-label="Plan"></zn-radio-group>';
    const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const part = document.createElement('zn-radio');
    document.querySelector('zn-radio-group')!.append(part);
    part.innerHTML = '<input type="radio" name="plan" value="a">';
    readyState.mockReturnValue('complete');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    readyState.mockRestore();
    expect(part.getAttribute('role')).toBeNull();
    expect(part.hasAttribute('data-radio')).toBe(true);
  });
});

describe('a radio a script disables', () => {
  it('shows it on its part', async () => {
    const { form, parts } = group();
    form.querySelector('input')!.disabled = true;
    await Promise.resolve();
    expect(parts[0]!.matches(':state(disabled)')).toBe(true);
    form.querySelector('input')!.disabled = false;
    await Promise.resolve();
    expect(parts[0]!.matches(':state(disabled)')).toBe(false);
  });
});
