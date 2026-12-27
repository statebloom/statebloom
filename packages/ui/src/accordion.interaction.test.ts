// Documented interactions of the accordion, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineAccordion } from '@statebloom/view/primitives';
import { between, tab } from './tab.test.support.js';

beforeAll(() => defineAccordion());
afterEach(() => document.body.replaceChildren());

function mount(): HTMLElement[] {
  const item = (value: string, attrs = ''): string =>
    `<sb-accordion-item value="${value}" ${attrs}><h4><sb-accordion-trigger>${value}</sb-accordion-trigger></h4><sb-accordion-panel>${value} body</sb-accordion-panel></sb-accordion-item>`;
  document.body.innerHTML = `<sb-accordion type="single" collapsible>${item('one')}${item('two')}${item('three')}</sb-accordion>`;
  return [...document.querySelectorAll<HTMLElement>('sb-accordion-trigger')];
}

const expanded = (trigger: HTMLElement): string | null => trigger.getAttribute('aria-expanded');

describe('accordion with real input', () => {
  it('a click opens and closes a section', async () => {
    const [first] = mount();
    await userEvent.click(first!);
    expect(expanded(first!)).toBe('true');
    await userEvent.click(first!);
    expect(expanded(first!)).toBe('false');
  });

  it('Enter and Space toggle the focused section', async () => {
    const [first] = mount();
    first!.focus();
    await userEvent.keyboard('{Enter}');
    expect(expanded(first!)).toBe('true');
    await userEvent.keyboard(' ');
    expect(expanded(first!)).toBe('false');
  });

  it('arrows wrap between headings and Home and End jump to the ends', async () => {
    const [first, second, third] = mount();
    first!.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(second);
    await userEvent.keyboard('{End}');
    expect(document.activeElement).toBe(third);
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(first);
    await userEvent.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(third);
    await userEvent.keyboard('{Home}');
    expect(document.activeElement).toBe(first);
  });

  it('each heading is a tab stop for Tab and Shift+Tab', async () => {
    const [first, second, third] = mount();
    const { after, before } = between(document.querySelector('sb-accordion')!);
    before.focus();
    for (const stop of [first, second, third, after]) {
      await tab();
      expect(document.activeElement).toBe(stop);
    }
    await tab({ shift: true });
    expect(document.activeElement).toBe(third);
  });
});
