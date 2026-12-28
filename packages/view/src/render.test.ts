// Coverage for the wrapping `render()` that auto-batches template-bound `@event=` handlers.
import { describe, expect, it, vi } from 'vitest';
import { html, nothing, render as litRender, type TemplateResult } from 'lit-html';
import { cache } from 'lit-html/directives/cache.js';
import { guard } from 'lit-html/directives/guard.js';
import { join } from 'lit-html/directives/join.js';
import { map } from 'lit-html/directives/map.js';
import { batch, effect, signal, type Signal } from './signals.js';
import { processValue, render } from './render.js';

describe('render (auto-batched @event handlers)', () => {
  it('flushes a dependent effect exactly once for two signal.set() calls inside a @click handler', () => {
    const a = signal(0);
    const b = signal(0);
    const effectRuns = vi.fn();
    effect(() => {
      a();
      b();
      effectRuns();
    });
    effectRuns.mockClear();

    const container = document.createElement('div');
    render(
      html`<button
        @click=${() => {
          a.set(1);
          b.set(1);
        }}
      >
        go
      </button>`,
      container
    );

    container.querySelector('button')?.click();
    expect(effectRuns).toHaveBeenCalledTimes(1);
    expect(a()).toBe(1);
    expect(b()).toBe(1);
  });

  it('lets reads-after-writes inside the handler observe the just-written values', () => {
    const count = signal(0);
    const seenAfterWrite: number[] = [];

    const container = document.createElement('div');
    render(
      html`<button
        @click=${() => {
          count.set(count() + 1);
          seenAfterWrite.push(count());
          count.set(count() + 1);
          seenAfterWrite.push(count());
        }}
      >
        go
      </button>`,
      container
    );

    container.querySelector('button')?.click();
    expect(seenAfterWrite).toEqual([1, 2]);
    expect(count()).toBe(2);
  });

  it('leaves a manually-attached addEventListener handler unaffected (still two separate flushes)', () => {
    const a = signal(0);
    const b = signal(0);
    const effectRuns = vi.fn();
    effect(() => {
      a();
      b();
      effectRuns();
    });
    effectRuns.mockClear();

    const button = document.createElement('button');
    document.body.append(button);
    button.addEventListener('click', () => {
      a.set(1);
      b.set(1);
    });

    button.click();
    expect(effectRuns).toHaveBeenCalledTimes(2);
    button.remove();
  });

  it('still works with a nested explicit batch() inside the auto-batched handler (depth-counter unaffected)', () => {
    const a = signal(0);
    const b = signal(0);
    const c = signal(0);
    const effectRuns = vi.fn();
    effect(() => {
      a();
      b();
      c();
      effectRuns();
    });
    effectRuns.mockClear();

    const container = document.createElement('div');
    render(
      html`<button
        @click=${() => {
          batch(() => {
            a.set(1);
            b.set(1);
          });
          c.set(1);
        }}
      >
        go
      </button>`,
      container
    );

    container.querySelector('button')?.click();
    expect(effectRuns).toHaveBeenCalledTimes(1);
    expect(a()).toBe(1);
    expect(b()).toBe(1);
    expect(c()).toBe(1);
  });

  it('auto-batches @event handlers inside a mapped sub-template (items.map(item => html`...`))', () => {
    const a = signal(0);
    const b = signal(0);
    const effectRuns = vi.fn();
    effect(() => {
      a();
      b();
      effectRuns();
    });
    effectRuns.mockClear();

    const items = [1, 2, 3];
    const container = document.createElement('div');
    render(
      html`<ul>
        ${items.map(
          (item) =>
            html`<li
              @click=${() => {
                a.set(item);
                b.set(item);
              }}
            >
              ${item}
            </li>`
        )}
      </ul>`,
      container
    );

    const secondItem = container.querySelectorAll('li')[1];
    secondItem?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(effectRuns).toHaveBeenCalledTimes(1);
    expect(a()).toBe(2);
    expect(b()).toBe(2);
  });

  it('does not mutate the original TemplateResult object', () => {
    const fn = (): void => {};
    const template = html`<button @click=${fn}>go</button>`;
    const originalValues = template.values;
    const originalFirstValue = template.values[0];

    const container = document.createElement('div');
    render(template, container);

    expect(template.values).toBe(originalValues);
    expect(template.values[0]).toBe(originalFirstValue);
    expect(template.values[0]).toBe(fn);
  });

  it('passes through non-function values at an @event= position unwrapped (e.g. `nothing`)', () => {
    const container = document.createElement('div');
    expect(() => render(html`<button @click=${nothing}>go</button>`, container)).not.toThrow();
    // No listener was attached for `nothing` — clicking must not throw and must not be observable
    // as a call to any handler (there is none).
    expect(() => container.querySelector('button')?.click()).not.toThrow();
  });

  it('passes through an existing {handleEvent} object at an @event= position unwrapped, still firing it', () => {
    const seen: Event[] = [];
    const listenerObject = { handleEvent: (event: Event) => void seen.push(event) };
    const container = document.createElement('div');
    render(html`<button @click=${listenerObject}>go</button>`, container);
    container.querySelector('button')?.click();
    expect(seen).toHaveLength(1);
  });

  it('calls the handler with `event.currentTarget` as `this` when no render `host` option is given', () => {
    let observedThis: unknown;
    function handler(this: unknown): void {
      observedThis = this;
    }
    const container = document.createElement('div');
    render(html`<button @click=${handler}>go</button>`, container);
    const button = container.querySelector('button');
    button?.click();
    expect(observedThis).toBe(button);
  });

  it('calls the handler with the render `host` option as `this`, matching lit-html semantics', () => {
    let observedThis: unknown;
    function handler(this: unknown): void {
      observedThis = this;
    }
    const host = { name: 'my-host' };
    const container = document.createElement('div');
    render(html`<button @click=${handler}>go</button>`, container, { host });
    container.querySelector('button')?.click();
    expect(observedThis).toBe(host);
  });

  it('memoizes the wrapper for the same handler reference so lit-html never removes+re-adds the DOM listener across re-renders', () => {
    const handler = (): void => {};
    const container = document.createElement('div');
    render(html`<button @click=${handler}>go</button>`, container);
    const button = container.querySelector('button');
    expect(button).not.toBeNull();
    if (!button) throw new Error('button not rendered');

    const addSpy = vi.spyOn(button, 'addEventListener');
    const removeSpy = vi.spyOn(button, 'removeEventListener');

    // Re-render with the same handler reference — lit-html's own dirty-check should treat the
    // committed listener as unchanged.
    render(html`<button @click=${handler}>go</button>`, container);
    render(html`<button @click=${handler}>go</button>`, container);

    expect(addSpy).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();
  });

  it('memoizes the wrapper per (fn, host) pair — same host across re-renders never removes+re-adds the listener, and a different host still fires with the correct `this`', () => {
    const handler = function (this: unknown): void {
      observedThis = this;
    };
    let observedThis: unknown;
    const hostA = { name: 'host-a' };
    const hostB = { name: 'host-b' };

    const container = document.createElement('div');
    render(html`<button @click=${handler}>go</button>`, container, { host: hostA });
    const button = container.querySelector('button');
    expect(button).not.toBeNull();
    if (!button) throw new Error('button not rendered');

    const addSpy = vi.spyOn(button, 'addEventListener');
    const removeSpy = vi.spyOn(button, 'removeEventListener');

    // Re-render with the same (fn, host) pair — lit-html's own dirty-check should treat the
    // committed listener as unchanged, exactly like the no-host memoization test above.
    render(html`<button @click=${handler}>go</button>`, container, { host: hostA });
    render(html`<button @click=${handler}>go</button>`, container, { host: hostA });
    expect(addSpy).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();

    button.click();
    expect(observedThis).toBe(hostA);

    // A different host gets its own wrapper — the handler still fires, bound to the new host, not
    // to whatever wrapper was cached for hostA.
    render(html`<button @click=${handler}>go</button>`, container, { host: hostB });
    container.querySelector('button')?.click();
    expect(observedThis).toBe(hostB);

    // The no-host path is still memoized as its own stable slot, independent of the host-keyed
    // entries exercised above.
    const noHostContainer = document.createElement('div');
    render(html`<button @click=${handler}>go</button>`, noHostContainer);
    const noHostButton = noHostContainer.querySelector('button');
    expect(noHostButton).not.toBeNull();
    if (!noHostButton) throw new Error('button not rendered');
    const noHostAddSpy = vi.spyOn(noHostButton, 'addEventListener');
    const noHostRemoveSpy = vi.spyOn(noHostButton, 'removeEventListener');
    render(html`<button @click=${handler}>go</button>`, noHostContainer);
    expect(noHostAddSpy).not.toHaveBeenCalled();
    expect(noHostRemoveSpy).not.toHaveBeenCalled();
  });

  // Object hosts (e.g. a pooled/transient custom element rendering a stable, shared module-level
  // handler — list rows, repeatedly-opened overlays) must be held weakly by the wrapper cache, so a
  // host that is not referenced elsewhere becomes collectible. This is not observable via a
  // deterministic assertion without `--expose-gc`; skip cleanly when gc isn't exposed rather than
  // asserting nothing or flaking under normal `vitest run`.
  it.skipIf(typeof globalThis.gc !== 'function')(
    'lets a transient host rendered with a shared handler become garbage-collectible (requires --expose-gc)',
    async () => {
      const sharedHandler = (): void => {};
      const registry = new FinalizationRegistry(() => {
        collected = true;
      });
      let collected = false;

      (function renderTransientHost(): void {
        const host = { name: 'transient-host' };
        const container = document.createElement('div');
        render(html`<button @click=${sharedHandler}>go</button>`, container, { host });
        registry.register(host, 'transient-host');
        // `host`, `container` go out of scope at the end of this IIFE — nothing else in the test
        // holds a reference to `host` after this point.
      })();

      const gc = globalThis.gc;
      expect(typeof gc).toBe('function');
      for (let attempt = 0; attempt < 10 && !collected; attempt++) {
        gc?.();
        // FinalizationRegistry callbacks run as a microtask/macrotask after collection, not
        // synchronously inside gc() — give the event loop a turn.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      expect(collected).toBe(true);
    }
  );

  it("produces the same DOM output as lit-html's own render for non-event bindings", () => {
    const container = document.createElement('div');
    render(html`<div class="foo" .title=${'bar'}>${'hello'}</div>`, container);
    const div = container.querySelector('div');
    expect(div?.className).toBe('foo');
    expect(div?.title).toBe('bar');
    // Whitespace-normalized: a reflow of this template's surrounding line can move the
    // `${'hello'}` binding onto its own line, and the resulting indentation is a real text node —
    // an exact `.toBe(...)` would then fail on a formatting-only change.
    expect(div?.textContent?.replaceAll(/\s+/g, ' ').trim()).toBe('hello');
  });
});

describe('render() handler cache with inline handlers (#91)', () => {
  // A row list that writes `@click=${() => pick(i)}` passes a new function every render. A cache
  // keyed by function first allocated a `WeakMap` per function; keyed by host first, the host's one
  // inner map takes every function, so a re-render over the same host constructs none.
  it('constructs no WeakMap for fresh inline handlers on a host that has rendered before', () => {
    const host = { name: 'list' };
    const container = document.createElement('div');
    const picked: number[] = [];
    const view = (): TemplateResult =>
      html`${Array.from({ length: 50 }, (_, i) => html`<button @click=${() => picked.push(i)}>x</button>`)}`;
    render(view(), container, { host });

    const RealWeakMap = globalThis.WeakMap;
    let constructed = 0;
    class CountingWeakMap<K extends WeakKey, V> extends RealWeakMap<K, V> {
      public constructor(entries?: readonly (readonly [K, V])[] | null) {
        super(entries);
        constructed += 1;
      }
    }
    globalThis.WeakMap = CountingWeakMap as unknown as WeakMapConstructor;
    try {
      render(view(), container, { host });
      render(view(), container, { host });
    } finally {
      globalThis.WeakMap = RealWeakMap;
    }
    expect(constructed).toBe(0);

    // The handlers still run, with the batch wrapper, and each remembers its own row.
    container.querySelectorAll('button')[7]?.click();
    expect(picked).toEqual([7]);
  });

  it('keeps the per-host wrappers apart for one shared handler', () => {
    const seen: unknown[] = [];
    const shared = function (this: unknown): void {
      seen.push(this);
    };
    const hostA = { name: 'a' };
    const hostB = { name: 'b' };
    const containerA = document.createElement('div');
    const containerB = document.createElement('div');
    render(html`<button @click=${shared}>go</button>`, containerA, { host: hostA });
    render(html`<button @click=${shared}>go</button>`, containerB, { host: hostB });
    containerA.querySelector('button')?.click();
    containerB.querySelector('button')?.click();
    expect(seen).toEqual([hostA, hostB]);
  });
});

describe('render() lazy mapping and directive arguments', () => {
  it('does not allocate a mapped values array per nested TemplateResult', () => {
    const inner = html`<i>${'a'}</i>`;
    const mapSpy = vi.spyOn(inner.values as unknown as unknown[], 'map');
    const c = document.createElement('div');
    render(html`<p>${inner}</p>`, c);
    expect(mapSpy).not.toHaveBeenCalled();
  });

  it('wraps a handler inside a lit directive (cache) argument in batch()', () => {
    const a = signal(0);
    const b = signal(0);
    let runs = 0;
    effect(() => {
      a.get();
      b.get();
      runs++;
    });
    const c = document.createElement('div');
    document.body.append(c);
    render(
      html`${cache(
        html`<button
          @click=${() => {
            a.set(1);
            b.set(1);
          }}
        >
          x
        </button>`
      )}`,
      c
    );
    runs = 0;
    c.querySelector('button')!.click();
    expect(runs).toBe(1);
    c.remove();
  });
});

describe('render() batches handlers a lit-html generator yields during the commit', () => {
  /** Two signals one effect reads: `runs` counts how often a handler that writes both re-ran it. */
  function twoSignalEffect(): { a: Signal<number>; b: Signal<number>; runs: () => number } {
    const a = signal(0);
    const b = signal(0);
    let runs = 0;
    effect(() => {
      a.get();
      b.get();
      runs++;
    });
    return { a, b, runs: () => runs };
  }

  it("batches a handler bound inside lit-html's map()", () => {
    const { a, b, runs } = twoSignalEffect();
    const c = document.createElement('div');
    document.body.append(c);
    render(
      html`<ul>
        ${map(
          [1, 2],
          (n) =>
            html`<li
              @click=${() => {
                a.set(n);
                b.set(n);
              }}
            >
              ${n}
            </li>`
        )}
      </ul>`,
      c
    );
    const before = runs();

    c.querySelectorAll('li')[1]?.click();

    expect(runs() - before).toBe(1);
    expect([a.peek(), b.peek()]).toEqual([2, 2]);
  });

  it("batches a handler bound inside lit-html's join() with a function joiner", () => {
    const { a, b, runs } = twoSignalEffect();
    const c = document.createElement('div');
    document.body.append(c);
    render(
      html`<p>
        ${join(
          ['x', 'y'],
          () =>
            html`<button
              @click=${() => {
                a.set(1);
                b.set(1);
              }}
            >
              sep
            </button>`
        )}
      </p>`,
      c
    );
    const before = runs();

    c.querySelector('button')?.click();

    expect(runs() - before).toBe(1);
  });

  it('batches a handler in a template a generator yields inside a nested array', () => {
    const { a, b, runs } = twoSignalEffect();
    const c = document.createElement('div');
    document.body.append(c);
    function* rows(): Generator<unknown> {
      yield [
        html`<button
          @click=${() => {
            a.set(1);
            b.set(1);
          }}
        >
          go
        </button>`,
      ];
    }
    render(html`<div>${rows()}</div>`, c);
    const before = runs();

    c.querySelector('button')?.click();

    expect(runs() - before).toBe(1);
  });

  it('keeps a generator lazy: the walk pulls nothing, the commit pulls each item once', () => {
    let pulled = 0;
    function* items(): Generator<string> {
      for (const text of ['a', 'b']) {
        pulled++;
        yield text;
      }
    }
    const walked = processValue(items(), undefined);
    expect(pulled).toBe(0);

    const c = document.createElement('div');
    render(html`<p>${items()}</p>`, c);
    expect(pulled).toBe(2);
    expect(c.textContent).toBe('ab');
    expect([...(walked as Iterable<string>)]).toEqual(['a', 'b']);
  });

  it('renders a re-iterable collection like any other, again and again', () => {
    const collection = new Set(['a', 'b']);
    const c = document.createElement('div');
    for (let i = 0; i < 2; i++) {
      render(html`<p>${collection}|${'str'}</p>`, c);
      expect(c.textContent).toBe('ab|str');
    }
  });
});

describe('render() a value that contains itself (#859)', () => {
  /** A tuple-encoded tree with a back reference. */
  function cyclic(): unknown[] {
    const rows: unknown[] = ['x'];
    rows.push([rows]);
    return rows;
  }

  it('passes it to a property as lit-html does', () => {
    const rows = cyclic();
    const template = html`<div .data=${rows}></div>`;
    const theirs = document.createElement('div');
    litRender(template, theirs);
    const ours = document.createElement('div');
    render(template, ours);
    const data = (root: HTMLElement): unknown =>
      (root.firstElementChild as HTMLElement & { data?: unknown }).data;
    expect(data(theirs)).toBe(rows);
    expect(data(ours)).toBe(rows);
  });

  it('passes it to a directive as an argument', () => {
    const rows = cyclic();
    const container = document.createElement('div');
    render(html`<p>${guard(rows, () => 'seen')}</p>`, container);
    expect(container.textContent).toBe('seen');
  });
});
