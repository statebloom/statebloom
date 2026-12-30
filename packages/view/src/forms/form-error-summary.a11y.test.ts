// a11y coverage for the form-level error summary primitive, in field.a11y.test.ts's
// render-into-container style. Covers: role="alert" + tabindex="-1" (the focus target + live-region
// announce mechanism), each entry rendering as a focus-to-field `<a href="#id">` link, the
// empty-errors → `nothing` case, and that multiple concurrent errors all render as one list, not just
// the first.
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from '../render.js';
import { formErrorSummary } from './form-error-summary.js';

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

describe('formErrorSummary — empty state', () => {
  it('renders nothing when errors is empty', () => {
    const el = mount(formErrorSummary({ errors: [] }));
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent?.trim()).toBe('');
  });
});

describe('formErrorSummary — container semantics', () => {
  it('renders role="alert" and tabindex="-1" so a submit handler can focus it', () => {
    const el = mount(
      formErrorSummary({
        errors: [{ fieldId: 'f-title', label: 'Title', message: 'Title is required' }],
        id: 'my-form-errors',
      })
    );
    const alertEl = el.querySelector('[role="alert"]')!;
    expect(alertEl).not.toBeNull();
    expect(alertEl.getAttribute('tabindex')).toBe('-1');
    expect(alertEl.id).toBe('my-form-errors');
  });

  it('renders the (overridable) neutral, non-coercive default title', () => {
    const el = mount(
      formErrorSummary({
        errors: [{ fieldId: 'f-title', label: 'Title', message: 'Title is required' }],
      })
    );
    expect(el.textContent).toContain('Please review the following');
  });

  it('honors a caller-supplied heading', () => {
    const el = mount(
      formErrorSummary({
        errors: [{ fieldId: 'f-title', label: 'Title', message: 'Title is required' }],
        heading: 'Some fields need attention',
      })
    );
    expect(el.textContent).toContain('Some fields need attention');
    expect(el.textContent).not.toContain('Please review the following');
  });
});

describe('formErrorSummary — focus-to-field links', () => {
  it('renders each error as an <a href="#fieldId"> containing the label and message', () => {
    const el = mount(
      formErrorSummary({
        errors: [{ fieldId: 'f-title', label: 'Title', message: 'Title is required' }],
      })
    );
    const link = el.querySelector<HTMLAnchorElement>('a')!;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe('#f-title');
    expect(link.textContent).toContain('Title');
    expect(link.textContent).toContain('Title is required');
  });

  it.each([
    { found: true, what: 'moves focus to the field' },
    { found: false, what: 'stays on the page when the field is not there' },
  ])('an activated entry $what, also under a <base href>', async ({ found }) => {
    const base = document.createElement('base');
    base.href = '/elsewhere/';
    const el = mount(
      formErrorSummary({
        errors: [{ fieldId: 'f-title', label: 'Title', message: 'Title is required' }],
      })
    );
    const input = document.createElement('input');
    if (found) input.id = 'f-title';
    el.append(input);
    const { href } = location;
    document.head.append(base);
    // Runs after the entry's own handler: a navigation it left to the browser would leave this page.
    let prevented = false;
    document.addEventListener(
      'click',
      (event) => {
        prevented = event.defaultPrevented;
        event.preventDefault();
      },
      { once: true }
    );
    const link = el.querySelector('a')!;
    link.focus();
    await userEvent.keyboard('{Enter}');
    base.remove();

    expect(prevented).toBe(true);
    expect(location.href).toBe(href);
    expect(document.activeElement).toBe(found ? input : link);
  });

  // Multiple concurrent field errors render, not just the first.
  it('renders EVERY error when multiple fields are invalid at once', () => {
    const el = mount(
      formErrorSummary({
        errors: [
          { fieldId: 'f-title', label: 'Title', message: 'Title is required' },
          { fieldId: 'f-owner', label: 'Owner', message: 'Owner is required' },
          { fieldId: 'f-due', label: 'Due date', message: 'Due date must be in the future' },
        ],
      })
    );
    const links = [...el.querySelectorAll<HTMLAnchorElement>('a')];
    expect(links).toHaveLength(3);
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#f-title',
      '#f-owner',
      '#f-due',
    ]);
    expect(links[0]?.textContent).toContain('Title is required');
    expect(links[1]?.textContent).toContain('Owner is required');
    expect(links[2]?.textContent).toContain('Due date must be in the future');
  });

  it('appends the caller-supplied class after the primitive default', () => {
    const el = mount(
      formErrorSummary({
        class: 'my-extra-class',
        errors: [{ fieldId: 'f-title', label: 'Title', message: 'Title is required' }],
      })
    );
    const alertEl = el.querySelector('[role="alert"]')!;
    expect(alertEl.className).toContain('my-extra-class');
  });
});
