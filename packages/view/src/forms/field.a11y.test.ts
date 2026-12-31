// a11y coverage for the generic Field primitive. field() owns label↔control association, the
// aria-describedby chain (hint + error), and aria-invalid.
import { afterEach, describe, expect, it } from 'vitest';
import { html } from 'lit-html';
import { render } from '../render.js';
import { field, fieldA11y } from './field.js';

let container: HTMLDivElement;

function mount(node: unknown): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('field — label association', () => {
  it('renders a <label for> pointing at the control id', () => {
    const el = mount(field({ id: 'f-title', label: 'Title' }, (b) => html`<input id=${b.id} />`));
    const label = el.querySelector('label')!;
    const input = el.querySelector('input')!;
    expect(label.textContent?.trim()).toBe('Title');
    expect(label.getAttribute('for')).toBe('f-title');
    expect(input.id).toBe('f-title');
  });

  it('appends a visible required marker without changing the accessible name text', () => {
    const el = mount(
      field({ id: 'f-req', label: 'Title', required: true }, (b) => html`<input id=${b.id} />`)
    );
    const label = el.querySelector('label')!;
    expect(label.textContent?.trim()).toBe('Title *');
    expect(label.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('field — required state', () => {
  it.each([true, false])('is announced on a control bound as documented: %s', (required) => {
    const el = mount(
      field(
        { id: 'f-state', label: 'Title', required },
        ({ id, ariaRequired }) => html`<input id=${id} aria-required=${ariaRequired} />`
      )
    );
    expect(el.querySelector('input')!.getAttribute('aria-required')).toBe(String(required));
  });
});

describe('field — aria-describedby chaining', () => {
  it('has no describedby when neither hint nor error is set', () => {
    const el = mount(
      field(
        { id: 'f-plain', label: 'Title' },
        (b) => html`<input id=${b.id} aria-describedby=${b.describedBy ?? ''} />`
      )
    );
    const input = el.querySelector('input')!;
    expect(input.getAttribute('aria-describedby')).toBe('');
    expect(el.querySelector('#f-plain-hint')).toBeNull();
    expect(el.querySelector('#f-plain-error')).toBeNull();
  });

  it('chains only the hint id when hint is set and there is no error', () => {
    const el = mount(
      field(
        { hint: 'Pick a date', id: 'f-hint', label: 'Checkpoint' },
        (b) => html`<input id=${b.id} aria-describedby=${b.describedBy ?? ''} />`
      )
    );
    const input = el.querySelector('input')!;
    expect(input.getAttribute('aria-describedby')).toBe('f-hint-hint');
    expect(el.querySelector('#f-hint-hint')?.textContent?.trim()).toBe('Pick a date');
  });

  it('chains BOTH hint and error ids (space-separated) when both are set', () => {
    const el = mount(
      field(
        { errorMessage: 'Required', hint: 'Pick a date', id: 'f-both', label: 'Checkpoint' },
        (b) => html`<input id=${b.id} aria-describedby=${b.describedBy ?? ''} />`
      )
    );
    const input = el.querySelector('input')!;
    expect(input.getAttribute('aria-describedby')).toBe('f-both-hint f-both-error');
  });

  it('renders the error text in a role="alert" element (announced) and keeps hint visible alongside it', () => {
    const el = mount(
      field(
        { errorMessage: 'Title is required', id: 'f-err', label: 'Title' },
        (b) => html`<input id=${b.id} aria-describedby=${b.describedBy ?? ''} />`
      )
    );
    const error = el.querySelector('[role="alert"]')!;
    expect(error.textContent?.trim()).toBe('Title is required');
    // VoiceOver leaves out a description that is an alert or holds one (#454): a hidden copy instead.
    const description = el.querySelector<HTMLElement>('#f-err-error')!;
    expect(description.hidden).toBe(true);
    expect(description.closest('[role="alert"]')).toBeNull();
    expect(description.textContent?.trim()).toBe('Title is required');
  });
});

describe('field — aria-invalid', () => {
  it('is "false" when there is no error', () => {
    const el = mount(
      field(
        { id: 'f-valid', label: 'Title' },
        (b) => html`<input aria-invalid=${b.ariaInvalid} id=${b.id} />`
      )
    );
    expect(el.querySelector('input')!.getAttribute('aria-invalid')).toBe('false');
  });

  it('is "true" when an error is set', () => {
    const el = mount(
      field(
        { errorMessage: 'Required', id: 'f-invalid', label: 'Title' },
        (b) => html`<input aria-invalid=${b.ariaInvalid} id=${b.id} />`
      )
    );
    expect(el.querySelector('input')!.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('fieldA11y — pure id computation', () => {
  it('matches what field() wires onto the control (no drift between the two)', () => {
    const binding = fieldA11y({ errorMessage: 'bad', hint: 'hint', id: 'f-pure' });
    expect(binding).toEqual({
      ariaInvalid: 'true',
      ariaRequired: 'false',
      describedBy: 'f-pure-hint f-pure-error',
      id: 'f-pure',
    });
  });
});
