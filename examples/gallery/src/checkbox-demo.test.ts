// @vitest-environment happy-dom
// The checkbox demo "Required, with an error message": the docs show it, so it must be the pattern to
// copy. The error has to reach a screen reader user, whose focus stays on the button (WCAG 4.1.3).
import { render } from '@statebloom/view/view';
import { afterEach, expect, it } from 'vitest';
import { section } from './sections/checkbox.js';

// happy-dom has no `attachInternals`; what goes through it (the form value) is not tested here.
HTMLElement.prototype.attachInternals = () =>
  ({ setFormValue() {}, setValidity() {}, states: new Set() }) as unknown as ElementInternals;

afterEach(() => document.body.replaceChildren());

it('ties the error to the required checkbox and announces it', () => {
  render(section.render(), document.body);
  const named = (text: string) =>
    [...document.querySelectorAll('[role="checkbox"]')].find((box) =>
      document
        .getElementById(box.getAttribute('aria-labelledby') ?? '')
        ?.textContent?.includes(text)
    );
  const box = named('I accept the terms');
  expect(box?.getAttribute('aria-required')).toBe('true');
  expect(box?.hasAttribute('aria-invalid')).toBe(false);

  [...document.querySelectorAll('button')]
    .find((button) => button.textContent?.trim() === 'Continue')
    ?.click();

  const failed = named('I accept the terms');
  expect(failed?.getAttribute('aria-invalid')).toBe('true');
  const error = document.getElementById(failed?.getAttribute('aria-describedby') ?? '');
  expect(error?.textContent).toContain('Accept the terms to continue.');
  expect(error?.getAttribute('role')).toBe('alert');
});
