// The id a control's `aria-describedby` holds for the error a visible alert shows. The description is a
// hidden copy of the text, since VoiceOver leaves out one that is an alert or holds one (#454).
import { expect } from 'vitest';

export function descriptionIdOf(alert: Element | null): string {
  const description = alert?.previousElementSibling;
  expect(alert?.id).toBe('');
  expect(description).toHaveProperty('hidden', true);
  expect(description?.closest('[role="alert"]')).toBeNull();
  expect(description?.textContent.trim()).toBe(alert?.textContent.trim());
  expect(description?.id).toBeTruthy();
  return description?.id ?? '';
}
