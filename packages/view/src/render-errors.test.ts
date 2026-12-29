// A `defineView` element contains what its `template()` or `state()` throws (ADR-0045 §6, SB107): the write
// returns, the element shows its fallback, and the console and `onRenderError()` hear of it.
import { batch, defineView, effect, html, onRenderError, signal, type Signal } from './index.js';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { computed } from './signals.js';
import { capture } from './diagnostics.js';

let handled: Array<readonly [unknown, HTMLElement]>;
let diagnostics: ReturnType<typeof capture>;

beforeEach(() => {
  handled = [];
  diagnostics = capture();
  const stop = onRenderError((error, element) => handled.push([error, element]));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => {
    stop();
    diagnostics.stop();
    vi.restoreAllMocks();
  });
});

/** Append without `mount()`, which throws what the element contains. */
function append<E extends HTMLElement>(el: E): E {
  onTestFinished(() => el.remove());
  document.body.append(el);
  return el;
}

/** A row whose template reads `title` of its input, with a fallback. */
function defineRow(options: { schedule?: (flush: () => void) => void } = {}) {
  return defineView({
    tag: statebloomFreshTag('sb-test-row'),
    properties: { row: { title: 'one' } as { title: string } | null },
    ...options,
    state: () => ({}),
    template: (_state, { row }) => html`<b>${row()!.title}</b>`,
    fallback: (_error, { row }) => html`<i>No row${row() === null ? '' : '?'}</i>`,
  });
}

describe('a template that throws on a later render', () => {
  it('lets the write return, runs the other effects of it, and shows the fallback until it can render', () => {
    const Row = defineRow();
    const row = signal<{ title: string } | null>({ title: 'one' });
    const Bound = defineView({
      tag: statebloomFreshTag('sb-test-bound'),
      state: () => ({}),
      template: () => html`<b>${row()!.title}</b>`,
      fallback: () => html`<i>Not available</i>`,
    });
    const first = append(new Bound());
    const seen: Array<string | undefined> = [];
    onTestFinished(effect(() => void seen.push(row()?.title)));
    const last = append(new Bound());
    expect(new Row().row).toEqual({ title: 'one' });

    expect(() => row.set(null)).not.toThrow();
    expect([first.innerText, last.innerText]).toEqual(['Not available', 'Not available']);
    expect(seen).toEqual(['one', undefined]);

    row.set({ title: 'two' });
    expect([first.innerText, last.innerText]).toEqual(['two', 'two']);
  });

  it('reports the code, the tag and the error to the console and the handler', () => {
    const el = append(new (defineRow())());
    el.row = null;
    expect(handled).toEqual([[expect.any(TypeError), el]]);
    expect(diagnostics.events).toMatchObject([
      { code: 'SB107', nodeName: el.localName, severity: 'error' },
    ]);
    const [message, error] = vi.mocked(console.error).mock.calls[0]!;
    expect(message).toMatch(/^\[SB107\] <sb-test-row-.*fallback.*#render-error-contained/);
    expect(error).toBe(handled[0]![0]);
  });

  it('contains the error of a computed that the template reads, also when its other sources did not change', () => {
    const n = signal(1);
    const half = computed(() => {
      if (n() % 2 === 0) throw new Error('even');
      return 'odd';
    });
    const View = defineView({
      tag: statebloomFreshTag('sb-test-computed'),
      state: () => ({}),
      template: () => html`<b>${half()}</b>`,
      fallback: (error) => html`<i>${(error as Error).message}</i>`,
    });
    const el = append(new View());
    expect(() => n.set(2)).not.toThrow();
    expect(el.innerText).toBe('even');
    n.set(3);
    expect(el.innerText).toBe('odd');
  });

  it('renders nothing without a fallback, and nothing when the fallback throws, which is reported too', () => {
    const broken = signal(false);
    const template = () => {
      if (broken()) throw new Error('template');
      return html`<b>ok</b>`;
    };
    const Plain = defineView({
      tag: statebloomFreshTag('sb-test-plain'),
      state: () => ({}),
      template,
    });
    const Bad = defineView({
      tag: statebloomFreshTag('sb-test-bad'),
      state: () => ({}),
      template,
      fallback: () => {
        throw new Error('fallback');
      },
    });
    const plain = append(new Plain());
    const bad = append(new Bad());
    broken.set(true);
    expect([plain.textContent, bad.textContent]).toEqual(['', '']);
    expect(handled.map(([error, el]) => [(error as Error).message, el])).toEqual([
      ['template', plain],
      ['template', bad],
      ['fallback', bad],
    ]);
    broken.set(false);
    expect([plain.textContent, bad.textContent]).toEqual(['ok', 'ok']);
  });

  it('does not let a handler that throws stop the write', async () => {
    const reported: unknown[] = [];
    const listen = (event: ErrorEvent): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
      reported.push(event.error);
    };
    window.addEventListener('error', listen, true);
    onTestFinished(() => window.removeEventListener('error', listen, true));
    onTestFinished(
      onRenderError(() => {
        throw new Error('handler');
      })
    );
    const el = append(new (defineRow())());
    expect(() => (el.row = null)).not.toThrow();
    expect(el.innerText).toBe('No row');
    await new Promise((resolve) => setTimeout(resolve));
    expect(reported).toMatchObject([{ message: 'handler' }]);
  });
});

describe('with an injected scheduler', () => {
  it('shows the fallback and not the update that was still waiting for its commit', () => {
    const flushes: Array<() => void> = [];
    const el = append(new (defineRow({ schedule: (flush) => flushes.push(flush) }))());
    flushes.shift()!();
    el.row = { title: 'two' };
    el.row = null;
    flushes.shift()!();
    expect(el.innerText).toBe('No row');
    el.row = { title: 'three' };
    flushes.shift()!();
    expect(el.innerText).toBe('three');
  });
});

describe('the first render and state()', () => {
  it('follow the same rule on the first render', () => {
    const el = new (defineRow())();
    el.row = null;
    append(el);
    expect(el.innerText).toBe('No row');
    expect(handled).toHaveLength(1);
    el.row = { title: 'two' };
    expect(el.innerText).toBe('two');
  });

  it('contain a state() that throws, and run it again when an input changes', () => {
    let runs = 0;
    const Card = defineView({
      tag: statebloomFreshTag('sb-test-card'),
      properties: { row: null as { title: string } | null },
      state: ({ row }) => {
        runs += 1;
        return { title: row.peek()!.title };
      },
      template: ({ title }, { content }) => html`<b>${title}</b>${content}`,
      fallback: (_error, { content }) => html`<i>Not available</i>${content}`,
    });
    const el = new Card();
    el.append('!');
    append(el);
    expect(el.innerText).toBe('Not available!');
    expect(handled).toHaveLength(1);

    el.row = { title: 'one' };
    expect(el.innerText).toBe('one!');
    el.row = { title: 'two' };
    expect(runs).toBe(2);
  });

  it('leave the children of an element without a fallback on the page when state() throws', () => {
    const View = defineView({
      tag: statebloomFreshTag('sb-test-children'),
      state: () => {
        throw new Error('blocked');
      },
      template: () => html`<b>never</b>`,
    });
    const el = new View();
    el.append('From the server');
    append(el);
    expect(el.textContent).toBe('From the server');
    expect(handled).toHaveLength(1);
  });

  it('stop waiting for an input when the element is removed', () => {
    let runs = 0;
    const View = defineView({
      tag: statebloomFreshTag('sb-test-removed'),
      props: { size: 0 },
      state: () => {
        runs += 1;
        throw new Error('blocked');
      },
      template: () => html`<b>never</b>`,
    });
    const el = append(new View());
    el.remove();
    el.size = 1;
    expect(runs).toBe(1);
  });
});

describe('mount() of @statebloom/testing', () => {
  afterEach(cleanup);

  it('throws what a mounted element contained, at once or at the cleanup', () => {
    const Row = defineRow();
    const broken = new Row();
    broken.row = null;
    expect(() => mountElement(broken)).toThrow(TypeError);
    cleanup();

    const inner = new Row();
    const host = mountElement(document.createElement('div')).el;
    host.append(inner);
    inner.row = null;
    expect(() => cleanup()).toThrow(TypeError);
    expect(() => cleanup()).not.toThrow();
  });
});

describe('a batch of writes', () => {
  it('reaches every row while the template of one throws', () => {
    const rows = [1, 2, 3].map((id) => signal<{ title: string } | null>({ title: `${id}` }));
    const define = (row: Signal<{ title: string } | null>) =>
      defineView({
        tag: statebloomFreshTag('sb-test-synced'),
        state: () => ({}),
        template: () => html`<b>${row()!.title}</b>`,
        fallback: () => html`<i>?</i>`,
      });
    const elements = rows.map((row) => append(new (define(row))()));
    batch(() => {
      rows[0]!.set({ title: 'a' });
      rows[1]!.set(null);
      rows[2]!.set({ title: 'c' });
    });
    expect(elements.map((el) => el.innerText)).toEqual(['a', '?', 'c']);
  });
});
