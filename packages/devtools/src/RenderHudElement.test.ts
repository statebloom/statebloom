/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computed, defineElement, effect, signal, tag, type Dispose } from '@statebloom/view';
import { recordRender, resetRenderStats } from '@statebloom/view/dev';
import { resetPropagationStats } from '@statebloom/view/signals';
import { RenderHudElement } from './RenderHudElement.js';

const RENDER_HUD_TAG = tag('render-hud');
// Registered by `installStatebloomDevtools()` at call time; mounted directly here.
defineElement(RENDER_HUD_TAG, RenderHudElement);

function mount(): RenderHudElement {
  const el = document.createElement(RENDER_HUD_TAG) as RenderHudElement;
  document.body.append(el);
  return el;
}

function altShiftP(): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: 'P', code: 'KeyP', altKey: true, shiftKey: true });
}

/**
 * The rendered text of `selector`, whitespace-normalized.
 *
 * Asserting on raw `textContent` makes a test hostage to how oxfmt reflows the lit template that
 * produced the markup; see the same helper in `InspectorElement.a11y.test.ts`. Kept local rather
 * than shared/exported for the same reason: this is test-internal, and a `@statebloom/testing`
 * export would be a StateBloom public-surface change for no gain over a
 * one-line local helper.
 */
function textOf(el: Element, selector: string): string | undefined {
  const node = el.querySelector(selector);
  return node === null ? undefined : (node.textContent ?? '').replaceAll(/\s+/g, ' ').trim();
}

const disposers: Dispose[] = [];

/** Input-latency options with a manual clock and a manual "next paint", so a test decides when the
 *  frame lands. */
function manualFrames() {
  let clock = 1000;
  const paints: Array<() => void> = [];
  return {
    at: (t: number) => (clock = t),
    options: {
      now: () => clock,
      nextPaint: (done: () => void) => paints.push(done),
    },
    paint: () => {
      for (const done of paints.splice(0)) done();
    },
  };
}

function keydownAt(timeStamp: number): void {
  const event = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA' });
  Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  document.body.dispatchEvent(event);
}

describe('RenderHudElement', () => {
  beforeEach(() => {
    resetRenderStats();
    resetPropagationStats();
  });
  afterEach(() => {
    document.body.querySelectorAll(RENDER_HUD_TAG).forEach((el) => el.remove());
    for (const dispose of disposers.splice(0)) dispose();
    resetRenderStats();
    resetPropagationStats();
  });

  it('shows what caused the last render of each host', () => {
    recordRender('list', 1, [
      { kind: 'signal', name: 'query' },
      { createdAt: '/src/list.ts:7', kind: 'signal' },
    ]);
    recordRender('row', 1, [{ kind: 'input', name: 'item' }]);
    recordRender('page', 1, [{ kind: 'context', name: 'theme' }]);
    recordRender('board', 1, [{ kind: 'request' }]);
    recordRender('menu', 1, [{ kind: 'connect' }]);
    const el = mount();
    el.open();
    const shown = ['list', 'row', 'page', 'board', 'menu'].map((host) =>
      textOf(el, `[data-host="${host}"] [data-field="cause"]`)
    );
    expect(shown).toEqual([
      'signal query, signal at /src/list.ts:7',
      'input item',
      'context theme',
      'requestUpdate()',
      'connected',
    ]);
  });

  it('is closed on mount and toggles open on the ⌥⇧P hotkey', () => {
    const el = mount();
    expect(el.querySelector('[data-testid="dev.renderHud"]')).toBeNull();

    window.dispatchEvent(altShiftP());
    expect(el.querySelector('[data-testid="dev.renderHud"]')).not.toBeNull();

    window.dispatchEvent(altShiftP());
    expect(el.querySelector('[data-testid="dev.renderHud"]')).toBeNull();
  });

  it('renders per-host name, render count and frame time when open', () => {
    recordRender('projectBoard', 4);
    recordRender('projectBoard', 8);
    const el = mount();
    el.open();

    const row = el.querySelector('[data-host="projectBoard"]');
    expect(row).not.toBeNull();
    const text = row!.textContent ?? '';
    expect(text).toContain('projectBoard');
    expect(text).toContain('2'); // render count
    expect(text).toContain('8'); // last frame time (ms)
  });

  it('is a labelled region (a11y)', () => {
    const el = mount();
    el.open();
    const region = el.querySelector('[data-testid="dev.renderHud"]');
    expect(region).toHaveAttribute('role', 'region');
    expect(region).toHaveAttribute('aria-label');
  });

  it('live-updates while open as new renders are recorded', async () => {
    const el = mount();
    el.open();
    expect(el.querySelector('[data-host="taskDetail"]')).toBeNull();

    recordRender('taskDetail', 3);
    await Promise.resolve();
    expect(el.querySelector('[data-host="taskDetail"]')).not.toBeNull();
  });

  it('surfaces its `label` in the accessible name and visible title, when set', () => {
    const el = mount();
    el.label = 'Root B';
    el.open();

    const region = el.querySelector('[data-testid="dev.renderHud"]');
    expect(region).toHaveAttribute('aria-label', 'Render profiler — Root B');
    expect(textOf(el, '.sb-render-hud__title')).toBe('Render HUD — Root B');
  });

  it('uses the unlabelled accessible name and title when no `label` is set', () => {
    const el = mount();
    el.open();

    const region = el.querySelector('[data-testid="dev.renderHud"]');
    expect(region).toHaveAttribute('aria-label', 'Render profiler');
    expect(textOf(el, '.sb-render-hud__title')).toBe('Render HUD');
  });

  it('stops subscribing after close', () => {
    const el = mount();
    el.open();
    el.close();

    recordRender('late', 1);
    // Closed: nothing rendered, and reopening reflects the latest snapshot fresh.
    expect(el.querySelector('[data-host="late"]')).toBeNull();
    el.open();
    expect(el.querySelector('[data-host="late"]')).not.toBeNull();
  });

  it('resumes watching after reconnect while open', async () => {
    const el = mount();
    el.open();
    recordRender('before', 1);

    el.remove();
    document.body.append(el);
    recordRender('after', 2);
    await Promise.resolve();
    expect(el.querySelector('[data-host="after"]')).not.toBeNull();
  });

  it('holds no subscription while reconnected closed', () => {
    const el = mount();
    el.remove();
    document.body.append(el);

    recordRender('closedReconnect', 1);
    expect(el.querySelector('[data-testid="dev.renderHud"]')).toBeNull();
    el.open();
    expect(el.querySelector('[data-host="closedReconnect"]')).not.toBeNull();
  });

  it('reconnecting twice shows each render once', async () => {
    const el = mount();
    el.open();
    el.remove();
    document.body.append(el);
    el.remove();
    document.body.append(el);

    recordRender('twice', 5);
    await Promise.resolve();
    const row = el.querySelector('[data-host="twice"]');
    expect(row).not.toBeNull();
    expect(row!.textContent).toContain('1');
    expect(el.querySelectorAll('[data-host="twice"]')).toHaveLength(1);
  });
  describe('latency and propagation measures', () => {
    it('shows input-to-paint latency from the event to the next paint', () => {
      const frames = manualFrames();
      const el = mount();
      el.inputLatencyOptions = frames.options;
      el.open();
      expect(textOf(el, '[data-measure="input-to-paint"]')).toContain(
        'No keypress or pointer press'
      );

      frames.at(1030);
      keydownAt(1000); // waited 30ms behind other work before its handler ran
      frames.at(1060);
      frames.paint();

      expect(textOf(el, '[data-measure="input-to-paint"] [data-field="last"]')).toBe('last 60ms');
      expect(textOf(el, '[data-measure="input-to-paint"] [data-field="max"]')).toBe('max 60ms');
      expect(textOf(el, '[data-measure="input-to-paint"] [data-field="count"]')).toBe('1 sampled');
    });

    it('shows signals recomputed, effects run and time for a synthetic heavy graph', async () => {
      const source = signal(0);
      const mids = Array.from({ length: 150 }, (_, i) => computed(() => source() + i));
      const leaves = mids.map((mid) => computed(() => mid() * 2));
      disposers.push(
        effect(() => {
          for (const leaf of leaves) leaf();
        })
      );
      await Promise.resolve();
      resetPropagationStats(); // drop the turn that built the graph

      const el = mount();
      el.open();
      expect(textOf(el, '[data-measure="signal-propagation"]')).toContain('No signal activity yet');

      source.set(1);
      await Promise.resolve();

      const last = '[data-measure="signal-propagation"]';
      expect(textOf(el, `${last} [data-field="computeds"]`)).toBe('300 recomputed');
      expect(textOf(el, `${last} [data-field="effects"]`)).toBe('1 effects');
      expect(textOf(el, `${last} [data-field="ms"]`)).toMatch(/^\d+(\.\d)?ms$/);
      expect(textOf(el, '[data-measure="signal-propagation-worst"] [data-field="computeds"]')).toBe(
        '300 recomputed'
      );
    });

    it('keeps the measures inside the labelled region and leads with them', () => {
      recordRender('projectBoard', 4);
      const el = mount();
      el.open();

      const region = el.querySelector('[data-testid="dev.renderHud"]');
      expect(region).toHaveAttribute('role', 'region');
      expect(region?.querySelector('dl [data-measure="input-to-paint"]')).not.toBeNull();
      // The measures precede the per-host table.
      const measures = el.querySelector('.sb-render-hud__measures');
      const table = el.querySelector('.sb-render-hud__table');
      expect(
        measures!.compareDocumentPosition(table!) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it('holds no input listener while closed and starts fresh on reopen', () => {
      const frames = manualFrames();
      const el = mount();
      el.inputLatencyOptions = frames.options;
      el.open();
      frames.at(1010);
      keydownAt(1000);
      frames.paint();
      expect(textOf(el, '[data-measure="input-to-paint"] [data-field="count"]')).toBe('1 sampled');

      el.close();
      keydownAt(1020);
      frames.paint();
      el.open();
      expect(textOf(el, '[data-measure="input-to-paint"]')).toContain(
        'No keypress or pointer press'
      );
    });
  });
});
