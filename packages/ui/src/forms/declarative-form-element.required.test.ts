// `required` on every declarative field kind: a visible marker, hidden from assistive tech, and the
// required state exposed once.
import '../test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  defineDeclarativeForm,
  type DeclarativeField,
  type DeclarativeFormElement,
} from './declarative-form-element.js';
import { configure } from './declarative-form.test.support.js';

beforeAll(() => defineDeclarativeForm());
afterEach(() => document.body.replaceChildren());

const options = [
  { label: 'One', value: 'one' },
  { label: 'Two', value: 'two' },
];

function mount(field: DeclarativeField): DeclarativeFormElement {
  const element = document.createElement('sb-declarative-form') as DeclarativeFormElement;
  configure(element, {
    cancelLabel: 'Cancel',
    fields: [field],
    initialValues: {},
    onFormCancel: vi.fn(),
    commit: vi.fn(),
    parse: (draft) => ({ data: draft, success: true }),
    submitLabel: 'Save',
  });
  document.body.append(element);
  return element;
}

const markers = (element: Element): Element[] => [
  ...element.querySelectorAll('[data-required-marker]'),
];

describe('DeclarativeFormElement required fields', () => {
  const single: readonly DeclarativeField[] = [
    { kind: 'checkbox', label: 'Topic', name: 'topic' },
    { kind: 'input', label: 'Topic', name: 'topic' },
    { kind: 'number', label: 'Topic', name: 'topic' },
    { kind: 'select', label: 'Topic', name: 'topic', options },
    { kind: 'textarea', label: 'Topic', name: 'topic' },
  ];

  it.each(single)('$kind shows the marker and exposes the state on its control', async (field) => {
    const element = mount({ ...field, required: true });
    expect(markers(element)).toHaveLength(1);
    expect(markers(element)[0]).toHaveAttribute('aria-hidden', 'true');
    expect(markers(element)[0]!.closest('label')).toBeVisible();
    // Only the control: the `<sb-input>` around it has the option of the same name.
    const exposed = element.querySelectorAll(
      ':is(input, select, textarea):is([required], [aria-required="true"])'
    );
    expect(exposed).toHaveLength(1);
    expect(exposed[0]!.closest('[name]')).toHaveAttribute('name', 'topic');
    // The accessible name is the label alone, so the state is not read out twice.
    await expect
      .element(page.elementLocator(exposed[0] as HTMLElement))
      .toHaveAccessibleName('Topic');
  });

  it('checkboxes: the group name carries the state, since a group takes no aria-required', () => {
    const field: DeclarativeField = {
      kind: 'checkboxes',
      label: 'Topics',
      name: 'topics',
      options,
      required: true,
    };
    const element = mount(field);
    expect(markers(element)).toHaveLength(1);
    expect(element.querySelector('legend')).toContainElement(markers(element)[0] as HTMLElement);
    expect(
      page.getByRole('group', { name: 'Topics required', exact: true }).query()
    ).not.toBeNull();
    expect(element.querySelector('[required], [aria-required]')).toBeNull();

    element.replaceWith(mount({ ...field, requiredLabel: 'obligatoire' }));
    expect(
      page.getByRole('group', { name: 'Topics obligatoire', exact: true }).query()
    ).not.toBeNull();
  });

  it.each([...single, { kind: 'checkboxes', label: 'Topic', name: 'topic', options } as const])(
    '$kind without `required` shows and exposes nothing',
    (field) => {
      const element = mount(field);
      expect(markers(element)).toHaveLength(0);
      expect(element.querySelector('[required], [aria-required]')).toBeNull();
      expect(element.textContent).not.toContain('required');
    }
  );

  it('an empty required number field is not styled invalid before a submit', async () => {
    const element = mount({ kind: 'number', label: 'Count', name: 'count', required: true });
    const input = element.querySelector('input')!;
    await userEvent.click(input);
    await userEvent.keyboard('1{Backspace}{Tab}');
    expect(input.matches(':user-invalid')).toBe(false);
  });
});
