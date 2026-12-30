/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { computed, defineElement, effect, signal, tag, type Dispose } from '@statebloom/view';
import { SignalGraphPanelElement } from './signal-graph-panel.js';

const PANEL_TAG = tag('signal-graph-panel');
// Registered by `installStatebloomDevtools()` at call time; mounted directly here.
defineElement(PANEL_TAG, SignalGraphPanelElement);

const disposers: Dispose[] = [];

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
});

function mountOpen(label?: string): SignalGraphPanelElement {
  const el = document.createElement(PANEL_TAG) as SignalGraphPanelElement;
  if (label !== undefined) el.label = label;
  document.body.append(el);
  el.open();
  return el;
}

function graph(prefix: string) {
  const count = signal(1, { name: `${prefix}.count` });
  const doubled = computed(() => count() * 2, { name: `${prefix}.doubled` });
  disposers.push(effect(() => void doubled(), { name: `${prefix}.logger` }));
  return { count, doubled };
}

const dialog = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="dialog"]')!;

describe('SignalGraphPanelElement a11y', () => {
  it('is a named dialog that takes focus on open and returns it on close', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const el = mountOpen();
    expect(dialog(el)).toHaveAttribute('aria-label', 'Signal graph');
    expect(dialog(el)).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).toBe(dialog(el));
    el.close();
    expect(document.activeElement).toBe(trigger);
  });

  it('distinguishes two panels by label in the accessible name', () => {
    const el = mountOpen('checkout');
    expect(dialog(el)).toHaveAttribute('aria-label', 'Signal graph — checkout');
  });

  it('closes on Escape', () => {
    const el = mountOpen();
    dialog(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('closes on Escape from anywhere on the page, not only from inside the panel', () => {
    const trigger = document.createElement('button');
    const elsewhere = document.createElement('button');
    document.body.append(trigger, elsewhere);
    trigger.focus();
    const el = mountOpen();
    elsewhere.focus();
    elsewhere.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('makes the scrolling body a named, focusable region', () => {
    const el = mountOpen();
    const body = el.querySelector<HTMLElement>('.sb-signal-graph-panel__body')!;
    expect(body).toHaveAttribute('role', 'region');
    expect(body).toHaveAttribute('aria-label', 'Signal graph details');
    expect(body).toHaveAttribute('tabindex', '0');
  });

  it('toggles with Alt+Shift+G', () => {
    const el = mountOpen();
    el.close();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyG', key: 'G', altKey: true, shiftKey: true })
    );
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyG', key: 'G', altKey: true, shiftKey: true })
    );
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('gives the picker and every control an accessible name, using native focusable controls', () => {
    const { doubled } = graph('a1');
    const el = mountOpen();
    el.select(doubled);

    const picker = el.querySelector<HTMLSelectElement>('select')!;
    expect(picker.closest('label')?.textContent).toContain('Node'); // the label wraps the select
    const refresh = [...el.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Refresh'
    );
    expect(refresh).toHaveAttribute('type', 'button');

    const names = [...el.querySelectorAll('li button')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Inspect a1.count, signal', 'Inspect a1.logger, effect']);
    // Native buttons and a select are in the tab order without a tabindex.
    for (const control of [picker, ...el.querySelectorAll('button')]) {
      expect(control.getAttribute('tabindex')).toBeNull();
    }
  });

  it('labels each list by its visible heading', () => {
    const { doubled } = graph('a2');
    const el = mountOpen();
    el.select(doubled);
    for (const list of el.querySelectorAll('ul')) {
      const heading = document.getElementById(list.getAttribute('aria-labelledby')!);
      expect(heading?.textContent?.trim()).toMatch(/^(Reads|Read by)/);
    }
  });

  it('moves focus to the new node heading when a neighbour button is activated', () => {
    const { doubled } = graph('a3');
    const el = mountOpen();
    el.select(doubled);
    const sourceButton = el.querySelector<HTMLButtonElement>('ul button')!;
    sourceButton.focus();
    sourceButton.click();
    // The in-place re-render reuses the button for another node; focus must not stay on it.
    expect(document.activeElement).toBe(el.querySelector('[data-testid="dev.signalGraph.node"]'));
    expect(document.activeElement).toHaveAttribute('tabindex', '-1');
  });
});
