/** @vitest-environment jsdom */
// The four panels listen on `window` independently, so on any keyboard layout one shortcut must match
// one panel only. The `code` and `key` pairs are those of the named layouts.
import { afterEach, beforeEach, expect, it } from 'vitest';
import { defineElement, tag } from '@statebloom/view';
import { InspectorElement } from './InspectorElement.js';
import { RenderHudElement } from './RenderHudElement.js';
import { SignalGraphPanelElement } from './SignalGraphPanelElement.js';
import { TimeTravelPanelElement } from './TimeTravelPanelElement.js';

const PANELS = {
  inspector: InspectorElement,
  'render-hud': RenderHudElement,
  'signal-graph-panel': SignalGraphPanelElement,
  'time-travel-panel': TimeTravelPanelElement,
};
type Panel = keyof typeof PANELS;

const mounted = new Map<Panel, HTMLElement>();
beforeEach(() => {
  for (const [name, constructor] of Object.entries(PANELS)) {
    defineElement(tag(name), constructor);
    const el = document.createElement(tag(name));
    document.body.append(el);
    mounted.set(name as Panel, el);
  }
});
afterEach(() => {
  for (const el of mounted.values()) el.remove();
  mounted.clear();
});

const openPanels = (): Panel[] =>
  [...mounted].flatMap(([name, el]) => (el.childElementCount > 0 ? [name] : []));

it.each<[layout: string, code: string, key: string, panel: Panel]>([
  ['QWERTY', 'KeyI', 'I', 'inspector'],
  ['QWERTY', 'KeyP', 'P', 'render-hud'],
  ['QWERTY', 'KeyT', 'T', 'time-travel-panel'],
  ['QWERTY', 'KeyG', 'G', 'signal-graph-panel'],
  ['QWERTY with Caps Lock', 'KeyI', 'i', 'inspector'],
  ['Dvorak', 'KeyG', 'I', 'inspector'],
  ['Dvorak', 'KeyR', 'P', 'render-hud'],
  ['Dvorak', 'KeyK', 'T', 'time-travel-panel'],
  ['Dvorak', 'KeyU', 'G', 'signal-graph-panel'],
  ['Colemak', 'KeyL', 'I', 'inspector'],
  ['Colemak', 'KeyR', 'P', 'render-hud'],
  ['Colemak', 'KeyF', 'T', 'time-travel-panel'],
  ['Colemak', 'KeyT', 'G', 'signal-graph-panel'],
  // Option turns the letter into another character.
  ['QWERTY on macOS', 'KeyI', 'ˆ', 'inspector'],
  ['QWERTY on macOS', 'KeyP', '∏', 'render-hud'],
  ['QWERTY on macOS', 'KeyT', 'ˇ', 'time-travel-panel'],
  ['QWERTY on macOS', 'KeyG', '˝', 'signal-graph-panel'],
  ['Russian', 'KeyI', 'Ш', 'inspector'],
])('%s: Alt+Shift with %s, which types %s, toggles only the %s', (_layout, code, key, panel) => {
  const press = () =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, cancelable: true, code, key, shiftKey: true })
    );
  expect(openPanels()).toEqual([]);
  press();
  expect(openPanels()).toEqual([panel]);
  press();
  expect(openPanels()).toEqual([]);
});

it.each([
  ['KeyI', 'C'],
  ['KeyP', 'L'],
  ['KeyT', 'Y'],
])('Dvorak: Alt+Shift with %s, which types %s, toggles nothing', (code, key) => {
  window.dispatchEvent(new KeyboardEvent('keydown', { altKey: true, code, key, shiftKey: true }));
  expect(openPanels()).toEqual([]);
});
