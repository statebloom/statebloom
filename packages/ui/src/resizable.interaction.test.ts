// Documented interactions of the resizable split pane, driven with real input in each engine.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineResizable } from '@statebloom/view/primitives';
import { between, tab } from './tab.test.support.js';

beforeAll(() => defineResizable());
afterEach(() => document.body.replaceChildren());

function mount(orientation = 'vertical') {
  document.body.innerHTML = `<sb-resizable aria-label="Panes" orientation="${orientation}" value="30" min="20" max="70" step="5" style="display:flex;width:400px;height:200px">
    <div data-resizable-pane>Left</div>
    <div data-resizable-gutter><div data-resizable-handle style="width:12px;height:100px"></div>
      <button type="button" data-resizable-step="decrease">-</button>
      <button type="button" data-resizable-step="increase">+</button></div>
    <div data-resizable-pane>Right</div>
  </sb-resizable>`;
  const handle = document.querySelector<HTMLElement>('[data-resizable-handle]')!;
  return {
    handle,
    now: (): number => Number(handle.getAttribute('aria-valuenow')),
  };
}

describe('resizable with real input', () => {
  it('arrows step, Home and End reach the limits and Enter collapses and restores', async () => {
    const { handle, now } = mount();
    handle.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(now()).toBe(35);
    await userEvent.keyboard('{ArrowLeft}');
    expect(now()).toBe(30);
    await userEvent.keyboard('{End}');
    expect(now()).toBe(70);
    await userEvent.keyboard('{Home}');
    expect(now()).toBe(20);
    await userEvent.keyboard('{ArrowRight}{Enter}');
    expect(now()).toBe(20);
    await userEvent.keyboard('{Enter}');
    expect(now()).toBe(25);
  });

  it('a horizontal separator takes Arrow Down and Arrow Up', async () => {
    const { handle, now } = mount('horizontal');
    handle.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(now()).toBe(35);
    await userEvent.keyboard('{ArrowUp}');
    expect(now()).toBe(30);
  });

  it('the step buttons resize on click', async () => {
    const { now } = mount();
    await userEvent.click(document.querySelector('[data-resizable-step="increase"]')!);
    expect(now()).toBe(35);
    await userEvent.click(document.querySelector('[data-resizable-step="decrease"]')!);
    expect(now()).toBe(30);
  });

  it('dragging the separator with the pointer resizes the panes', async () => {
    const { handle, now } = mount();
    await userEvent.dragAndDrop(handle, document.querySelectorAll('[data-resizable-pane]')[1]!);
    expect(now()).toBeGreaterThan(30);
  });

  it('Tab and Shift+Tab move between the separator and its step buttons', async () => {
    const { handle } = mount();
    const [decrease, increase] = document.querySelectorAll('[data-resizable-step]');
    const { before } = between(document.querySelector('sb-resizable')!);
    before.focus();
    for (const stop of [handle, decrease, increase]) {
      await tab();
      expect(document.activeElement).toBe(stop);
    }
    await tab({ shift: true });
    await tab({ shift: true });
    expect(document.activeElement).toBe(handle);
  });

  it('swaps the horizontal arrows in right-to-left', async () => {
    const { handle, now } = mount();
    document.querySelector('sb-resizable')!.setAttribute('dir', 'rtl');
    handle.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(now()).toBe(35);
    await userEvent.keyboard('{ArrowRight}');
    expect(now()).toBe(30);
  });
});
