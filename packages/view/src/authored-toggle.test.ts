// Checkboxes and radios the author wrote inside `sb-toggle`, in a group and alone (ADR-0041 §4, #1194).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineToggleGroup, type ToggleElement, type ToggleGroupElement } from './toggle-group.js';

beforeAll(() => defineToggleGroup('zn'));
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const entries = (form: HTMLFormElement): [string, string][] =>
  [...new FormData(form)].map(([name, value]) => [name, value as string]);

const toggle = (type: string, value: string, extra = ''): string =>
  `<zn-toggle><label><input type="${type}" name="style" value="${value}" ${extra}> ${value}</label></zn-toggle>`;

function group(
  type: string,
  attrs = ''
): {
  element: ToggleGroupElement;
  form: HTMLFormElement;
  inputs: HTMLInputElement[];
  parts: ToggleElement[];
} {
  document.body.innerHTML = `<form><fieldset><zn-toggle-group aria-label="Style" ${attrs}>${toggle(type, 'bold', 'checked')}${toggle(type, 'italic')}</zn-toggle-group></fieldset></form>`;
  return {
    element: document.querySelector<ToggleGroupElement>('zn-toggle-group')!,
    form: document.querySelector('form')!,
    inputs: [...document.querySelectorAll('input')],
    parts: [...document.querySelectorAll<ToggleElement>('zn-toggle')],
  };
}

const having = (parts: HTMLElement[], state: string): boolean[] =>
  parts.map((part) => part.matches(`:state(${state})`));

describe.each([
  ['checkbox', 'group', true],
  ['radio', 'radiogroup', false],
])('a %s inside each toggle of a group', (type, role, multiple) => {
  it('is submitted once, and is the only control', () => {
    const { element, form, parts } = group(type);
    expect(entries(form)).toEqual([['style', 'bold']]);
    expect([element.value, element.values, element.multiple]).toEqual(['bold', ['bold'], multiple]);
    expect([element.getAttribute('role'), element.getAttribute('aria-orientation')]).toEqual([
      role,
      null,
    ]);
    for (const part of parts) {
      for (const name of ['role', 'tabindex', 'aria-pressed', 'aria-disabled']) {
        expect(part.hasAttribute(name)).toBe(false);
      }
    }
  });

  it('shows on its toggle what the user, a write and a reset choose', async () => {
    const { element, form, inputs, parts } = group(type);
    expect(having(parts, 'on')).toEqual([true, false]);
    const heard = vi.fn();
    element.addEventListener('change', heard);
    inputs[1]!.closest('label')!.click();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(having(parts, 'on')).toEqual([multiple, true]);
    expect(element.values).toEqual(multiple ? ['bold', 'italic'] : ['italic']);
    element.value = '';
    expect(having(parts, 'on')).toEqual([false, false]);
    expect(entries(form)).toEqual([]);
    element.value = 'italic';
    expect(parts.map((part) => part.pressed)).toEqual([false, true]);
    expect(entries(form)).toEqual([['style', 'italic']]);
    // A click, because the browser then resets only after the microtasks of the event's listeners.
    const reset = document.createElement('button');
    reset.type = 'reset';
    form.append(reset);
    reset.click();
    await expect.poll(() => having(parts, 'on')).toEqual([true, false]);
    expect(element.value).toBe('bold');
  });

  it('is disabled by a write on the group, and shows a disabled `<fieldset>`', async () => {
    const { element, form, parts } = group(type);
    element.disabled = true;
    expect(element.disabled).toBe(true);
    expect(entries(form)).toEqual([]);
    expect(having(parts, 'disabled')).toEqual([true, true]);
    element.disabled = false;
    expect(having(parts, 'disabled')).toEqual([false, false]);
    form.querySelector('fieldset')!.disabled = true;
    await expect.poll(() => having(parts, 'disabled')).toEqual([true, true]);
  });
});

describe('native controls in a toggle group', () => {
  it('take no value from the tag, and say so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { element } = group('checkbox', 'value="italic" disabled');
    expect([element.value, element.disabled]).toEqual(['bold', false]);
    expect(warn.mock.calls.flat().join()).toContain('has "value", "disabled" set on the tag');
  });

  it('beside the toggles leave the group as it is', () => {
    document.body.innerHTML =
      '<zn-toggle-group aria-label="Style" value="bold"><zn-toggle value="bold">Bold</zn-toggle><input type="checkbox" aria-label="Wrap"></zn-toggle-group>';
    const element = document.querySelector<ToggleGroupElement>('zn-toggle-group')!;
    expect([element.value, element.getAttribute('role')]).toEqual(['bold', 'toolbar']);
    expect(document.querySelector('zn-toggle')!.getAttribute('role')).toBe('button');
  });

  it('are waited for while the parser is still inside a toggle', () => {
    document.body.innerHTML = '<zn-toggle-group aria-label="Style"></zn-toggle-group>';
    const element = document.querySelector<ToggleGroupElement>('zn-toggle-group')!;
    const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const part = document.createElement('zn-toggle');
    part.setAttribute('disabled', '');
    element.append(part);
    part.innerHTML = '<input type="checkbox" name="style" value="bold" checked>';
    readyState.mockReturnValue('complete');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect([part.getAttribute('role'), part.getAttribute('tabindex')]).toEqual([null, null]);
    expect(part.matches(':state(on)')).toBe(true);
    expect(element.getAttribute('role')).toBe('group');
  });
});

describe('a checkbox inside a toggle on its own', () => {
  function single(): { form: HTMLFormElement; input: HTMLInputElement; part: ToggleElement } {
    document.body.innerHTML = `<form><zn-toggle pressed><label><input type="checkbox" name="pin" value="yes"> Pin</label></zn-toggle></form>`;
    return {
      form: document.querySelector('form')!,
      input: document.querySelector('input')!,
      part: document.querySelector<ToggleElement>('zn-toggle')!,
    };
  }

  it('is the only control, and the toggle reads and writes it', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { form, input, part } = single();
    expect([part.pressed, part.value]).toEqual([false, 'yes']);
    expect(part.matches('[role], [tabindex], [aria-pressed]')).toBe(false);
    input.click();
    expect([part.pressed, part.matches(':state(on)'), entries(form)]).toEqual([
      true,
      true,
      [['pin', 'yes']],
    ]);
    part.pressed = false;
    expect([input.checked, part.matches(':state(on)')]).toEqual([false, false]);
    part.disabled = true;
    expect([input.disabled, part.matches(':state(disabled)')]).toEqual([true, true]);
  });

  it('is followed again after the toggle moved into a group', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { input, part } = single();
    const element = document.createElement('zn-toggle-group') as ToggleGroupElement;
    element.setAttribute('aria-label', 'Style');
    document.body.append(element);
    element.append(part);
    input.click();
    expect([element.values, part.matches(':state(on)')]).toEqual([['yes'], true]);
    expect(element.getAttribute('role')).toBe('group');
  });
});
