// `createFrameWriter()` in the three engines: what a view does for many writes, and that no value is
// lost on a page that runs no frame.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { defineView } from './define-view.js';
import { createFrameWriter } from './frame-writer.js';
import { html } from './index.js';
import { effect, signal } from './signals.js';

/** A callback asked for after the writer's runs in the same frame, after it and before the paint. */
const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

/** A frame that never comes, as on a page that was hidden after it asked for one. */
const withholdFrames = () => vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);

const hidePage = () =>
  vi.spyOn(Document.prototype, 'visibilityState', 'get').mockReturnValue('hidden');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const price = signal(0);
let templateRuns = 0;
const PriceView = defineView({
  tag: 'sb-frame-writer-price',
  state: () => undefined,
  template: () => {
    templateRuns += 1;
    return html`<p>${price()}</p>`;
  },
});

describe('createFrameWriter', () => {
  it('evaluates a template once for 100 writes, before the next paint', async () => {
    const view = new PriceView();
    document.body.append(view);
    const frames = createFrameWriter();
    const before = templateRuns;

    for (let i = 1; i <= 100; i++) frames.set(price, i);
    expect(templateRuns).toBe(before);
    await nextFrame();

    expect(templateRuns).toBe(before + 1);
    expect(view.textContent).toBe('100');
  });

  it('writes one value for 10,000 writes to one signal', () => {
    const count = signal(0);
    const own = count.set;
    const written: number[] = [];
    count.set = (value) => {
      written.push(value);
      own(value);
    };
    const frames = createFrameWriter();

    for (let i = 1; i <= 10_000; i++) frames.set(count, i);
    frames.flush();

    expect(written).toEqual([10_000]);
  });

  it.each([
    ['first', 'second'],
    ['second', 'first'],
  ])('keeps the latest of two writers when the %s flushes before the %s', (early, late) => {
    const count = signal(0);
    const own = count.set;
    const writers = { first: createFrameWriter(), second: createFrameWriter() };

    writers.first.set(count, 1);
    writers.second.set(count, 2);
    writers.first.flush();
    writers.first.set(count, 3);
    writers[early as 'first'].flush();
    writers[late as 'first'].flush();

    expect(count()).toBe(3);
    expect(count.set).toBe(own);
  });

  it('hands update the value another writer queued', () => {
    const count = signal(0);
    const first = createFrameWriter();
    const second = createFrameWriter();

    first.update(count, (n) => n + 1);
    second.update(count, (n) => n + 1);
    first.flush();
    second.flush();

    expect(count()).toBe(2);
  });

  it('hands update the queued value', () => {
    const count = signal(5);
    const frames = createFrameWriter();

    frames.update(count, (n) => n + 1);
    frames.update(count, (n) => n + 1);
    expect(count()).toBe(5);
    frames.flush();

    expect(count()).toBe(7);
  });

  it.each([9, 0])('does not overwrite a later direct write of %i', (direct) => {
    const count = signal(0);
    const frames = createFrameWriter();

    frames.set(count, 1);
    count.set(direct);
    frames.flush();

    expect(count()).toBe(direct);
  });

  it('keeps a direct write when two writers queued for one signal', () => {
    const count = signal(0);
    const first = createFrameWriter();
    const second = createFrameWriter();

    first.set(count, 1);
    second.set(count, 2);
    first.flush();
    count.set(3);
    second.flush();

    expect(count()).toBe(3);
  });

  it('writes the last value on a page that is already hidden', async () => {
    hidePage();
    const frame = withholdFrames();
    const count = signal(0);

    createFrameWriter().set(count, 4);

    await expect.poll(() => count()).toBe(4);
    expect(frame).not.toHaveBeenCalled();
  });

  it('writes the last value on a page hidden before its frame', async () => {
    withholdFrames();
    const count = signal(0);
    const frames = createFrameWriter();
    frames.set(count, 4);
    hidePage();

    document.dispatchEvent(new Event('visibilitychange'));
    frames.set(count, 5);

    await expect.poll(() => count()).toBe(5);
  });

  it('writes without requestAnimationFrame', async () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const count = signal(0);

    createFrameWriter().set(count, 4);

    expect(count()).toBe(0);
    await expect.poll(() => count()).toBe(4);
  });

  it('writes what is pending on dispose, and every later write at once', () => {
    const count = signal(0);
    const frames = createFrameWriter();
    frames.set(count, 1);

    frames.dispose();
    expect(count()).toBe(1);
    frames.set(count, 2);
    expect(count()).toBe(2);
    frames.update(count, (n) => n + 1);
    expect(count()).toBe(3);
  });

  it('writes every value when an effect throws', () => {
    const first = signal(0);
    const second = signal(0);
    const stop = effect(() => {
      if (first() === 1) throw new Error('boom');
    });
    const frames = createFrameWriter();
    frames.set(first, 1);
    frames.set(second, 2);

    expect(() => frames.flush()).toThrow('boom');

    expect([first(), second()]).toEqual([1, 2]);
    stop();
  });
});
