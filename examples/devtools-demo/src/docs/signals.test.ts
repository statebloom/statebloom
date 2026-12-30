// @vitest-environment happy-dom
// What the Signals page says each of its samples (./signals.ts) does.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  batchedWrites,
  derived,
  FilterPanel,
  followsOneSignal,
  pricesOncePerFrame,
  readAndWrite,
  ticker,
  writesRunEffectsInOrder,
} from './signals.js';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('the Signals page samples', () => {
  it('reads with a call or peek and writes from the current value', () => {
    expect(readAndWrite()()).toBe(1);
  });

  it('runs a subscribed effect once per write, before set() returns', () => {
    const seen: number[] = [];
    const stop = writesRunEffectsInOrder((value) => seen.push(value));
    expect(seen).toEqual([0, 1, 2]);
    stop();
  });

  it('runs it once for the writes inside batch()', () => {
    const seen: number[] = [];
    const stop = batchedWrites((value) => seen.push(value));
    expect(seen).toEqual([3, 30]);
    stop();
  });

  it('runs it once per frame for messages written through a frame writer', async () => {
    const seen: number[] = [];
    const source = new EventTarget();
    const { stop, trades } = pricesOncePerFrame((value) => seen.push(value), source);
    for (const data of [3, 4, 5]) source.dispatchEvent(new MessageEvent('message', { data }));
    expect(seen).toEqual([0]);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(seen).toEqual([0, 5]);
    expect(trades()).toBe(3);
    stop();
  });

  it('computes a computed on the read after a write, not on the write', () => {
    let runs = 0;
    const { quantity, total } = derived(() => {
      runs += 1;
    });
    expect(runs).toBe(2);
    quantity.set(5);
    expect(runs).toBe(2);
    expect(total()).toBe(100);
    expect(runs).toBe(3);
  });

  it('clears the interval the effect started when the effect is stopped', () => {
    const set = vi.spyOn(globalThis, 'setInterval');
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const seconds = ticker();
    expect(set).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledWith(set.mock.results[0]?.value);
    expect(seconds()).toBe(0);
  });

  it('follows only the signal read outside untrack()', () => {
    const seen: Array<[string, number]> = [];
    const { limit, query, stop } = followsOneSignal((text, max) => seen.push([text, max]));
    limit.set(50);
    expect(seen).toEqual([['', 20]]);
    query.set('ada');
    expect(seen).toEqual([
      ['', 20],
      ['ada', 50],
    ]);
    stop();
  });

  it('keeps one signal per key of fromObject, each updating its own binding', () => {
    expect(customElements.get('docs-filter-panel')).toBe(FilterPanel);
    const el = document.createElement('docs-filter-panel');
    document.body.append(el);
    const button = el.querySelector('button')!;
    expect(button.textContent).toContain('Sort A to Z');
    button.click();
    expect(el.querySelector('button')?.textContent).toContain('Sort Z to A');

    const input = el.querySelector('input')!;
    input.value = 'ada';
    input.dispatchEvent(new Event('input'));
    expect(el.querySelector('input')?.value).toBe('ada');
    expect(el.querySelector('button')?.textContent).toContain('Sort Z to A');
  });
});
