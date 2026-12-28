/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, defineElement, effect, signal, tag, type Dispose } from '@statebloom/view';
import { installStatebloomDevtools } from './install.js';
import { resetRuntimeProfilers } from './install.test.support.js';
import { SignalGraphPanelElement } from './SignalGraphPanelElement.js';

const PANEL_TAG = tag('signal-graph-panel');
// Registered by `installStatebloomDevtools()` at call time; mounted directly here.
defineElement(PANEL_TAG, SignalGraphPanelElement);

const disposers: Dispose[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 11, 4, 12, 0, 0));
});

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.replaceChildren();
  resetRuntimeProfilers();
  vi.useRealTimers();
});

function mountPanel(): SignalGraphPanelElement {
  const el = document.createElement(PANEL_TAG) as SignalGraphPanelElement;
  document.body.append(el);
  el.open();
  return el;
}

const byId = (el: HTMLElement, testid: string): HTMLElement | null =>
  el.querySelector<HTMLElement>(`[data-testid="${testid}"]`);

/** The whitespace-normalized text of `testid`, so the assertions do not depend on template reflow. */
const text = (el: HTMLElement, testid: string): string =>
  (byId(el, testid)?.textContent ?? '').replaceAll(/\s+/g, ' ').trim();

const labels = (el: HTMLElement, testid: string): string[] =>
  [...(byId(el, testid)?.querySelectorAll('li button') ?? [])].map((b) =>
    (b.textContent ?? '').trim()
  );

/** A named count -> doubled -> logger graph, with the effect kept alive. */
function smallGraph(prefix: string) {
  const count = signal(1, { name: `${prefix}.count` });
  const doubled = computed(() => count() * 2, { name: `${prefix}.doubled` });
  disposers.push(effect(() => void doubled(), { name: `${prefix}.logger` }));
  return { count, doubled };
}

describe('SignalGraphPanelElement', () => {
  it('shows what a computed read, what reads it, and its last change', () => {
    const { doubled } = smallGraph('g1');
    const el = mountPanel();
    expect(el.select(doubled)).toBe(true);

    expect(text(el, 'dev.signalGraph.node')).toBe('g1.doubled computed');
    expect(text(el, 'dev.signalGraph.value')).toBe('2');
    expect(labels(el, 'dev.signalGraph.sources')).toEqual(['g1.count']);
    expect(labels(el, 'dev.signalGraph.dependents')).toEqual(['g1.logger']);
    // Evaluated once, at creation: the first change recorded for the computed.
    const time = byId(el, 'dev.signalGraph.lastChange')?.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe('2026-12-04T12:00:00.000Z');
    expect(text(el, 'dev.signalGraph.lastChange')).toContain('to 2 (change 1)');
  });

  it('shows a signal with no sources and no recorded change', () => {
    const { count } = smallGraph('g2');
    const el = mountPanel();
    el.select(count);
    expect(text(el, 'dev.signalGraph.value')).toBe('1');
    expect(text(el, 'dev.signalGraph.lastChange')).toBe('none recorded since it was created');
    expect(el.textContent).toContain('Reads nothing: a signal has no sources.');
    expect(labels(el, 'dev.signalGraph.dependents')).toEqual(['g2.doubled']);
  });

  it('updates value, last change and time after a write', async () => {
    const { count, doubled } = smallGraph('g3');
    const el = mountPanel();
    el.select(doubled);

    vi.setSystemTime(Date.UTC(2026, 11, 4, 12, 30, 0));
    count.set(21);
    await Promise.resolve(); // the panel renders in the microtask after the write

    expect(text(el, 'dev.signalGraph.value')).toBe('42');
    const time = byId(el, 'dev.signalGraph.lastChange')?.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe('2026-12-04T12:30:00.000Z');
    expect(text(el, 'dev.signalGraph.lastChange')).toContain('to 42 (change 2)');
  });

  it('picks up a source swap and a new dependent on refresh', () => {
    const useA = signal(true, { name: 'g4.useA' });
    const a = signal('a', { name: 'g4.a' });
    const b = signal('b', { name: 'g4.b' });
    const pick = computed(() => (useA() ? a() : b()), { name: 'g4.pick' });
    disposers.push(effect(() => void pick()));
    const el = mountPanel();
    el.select(pick);
    expect(labels(el, 'dev.signalGraph.sources')).toEqual(['g4.useA', 'g4.a']);

    useA.set(false);
    disposers.push(effect(() => void pick(), { name: 'g4.second' }));
    byId(el, 'dev.signalGraph.refresh')?.click();

    expect(labels(el, 'dev.signalGraph.sources')).toEqual(['g4.useA', 'g4.b']);
    expect(labels(el, 'dev.signalGraph.dependents')).toContain('g4.second');
  });

  it('follows a source or dependent button to that node', () => {
    const { doubled } = smallGraph('g5');
    const el = mountPanel();
    el.select(doubled);
    byId(el, 'dev.signalGraph.sources')?.querySelector('button')?.click();
    expect(text(el, 'dev.signalGraph.node')).toBe('g5.count signal');
    byId(el, 'dev.signalGraph.dependents')?.querySelector('button')?.click();
    expect(text(el, 'dev.signalGraph.node')).toBe('g5.doubled computed');
  });

  it('lists named nodes in the picker and selects the chosen one', () => {
    const { count } = smallGraph('g6');
    const el = mountPanel();
    const picker = byId(el, 'dev.signalGraph.picker') as HTMLSelectElement;
    const options = [...picker.options].map((o) =>
      (o.textContent ?? '').replaceAll(/\s+/g, ' ').trim()
    );
    expect(options).toEqual(
      expect.arrayContaining(['g6.count (signal)', 'g6.doubled (computed)', 'g6.logger (effect)'])
    );
    expect(text(el, 'dev.signalGraph.empty')).toContain('Select a signal, computed or effect');

    const countOption = [...picker.options].find((o) => o.textContent?.includes('g6.count'));
    picker.value = countOption!.value;
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    expect(text(el, 'dev.signalGraph.node')).toBe('g6.count signal');
    expect(el.select(count)).toBe(true);
  });

  it('shows an effect with sources and no value, and an unnamed node by its label', () => {
    const base = signal(1, { name: 'g7.base' });
    const stop = effect(() => void base(), { name: 'g7.effect' });
    disposers.push(stop);
    const el = mountPanel();
    el.select(stop);
    expect(byId(el, 'dev.signalGraph.value')).toBeNull();
    expect(labels(el, 'dev.signalGraph.sources')).toEqual(['g7.base']);
    expect(el.textContent).toContain('Nothing reads an effect.');

    const anon = computed(() => base() + 1);
    disposers.push(effect(() => void anon()));
    el.select(base);
    expect(
      labels(el, 'dev.signalGraph.dependents').some((l) => /^\(unnamed computed #\d+\)$/.test(l))
    ).toBe(true);
  });

  it('rejects a handle that is not a tracked node and keeps the current selection', () => {
    const { count } = smallGraph('g8');
    const el = mountPanel();
    el.select(count);
    expect(el.select(() => 1)).toBe(false);
    expect(text(el, 'dev.signalGraph.node')).toBe('g8.count signal');
  });

  it('renders nothing while closed and stops following changes after close', async () => {
    const { count } = smallGraph('g9');
    const el = mountPanel();
    el.select(count);
    el.close();
    expect(el.childElementCount).toBe(0);
    count.set(2);
    await Promise.resolve();
    expect(el.childElementCount).toBe(0);
    el.open();
    expect(text(el, 'dev.signalGraph.value')).toBe('2');
  });

  it('formats values it cannot serialise without throwing', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const holder = signal<unknown>(circular, { name: 'g10.holder' });
    const el = mountPanel();
    el.select(holder);
    expect(text(el, 'dev.signalGraph.value')).toBe('‹unserializable›');
    holder.set('x'.repeat(500));
    return Promise.resolve().then(() => {
      expect(text(el, 'dev.signalGraph.value').endsWith('…')).toBe(true);
    });
  });
});

describe('installStatebloomDevtools signal graph', () => {
  it('mounts the signal-graph panel by default and honours tools.signalGraph=false', () => {
    const teardown = installStatebloomDevtools({ tools: { inspector: false, renderHud: false } });
    expect(document.body.querySelector(PANEL_TAG)).toBeInstanceOf(SignalGraphPanelElement);
    teardown();
    expect(document.body.querySelector(PANEL_TAG)).toBeNull();

    installStatebloomDevtools({ tools: { signalGraph: false } })();
    const off = installStatebloomDevtools({ tools: { signalGraph: false } });
    expect(document.body.querySelector(PANEL_TAG)).toBeNull();
    off();
  });
});

describe('SignalGraphPanelElement node picker', () => {
  const picker = (el: HTMLElement): HTMLSelectElement =>
    byId(el, 'dev.signalGraph.picker') as HTMLSelectElement;
  const picked = (el: HTMLElement): string =>
    (picker(el).selectedOptions[0]?.textContent ?? '').trim();
  const choose = (el: HTMLElement, label: string): void => {
    const select = picker(el);
    select.value = [...select.options].find((o) => o.textContent?.includes(label))!.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const follow = (el: HTMLElement, list: 'sources' | 'dependents'): void => {
    byId(el, `dev.signalGraph.${list}`)!.querySelector('button')!.click();
  };

  it('stays on the shown node after a choice, list navigation and select()', () => {
    const { count } = smallGraph('g20');
    const el = mountPanel();
    expect(picked(el)).toBe('Select a node…');
    choose(el, 'g20.doubled');
    follow(el, 'sources');
    expect(picked(el)).toBe('g20.count (signal)');
    follow(el, 'dependents');
    expect(picked(el)).toBe('g20.doubled (computed)');
    el.select(count);
    expect(picked(el)).toBe('g20.count (signal)');
  });

  it('stays on the shown node when a node listed before it is disposed', () => {
    const stopFirst = effect(() => {}, { name: 'g21.first' });
    disposers.push(stopFirst);
    const { doubled } = smallGraph('g21');
    const el = mountPanel();
    choose(el, 'g21.doubled');
    stopFirst();
    el.select(doubled);
    expect(picked(el)).toBe('g21.doubled (computed)');
  });
});
