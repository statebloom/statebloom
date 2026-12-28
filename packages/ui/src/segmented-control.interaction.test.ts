// Documented interactions of the segmented control, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineToggleGroup } from '@statebloom/view/primitives';
import { between, tab } from './tab.test.support.js';

beforeAll(() => defineToggleGroup());
afterEach(() => document.body.replaceChildren());

function mount() {
  document.body.innerHTML = `<sb-toggle-group aria-label="Range" type="single">
    <sb-toggle value="day">Day</sb-toggle><sb-toggle value="week">Week</sb-toggle><sb-toggle value="month">Month</sb-toggle>
  </sb-toggle-group>`;
  return [...document.querySelectorAll<HTMLElement>('sb-toggle')];
}

const pressed = (element: HTMLElement): string | null => element.getAttribute('aria-pressed');

describe('segmented control with real input', () => {
  it('a click presses a segment and a second click clears it', async () => {
    const [, week] = mount();
    await userEvent.click(week!);
    expect(pressed(week!)).toBe('true');
    await userEvent.click(week!);
    expect(pressed(week!)).toBe('false');
  });

  it('arrows wrap and Home and End move focus; Enter and Space press', async () => {
    const [day, week, month] = mount();
    day!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(week);
    expect(pressed(week!)).toBe('false');
    await userEvent.keyboard('{Enter}');
    expect(pressed(week!)).toBe('true');
    await userEvent.keyboard('{End}');
    expect(document.activeElement).toBe(month);
    await userEvent.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(day);
    await userEvent.keyboard(' ');
    expect(pressed(day!)).toBe('true');
    expect(pressed(week!)).toBe('false');
    await userEvent.keyboard('{ArrowLeft}{Home}');
    expect(document.activeElement).toBe(day);
  });

  it('the strip is one tab stop, entered on the pressed segment', async () => {
    const [, week] = mount();
    const { after, before } = between(document.querySelector('sb-toggle-group')!);
    await userEvent.click(week!);
    before.focus();
    await tab();
    expect(document.activeElement).toBe(week);
    await tab();
    expect(document.activeElement).toBe(after);
    await tab({ shift: true });
    expect(document.activeElement).toBe(week);
  });

  it('swaps the horizontal arrows in right-to-left', async () => {
    const [day, week] = mount();
    document.querySelector('sb-toggle-group')!.setAttribute('dir', 'rtl');
    day!.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(week);
  });

  it('Arrow Down and Arrow Up are left to the page', async () => {
    const [, week] = mount();
    week!.focus();
    const left: string[] = [];
    const record = (event: KeyboardEvent): void => {
      if (!event.defaultPrevented) left.push(event.key);
    };
    document.addEventListener('keydown', record);
    await userEvent.keyboard('{ArrowDown}{ArrowUp}');
    document.removeEventListener('keydown', record);
    expect(left).toEqual(['ArrowDown', 'ArrowUp']);
    expect(document.activeElement).toBe(week);
  });
});
