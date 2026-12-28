/** @vitest-environment happy-dom */
// One element of each kind that reads its `ElementInternals`, in happy-dom, which has no
// `attachInternals()`. An application tests its components there, with ours inside.
import { afterEach, beforeAll, expect, it } from 'vitest';
import { defineToggleGroup, type ToggleElement } from '@statebloom/view/primitives';
import { defineCard } from './card.js';
import { defineDeclarativeForm, type DeclarativeFormElement } from './forms/index.js';
import { defineInput, type InputElement } from './input.js';

beforeAll(() => {
  defineCard();
  defineDeclarativeForm();
  defineInput();
  defineToggleGroup();
});

afterEach(() => {
  document.body.replaceChildren();
});

function show<Shown extends HTMLElement>(markup: string, tag: string): Shown {
  document.body.innerHTML = markup;
  return document.querySelector<Shown>(tag)!;
}

it('has no attachInternals() there, or this file proves nothing', () => {
  expect('attachInternals' in HTMLElement.prototype).toBe(false);
});

it('renders an element that takes no part in a form', () => {
  const card = show('<sb-card tone="info">Saved</sb-card>', 'sb-card');
  expect(card.textContent).toContain('Saved');
});

it('renders a form control, which answers for its constraints', () => {
  const field = show<InputElement>(
    '<form><sb-input label="Title" required></sb-input></form>',
    'sb-input'
  );
  expect(field.form).toBe(document.querySelector('form'));
  expect(field.labels).toHaveLength(0);
  expect(field.checkValidity()).toBe(false);
  field.value = 'Report';
  expect(field.checkValidity()).toBe(true);
  expect(field.querySelector('input')?.value).toBe('Report');
});

it('renders a form control that asks for the label outside it', async () => {
  const field = show<InputElement>(
    '<label for="t">Title</label><sb-input id="t"></sb-input>',
    'sb-input'
  );
  await field.updateComplete;
  expect(field.querySelector('input')).not.toBeNull();
});

it('keeps the states of an element that has them', () => {
  const toggle = show<ToggleElement>(
    '<sb-toggle-group type="single" value="a" aria-label="View"><sb-toggle value="a">A</sb-toggle></sb-toggle-group>',
    'sb-toggle'
  );
  expect(toggle.getAttribute('aria-checked') ?? toggle.getAttribute('aria-pressed')).toBe('true');

  const form = document.createElement('sb-declarative-form') as DeclarativeFormElement;
  Object.assign(form, {
    commit: () => {},
    fields: [{ kind: 'input', label: 'Title', name: 'title' }],
    initialValues: { title: '' },
    parse: (data: unknown) => ({ data, success: true }),
    readOnly: true,
    submitLabel: 'Save',
  });
  document.body.append(form);
  expect(form.querySelector('sb-input input')).not.toBeNull();
  expect(form.hasCustomState('readonly')).toBe(true);
});
