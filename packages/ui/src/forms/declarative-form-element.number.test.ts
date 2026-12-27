// `kind: 'number'` typed with real input in each engine. A native number input reports `''` for text
// that is not a number yet (`1e`, `-`), so the draft and the visible text disagree while typing.
import '../test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { html } from '@statebloom/view/view';
import { userEvent } from 'vitest/browser';
import { defineDeclarativeForm, type DeclarativeFormElement } from './declarative-form-element.js';
import { configure, type FormTestOptions } from './declarative-form.test.support.js';

beforeAll(() => defineDeclarativeForm());
afterEach(() => document.body.replaceChildren());

function mount(count = '') {
  const commit = vi.fn();
  const configuration: FormTestOptions = {
    cancelLabel: 'Cancel',
    fields: [{ kind: 'number', label: 'Count', name: 'count' }],
    initialValues: { count },
    onFormCancel: vi.fn(),
    commit,
    parse: (draft) => ({ data: draft, success: true }),
    submitLabel: 'Save',
  };
  const element = document.createElement('sb-declarative-form') as DeclarativeFormElement;
  configure(element, configuration);
  document.body.append(element);
  const input = element.querySelector<HTMLInputElement>('input[type="number"]')!;
  return { configuration, element, input, commit };
}

/** Leaves partial text in the field: the draft holds `''` while the input still shows `1e`. */
async function typePartial(input: HTMLInputElement): Promise<void> {
  await userEvent.click(input);
  await userEvent.keyboard('1e');
  expect(input.validity.badInput).toBe(true);
}

describe('DeclarativeFormElement number field', () => {
  it.each(['1e3', '-5', '.5', '1.5'])('typing %s keeps every keystroke', async (text) => {
    const { input, commit } = mount();
    await userEvent.click(input);
    await userEvent.keyboard(text);
    expect(input.valueAsNumber).toBe(Number(text));
    await userEvent.keyboard('{Enter}');
    expect(commit).toHaveBeenCalledWith({ count: input.value });
  });

  it.each(['', '7'])('reset replaces partial text with the initial value %j', async (initial) => {
    const { element, input } = mount(initial);
    await typePartial(input);
    element.resetDraft();
    expect(input.validity.badInput).toBe(false);
    expect(input.value).toBe(initial);
  });

  it.each(['', '42'])('a restored draft replaces partial text with %j', async (count) => {
    const { element, input } = mount();
    await typePartial(input);
    element.formStateRestoreCallback(JSON.stringify({ count }), 'restore');
    expect(input.validity.badInput).toBe(false);
    expect(input.value).toBe(count);
  });

  it('refuses to submit partial text, which the draft can only hold as empty', async () => {
    const { element, input, commit } = mount();
    await typePartial(input);
    await userEvent.keyboard('{Enter}');
    expect(commit).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(element.querySelector('[role="alert"]')?.textContent?.trim()).toBe('Enter a number.');

    await userEvent.keyboard('3{Enter}');
    expect(commit).toHaveBeenCalledWith({ count: input.value });
    expect(input.valueAsNumber).toBe(1000);
  });

  it('leaves a number input inside `body` to the consumer', async () => {
    const { configuration, element, commit } = mount('7');
    await configure(element, {
      ...configuration,
      body: html`<input name="extra" type="number" />`,
    });
    const extra = element.querySelector<HTMLInputElement>('[name="extra"]')!;
    await typePartial(extra);
    element.resetDraft();
    expect(extra.validity.badInput).toBe(true);
    await userEvent.click(element.querySelector('button[type="submit"]')!);
    expect(commit).toHaveBeenCalledWith({ count: '7' });
  });

  it('a reset before the first configuration does nothing', () => {
    const element = document.createElement('sb-declarative-form') as DeclarativeFormElement;
    expect(() => element.resetDraft()).not.toThrow();
  });
});
