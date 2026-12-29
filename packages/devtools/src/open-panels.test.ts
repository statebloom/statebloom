/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { defineElement, tag } from '@statebloom/view';
import { InspectorElement } from './inspector.js';
import { RenderHudElement } from './render-hud.js';
import { SignalGraphPanelElement } from './signal-graph-panel.js';

defineElement(tag('inspector'), InspectorElement);
defineElement(tag('signal-graph-panel'), SignalGraphPanelElement);
defineElement(tag('render-hud'), RenderHudElement);

function mount<T extends HTMLElement>(name: string): T {
  const el = document.createElement(tag(name)) as T;
  document.body.append(el);
  return el;
}

function escape(target: EventTarget = document.body, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

const isOpen = (el: HTMLElement): boolean => el.querySelector('[role="dialog"]') !== null;

afterEach(() => {
  document.body.replaceChildren();
});

describe('Escape across open devtools panels', () => {
  it('closes only the topmost (last opened) panel per Escape', () => {
    const inspector = mount<InspectorElement>('inspector');
    const graph = mount<SignalGraphPanelElement>('signal-graph-panel');
    inspector.open();
    graph.open();

    escape();
    expect(isOpen(graph)).toBe(false);
    expect(isOpen(inspector)).toBe(true);

    escape();
    expect(isOpen(inspector)).toBe(false);
  });

  it('reopening a panel makes it the topmost again', () => {
    const inspector = mount<InspectorElement>('inspector');
    const graph = mount<SignalGraphPanelElement>('signal-graph-panel');
    inspector.open();
    graph.open();
    inspector.close();
    inspector.open();

    escape();
    expect(isOpen(inspector)).toBe(false);
    expect(isOpen(graph)).toBe(true);
  });

  it('ignores an Escape another handler already used', () => {
    const graph = mount<SignalGraphPanelElement>('signal-graph-panel');
    graph.open();
    const claimed = (event: Event): void => event.preventDefault();
    document.body.addEventListener('keydown', claimed);
    escape();
    document.body.removeEventListener('keydown', claimed);
    expect(isOpen(graph)).toBe(true);
  });

  it('stops listening once every panel is closed', () => {
    const graph = mount<SignalGraphPanelElement>('signal-graph-panel');
    graph.open();
    graph.close();
    graph.open();
    graph.close();
    // Nothing is open: an Escape reaches no panel and a later open still closes on one Escape.
    escape();
    graph.open();
    escape();
    expect(isOpen(graph)).toBe(false);
  });

  it('does not let a disconnected open panel swallow the Escape meant for the next one', () => {
    const inspector = mount<InspectorElement>('inspector');
    const graph = mount<SignalGraphPanelElement>('signal-graph-panel');
    inspector.open();
    graph.open();
    graph.remove();

    escape();
    expect(isOpen(inspector)).toBe(false);
  });

  it('resumes Escape handling when an open panel is moved within the document', () => {
    const graph = mount<SignalGraphPanelElement>('signal-graph-panel');
    graph.open();
    const holder = document.createElement('div');
    document.body.append(holder);
    holder.append(graph);

    escape();
    expect(isOpen(graph)).toBe(false);
  });

  it('leaves the render HUD alone: it is an indicator that never takes focus', () => {
    const hud = mount<RenderHudElement>('render-hud');
    hud.open();
    escape();
    expect(hud.querySelector('[data-testid="dev.renderHud"]')).not.toBeNull();
    expect(hud.querySelector('[data-testid="dev.renderHud"]')).toHaveAttribute('tabindex', '0');
  });
});
