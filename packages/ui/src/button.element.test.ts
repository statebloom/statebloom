// `<sb-button>` driven with real input: the native button inside does the submitting, resetting,
// disabling and focusing, and its events reach a listener on the tag.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { type ButtonConfiguration, type ButtonElement, defineButton } from './button.js';
import { mountElement } from './elements.test.support.js';
import { tab } from './tab.test.support.js';

beforeAll(() => defineButton());
afterEach(() => document.body.replaceChildren());

const mount = (configuration: ButtonConfiguration): ButtonElement =>
  mountElement('sb-button', configuration);
const inner = (element: ButtonElement): HTMLButtonElement => element.querySelector('button')!;

/** A form around the button, with a text field and what the form was asked to do. */
function inForm(configuration: ButtonConfiguration) {
  const form = document.createElement('form');
  const field = document.createElement('input');
  field.name = 'title';
  field.defaultValue = 'Draft';
  const submits: Array<Record<string, FormDataEntryValue>> = [];
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submits.push(Object.fromEntries(new FormData(form, event.submitter)));
  });
  document.body.append(form);
  const element = mount(configuration);
  form.append(field, element);
  return { element, field, submits };
}

describe('<sb-button>', () => {
  it('delivers a click to the callback and to a listener on the tag', async () => {
    const onClick = vi.fn();
    const heard = vi.fn();
    const element = mount({ content: 'Save', on: { click: onClick } });
    element.addEventListener('click', heard);
    await userEvent.click(inner(element));
    element.click();
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('submits the form with its own name and value, by click and by Enter in a field', async () => {
    const { element, field, submits } = inForm({
      content: 'Publish',
      name: 'intent',
      type: 'submit',
      value: 'publish',
    });
    await userEvent.click(inner(element));
    field.focus();
    await userEvent.keyboard('{Enter}');
    expect(submits).toEqual([
      { intent: 'publish', title: 'Draft' },
      { intent: 'publish', title: 'Draft' },
    ]);
  });

  it('resets the form, and by default does neither', async () => {
    const { element, field, submits } = inForm({ content: 'Clear' });
    await userEvent.fill(field, 'Edited');
    await userEvent.click(inner(element));
    expect(field.value).toBe('Edited');
    element.configuration = { content: 'Clear', type: 'reset' };
    await userEvent.click(inner(element));
    expect(field.value).toBe('Draft');
    expect(submits).toEqual([]);
  });

  it('is out of reach while disabled', async () => {
    const heard = vi.fn();
    const element = mount({ content: 'Save', disabled: true });
    element.addEventListener('click', heard);
    element.click();
    element.focus();
    await tab();
    expect(heard).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(inner(element));
  });

  it('keeps focus while loading, and lets no click or submit through', async () => {
    const { element, submits } = inForm({ content: 'Save', type: 'submit' });
    const heard = vi.fn();
    element.addEventListener('click', heard);
    element.focus();
    const button = inner(element);
    expect(document.activeElement).toBe(button);
    element.configuration = { content: 'Save', loading: true, type: 'submit' };
    expect(document.activeElement).toBe(button);
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard(' ');
    element.click();
    expect(heard).not.toHaveBeenCalled();
    expect(submits).toEqual([]);
    element.configuration = { content: 'Save', type: 'submit' };
    expect(document.activeElement).toBe(button);
    await userEvent.keyboard('{Enter}');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(submits).toHaveLength(1);
  });

  it('shows an icon the host built beside a label, and keeps it through loading', () => {
    const icon = document.createElement('i');
    const element = mount({ content: [icon, 'Export'] });
    expect(inner(element).firstElementChild).toBe(icon);
    element.configuration = { content: [icon, 'Export'], loading: true };
    element.configuration = { content: [icon, 'Exported'] };
    expect(inner(element).firstElementChild).toBe(icon);
    expect(inner(element).textContent.trim()).toBe('Exported');
  });
});
