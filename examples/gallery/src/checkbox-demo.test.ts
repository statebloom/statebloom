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

it('ties the error to the required checkbox and announces it', async () => {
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
  await box?.closest('sb-checkbox')?.updateComplete;

  const failed = named('I accept the terms');
  expect(failed?.getAttribute('aria-invalid')).toBe('true');
  const description = document.getElementById(failed?.getAttribute('aria-describedby') ?? '');
  expect(description?.textContent).toContain('Accept the terms to continue.');
  // VoiceOver leaves out a description that is an alert, so the visible alert is a second element.
  expect(description?.closest('[role="alert"]')).toBeNull();
  const alerts = [...document.querySelectorAll('[role="alert"]')].map((alert) =>
    alert.textContent?.trim()
  );
  expect(alerts).toEqual(['Accept the terms to continue.']);
});
