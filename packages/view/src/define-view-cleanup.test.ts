// defineView component-owned lifecycle cleanup (`host.addDisposer`, and the effects `state()` creates).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import type { DefineViewHost } from './define-view-types.js';
import type { ReactiveControllerHost } from './reactive-controller.js';
import { computed, effect, onCleanup, signal, unowned, type Dispose } from './signals.js';
import { defineView } from './define-view.js';
import { createAsyncResource } from './async-resource.js';
import { render } from './render.js';
import { keyedRepeat } from './template-directives.js';
import {
  applyDefineViewHmrUpdate,
  installDefineViewHmr,
  uninstallDefineViewHmr,
} from './define-view-hmr.js';
import { surfaceReactionErrors } from './reaction-errors.test.support.js';

const freshTag = (): `${string}-${string}` => statebloomFreshTag('sb-test-view');

/** The terminal `addDisposer` teardown runs at the end of the microtask (a DOM move is a
 * synchronous disconnect + reconnect, so it must not be terminal). Let it run. */
const settleTeardown = (): Promise<void> => Promise.resolve();

/**
 * A disposer that throws does so from the teardown microtask, i.e. to the global error handler, not
 * out of `el.remove()`. Capture the queued teardown so a test can run it and assert its throw (a
 * real uncaught microtask error would fail the whole vitest run).
 */
function captureMicrotasks(): { readonly restore: () => void; readonly run: () => void } {
  const queued: Array<() => void> = [];
  vi.stubGlobal('queueMicrotask', (callback: () => void) => {
    queued.push(callback);
  });
  return {
    run: () => {
      for (const callback of queued.splice(0)) callback();
    },
    restore: () => {
      vi.unstubAllGlobals();
    },
  };
}

// Fixtures connect through `mountElement(el, { parent: document.body })` so `cleanup()` removes
// them — see define-view.test.ts's header for why.
afterEach(cleanup);

// Component-owned lifecycle cleanup. `host.addDisposer(dispose)` gives a `state()` factory a place
// to register raw disposables (a `setInterval`, an `AsyncResource.dispose`) without a one-off
// `ReactiveController`. Ownership-interval semantics (see the comment on
// `DefinedView.addDisposer` in define-view-element.ts): registered work is scoped to the element's
// overall lifetime, not each connect/disconnect cycle. It runs once the element has been removed and
// not reconnected by the end of that microtask (a move is not a removal), and that is terminal (a
// later reconnect does not get it back).
describe('defineView — component-owned lifecycle cleanup', () => {
  it('runs a registered disposer once on disconnect and never again after that', async () => {
    const tag = freshTag();
    let disposed = 0;
    defineView({
      tag,
      state: (_inputs, host) => {
        host.addDisposer(() => {
          disposed += 1;
        });
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(disposed).toBe(0);

    el.remove();
    expect(disposed).toBe(0); // not yet: a move would reconnect within this microtask
    await settleTeardown();
    expect(disposed).toBe(1);

    // A safe no-op under repeated disconnect, never a double-dispose (AC3).
    el.remove();
    await settleTeardown();
    expect(disposed).toBe(1);
  });

  it('tears down an effect() registered via addDisposer, running its returned cleanup', async () => {
    const tag = freshTag();
    const tick = signal(0);
    let cleanups = 0;
    defineView({
      tag,
      state: (_inputs, host) => {
        host.addDisposer(
          effect(() => {
            tick(); // subscribe, so a later write would re-run the effect if it weren't disposed
            return () => {
              cleanups += 1;
            };
          })
        );
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(cleanups).toBe(0);

    el.remove();
    await settleTeardown();
    expect(cleanups).toBe(1); // the effect's own dispose ran its last cleanup

    // The effect is fully disposed: a write triggers no re-run (and so no further cleanup).
    tick.set(1);
    expect(cleanups).toBe(1);
  });

  it('disposes an in-flight AsyncResource on disconnect via a registered disposer', async () => {
    const tag = freshTag();
    const resource = createAsyncResource<number>();
    let capturedSignal: AbortSignal | undefined;
    defineView({
      tag,
      state: (_inputs, host) => {
        host.addDisposer(() => resource.dispose());
        void resource.run(
          (signal) =>
            new Promise<number>(() => {
              capturedSignal = signal; // never resolves — stays in-flight until disposed
            })
        );
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(resource.loading()).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    el.remove();
    await settleTeardown();
    expect(capturedSignal?.aborted).toBe(true); // dispose() aborted the in-flight run
  });

  it('does not reacquire disposed work on reconnect — the ownership interval is terminal', async () => {
    const tag = freshTag();
    let disposed = 0;
    let stateCalls = 0;
    defineView({
      tag,
      state: (_inputs, host) => {
        stateCalls += 1;
        host.addDisposer(() => {
          disposed += 1;
        });
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(stateCalls).toBe(1);

    el.remove();
    await settleTeardown();
    expect(disposed).toBe(1);

    // Reconnect the same el @statebloom/testing already tracks. A second mountElement() call here
    // would double-track this one fixture, so this stays a plain append.
    document.body.append(el);
    expect(stateCalls).toBe(1); // state() never re-runs on an ordinary reconnect

    el.remove();
    await settleTeardown();
    expect(disposed).toBe(1); // no new disposer was ever registered, so nothing new to run
  });

  it('tears down disposers registered before state() throws (failed setup)', () => {
    const tag = freshTag();
    let disposed = 0;
    defineView({
      tag,
      state: (_inputs, host) => {
        host.addDisposer(() => {
          disposed += 1;
        });
        throw new Error('boom in state()');
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    expect(() => surfaceReactionErrors(() => mountElement(el, { parent: document.body }))).toThrow(
      'boom in state()'
    );
    expect(disposed).toBe(1); // the disposer registered before the throw did not leak
  });

  it('runs every registered disposer, isolating one throw so the others still run', () => {
    const tag = freshTag();
    const ran: string[] = [];
    defineView({
      tag,
      state: (_inputs, host) => {
        host.addDisposer(() => ran.push('a'));
        host.addDisposer(() => {
          throw new Error('b failed');
        });
        host.addDisposer(() => ran.push('c'));
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });

    const microtasks = captureMicrotasks();
    try {
      el.remove(); // the disposers run in the queued teardown, not inside remove()
      expect(ran).toEqual([]);
      expect(() => microtasks.run()).toThrow('b failed');
    } finally {
      microtasks.restore();
    }
    expect(ran).toEqual(['a', 'c']); // siblings of the throwing disposer still ran
  });

  it('aggregates more than one disposer throw as an AggregateError, still running every disposer', () => {
    const tag = freshTag();
    const ran: string[] = [];
    defineView({
      tag,
      state: (_inputs, host) => {
        host.addDisposer(() => {
          ran.push('a');
          throw new Error('a failed');
        });
        host.addDisposer(() => ran.push('b'));
        host.addDisposer(() => {
          ran.push('c');
          throw new Error('c failed');
        });
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });

    const microtasks = captureMicrotasks();
    let caught: unknown;
    try {
      el.remove();
      microtasks.run();
    } catch (err) {
      caught = err;
    } finally {
      microtasks.restore();
    }
    expect(caught).toBeInstanceOf(AggregateError);
    expect(ran).toEqual(['a', 'b', 'c']);
  });

  it('registering a disposer after the terminal teardown already ran invokes it immediately', async () => {
    const tag = freshTag();
    let host: { addDisposer(dispose: () => void): void } | undefined;
    defineView({
      tag,
      state: (_inputs, h) => {
        host = h;
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    el.remove();
    await settleTeardown(); // terminal teardown already ran (there were no disposers registered yet)

    let ranImmediately = false;
    host?.addDisposer(() => {
      ranImmediately = true;
    });
    expect(ranImmediately).toBe(true); // nothing to wait for: a reconnect never restores it
  });

  it('runs a disposer registered between the removal and the end of the microtask, when that ends', async () => {
    const tag = freshTag();
    const hosts: Array<{ addDisposer(dispose: () => void): void }> = [];
    const ran: string[] = [];
    defineView({
      tag,
      state: (_inputs, h) => {
        hosts.push(h);
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const elements = [document.createElement(tag), document.createElement(tag)];
    for (const el of elements) mountElement(el, { parent: document.body });
    for (const el of elements) el.remove(); // neither has a disposer yet
    const microtasks = captureMicrotasks();
    try {
      hosts[0]?.addDisposer(() => {
        ran.push('first');
        throw new Error('first failed');
      });
      hosts[1]?.addDisposer(() => ran.push('second'));
      expect(ran).toEqual([]);
      await settleTeardown();
      expect(ran).toEqual(['first', 'second']);
      expect(() => microtasks.run()).toThrow('first failed'); // for the global error handler
    } finally {
      microtasks.restore();
    }
  });

  it('a reconnect after the terminal teardown opens a new interval: a disposer it registers waits for the next removal', async () => {
    const tag = freshTag();
    const ran: string[] = [];
    let connections = 0;
    defineView({
      tag,
      state: (_inputs, h) => {
        // Registers one disposer per connection, from the connection itself.
        h.addController({
          hostConnected: () => {
            const connection = (connections += 1);
            h.addDisposer(() => ran.push(`connection${connection}`));
          },
        });
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    el.remove();
    await settleTeardown();
    expect(ran).toEqual(['connection1']); // the terminal teardown ran

    // A plain append: `mountElement` already tracks this fixture.
    document.body.append(el);
    expect(connections).toBe(2);
    expect(ran).toEqual(['connection1']); // registered by a live element: not run at registration

    el.remove();
    await settleTeardown();
    expect(ran).toEqual(['connection1', 'connection2']);
  });

  it('an HMR rebuild tears down the old generation of disposers exactly once and does not leak the new one (AC4)', async () => {
    installDefineViewHmr();
    try {
      const tag = freshTag();
      let generation1Disposed = 0;
      let generation2Disposed = 0;
      const makeOpts = (gen: 1 | 2) => ({
        tag,
        state: (_inputs: unknown, host: { addDisposer(dispose: () => void): void }) => {
          host.addDisposer(() => {
            if (gen === 1) generation1Disposed += 1;
            else generation2Disposed += 1;
          });
          return {};
        },
        template: () => html`<i>x</i>`,
      });
      defineView(makeOpts(1));
      const el = document.createElement(tag);
      mountElement(el, { parent: document.body });
      expect(generation1Disposed).toBe(0);

      expect(applyDefineViewHmrUpdate(tag, makeOpts(2)).kind).toBe('swapped');
      // The old generation's disposer ran exactly once as part of the swap's teardown, before the new
      // generation registered its own: never left dangling, never double-run.
      expect(generation1Disposed).toBe(1);
      expect(generation2Disposed).toBe(0);

      el.remove(); // a real disconnect tears down generation 2, not a leftover generation 1
      await settleTeardown();
      expect(generation1Disposed).toBe(1); // unchanged: no double-dispose across the HMR swap
      expect(generation2Disposed).toBe(1);
    } finally {
      uninstallDefineViewHmr();
    }
  });

  it('an HMR swap after a removal and a reconnect registers the new generation instead of running it immediately', async () => {
    installDefineViewHmr();
    try {
      const tag = freshTag();
      const disposed: string[] = [];
      const makeOpts = (gen: string) => ({
        tag,
        state: (_inputs: unknown, host: { addDisposer(dispose: () => void): void }) => {
          host.addDisposer(() => disposed.push(gen));
          return {};
        },
        template: () => html`<i>x</i>`,
      });
      defineView(makeOpts('gen1'));
      const el = document.createElement(tag);
      mountElement(el, { parent: document.body });
      el.remove();
      await settleTeardown();
      expect(disposed).toEqual(['gen1']); // the terminal teardown ran

      // A plain append: `mountElement` already tracks this fixture.
      document.body.append(el);
      expect(applyDefineViewHmrUpdate(tag, makeOpts('gen2')).kind).toBe('swapped');
      await settleTeardown();
      expect(disposed).toEqual(['gen1']); // gen2 waits while the element stays connected

      el.remove();
      await settleTeardown();
      expect(disposed).toEqual(['gen1', 'gen2']); // and runs once, at the removal
    } finally {
      uninstallDefineViewHmr();
    }
  });

  // A throwing teardown stage (render-effect cleanup, controller `hostDisconnected`) must not abort
  // `disconnectView` before `runDisposers()`/`disposersRan`/HMR cleanup; aborting there would leak
  // every component-registered disposer.
  it('a throwing controller hostDisconnected still runs disposers and flips disposersRan before the error propagates', async () => {
    const tag = freshTag();
    const ran: string[] = [];
    let host: { addDisposer(dispose: () => void): void } | undefined;
    defineView({
      tag,
      state: (_inputs, h) => {
        host = h;
        h.addController({
          hostDisconnected: () => {
            throw new Error('controller disconnect failed');
          },
        });
        h.addDisposer(() => ran.push('disposer'));
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });

    expect(() => surfaceReactionErrors(() => el.remove())).toThrow('controller disconnect failed');
    await settleTeardown();
    expect(ran).toEqual(['disposer']); // the disposer ran despite the throw

    // `disposersRan` flipped: a straggling registration runs immediately.
    host?.addDisposer(() => ran.push('late'));
    expect(ran).toEqual(['disposer', 'late']);
  });

  it('a throwing render-effect disposal still runs controllers, disposers and flips disposersRan', async () => {
    const tag = freshTag();
    const ran: string[] = [];
    let host: { addDisposer(dispose: () => void): void } | undefined;
    defineView({
      tag,
      state: (_inputs, h) => {
        host = h;
        // hostUpdate runs inside the render effect, so this cleanup belongs to that effect and
        // makes `disposeEffect()` throw.
        h.addController({
          hostUpdate: () =>
            onCleanup(() => {
              throw new Error('effect cleanup failed');
            }),
          hostDisconnected: () => ran.push('controller'),
        });
        h.addDisposer(() => ran.push('disposer'));
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });

    expect(() => surfaceReactionErrors(() => el.remove())).toThrow('effect cleanup failed');
    await settleTeardown();
    expect(ran).toEqual(['controller', 'disposer']);

    host?.addDisposer(() => ran.push('late'));
    expect(ran).toEqual(['controller', 'disposer', 'late']);
  });

  it('a throwing teardown stage still drops the instance from HMR tracking', () => {
    installDefineViewHmr();
    try {
      const tag = freshTag();
      const makeOpts = () => ({
        tag,
        state: (_inputs: unknown, host: ReactiveControllerHost) => {
          host.addController({
            hostDisconnected: () => {
              throw new Error('controller disconnect failed');
            },
          });
          return {};
        },
        template: () => html`<i>x</i>`,
      });
      defineView(makeOpts());
      const el = document.createElement(tag);
      mountElement(el, { parent: document.body });

      expect(() => surfaceReactionErrors(() => el.remove())).toThrow(
        'controller disconnect failed'
      );

      // The instance left HMR tracking, so the swap does not refresh a disconnected element.
      const result = applyDefineViewHmrUpdate(tag, makeOpts());
      expect(result.kind).toBe('swapped');
      if (result.kind === 'swapped') expect(result.instances).toBe(0);
    } finally {
      uninstallDefineViewHmr();
    }
  });

  it('a throwing controller during an HMR teardown still clears controllers and runs the old disposers', () => {
    installDefineViewHmr();
    try {
      const tag = freshTag();
      const ran: string[] = [];
      const makeOpts = (gen: 1 | 2) => ({
        tag,
        state: (
          _inputs: unknown,
          host: ReactiveControllerHost & { addDisposer(dispose: () => void): void }
        ) => {
          if (gen === 1) {
            host.addController({
              hostDisconnected: () => {
                throw new Error('controller disconnect failed');
              },
            });
          }
          host.addDisposer(() => ran.push(`gen${gen}`));
          return {};
        },
        template: () => html`<i>x</i>`,
      });
      defineView(makeOpts(1));
      const el = document.createElement(tag);
      mountElement(el, { parent: document.body });

      // The swap's teardown fails (recovered to a full reload by the apply seam),
      const result = applyDefineViewHmrUpdate(tag, makeOpts(2));
      expect(result.kind).toBe('reload');
      // but only after the old generation's disposer ran.
      expect(ran).toEqual(['gen1']);
    } finally {
      uninstallDefineViewHmr();
    }
  });

  // The disposers run in the queued teardown, not inside `disconnectedCallback` (see
  // `settleTeardown`), so the synchronous stages that can aggregate are the render-effect cleanup
  // and the controllers.
  it('more than one throwing stage aggregates after every stage ran', async () => {
    const tag = freshTag();
    const ran: string[] = [];
    defineView({
      tag,
      state: (_inputs, h) => {
        h.addController({
          hostUpdate: () =>
            onCleanup(() => {
              throw new Error('effect cleanup failed');
            }),
          hostDisconnected: () => {
            ran.push('controller');
            throw new Error('controller failed');
          },
        });
        h.addDisposer(() => ran.push('disposer'));
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });

    let caught: unknown;
    try {
      surfaceReactionErrors(() => el.remove());
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(AggregateError);
    expect(ran).toEqual(['controller']);
    await settleTeardown();
    expect(ran).toEqual(['controller', 'disposer']);
  });
});

// `state()` owns the effects it creates (ADR-0045 §7). `price` stands for a store: it outlives every element.
describe('defineView — effects created by state()', () => {
  /** An element whose `state()` runs `setUp`, and the values its effects saw. `watch` is the effect. */
  function show(setUp: (watch: () => Dispose, host: DefineViewHost) => void) {
    const price = signal(1);
    const seen: number[] = [];
    const watch = (): Dispose =>
      effect(() => {
        seen.push(price());
      });
    const tag = freshTag();
    defineView({
      tag,
      state: (_inputs, host) => setUp(watch, host),
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    return { connect: () => mountElement(el, { parent: document.body }), el, price, seen };
  }

  it('stop when the element is removed, and do not start again when it comes back', async () => {
    const { connect, el, price, seen } = show((watch) => void watch());
    connect();
    price.set(2);
    expect(seen).toEqual([1, 2]);

    el.remove();
    await settleTeardown();
    price.set(3);
    expect(seen).toEqual([1, 2]);

    document.body.append(el);
    price.set(4);
    expect(seen).toEqual([1, 2]);
  });

  it('go on after a move within one microtask, and still stop at the removal', async () => {
    const { connect, el, price, seen } = show((watch) => void watch());
    connect();
    const section = document.createElement('section');
    mountElement(section, { parent: document.body });
    section.append(el);
    await settleTeardown();
    price.set(2);
    expect(seen).toEqual([1, 2]);

    el.remove();
    await settleTeardown();
    price.set(3);
    expect(seen).toEqual([1, 2]);
  });

  it('go on after the removal when they were created in unowned()', async () => {
    let stop: Dispose | undefined;
    const { connect, el, price, seen } = show((watch) => {
      stop = unowned(watch);
    });
    connect();
    el.remove();
    await settleTeardown();
    price.set(2);
    expect(seen).toEqual([1, 2]);
    stop!();
  });

  it('include those a controller creates in its constructor, and not those of hostConnected', async () => {
    let stop: Dispose | undefined;
    const { connect, el, price, seen } = show((watch, host) => {
      class Watcher {
        constructor() {
          watch();
          host.addController(this);
        }
        hostConnected(): void {
          stop = watch();
        }
      }
      new Watcher();
    });
    connect();
    expect(seen).toEqual([1, 1]);
    el.remove();
    await settleTeardown();
    price.set(2);
    expect(seen).toEqual([1, 1, 2]); // the controller did not stop its own
    stop!();
  });

  it('may be stopped by their author, or registered with addDisposer too', async () => {
    let cleanups = 0;
    const { connect, el } = show((watch, host) => {
      watch()();
      host.addDisposer(
        effect(() => () => {
          cleanups += 1;
        })
      );
    });
    connect();
    const microtasks = captureMicrotasks();
    try {
      el.remove();
      expect(microtasks.run).not.toThrow();
    } finally {
      microtasks.restore();
    }
    expect(cleanups).toBe(1);
  });

  it('stop when state() throws', () => {
    const { connect, price, seen } = show((watch) => {
      watch();
      throw new Error('not ready');
    });
    expect(() => surfaceReactionErrors(connect)).toThrow('not ready');
    price.set(2);
    expect(seen).toEqual([1]);
  });
});

// A DOM move (re-parent, keyed reorder) is a synchronous disconnect + reconnect, not the end of the
// element's life. `state()` is not re-run on reconnect, so treating that disconnect as terminal would
// leave a live, on-screen element whose `addDisposer`-owned effects/computeds were dead.
describe('defineView — addDisposer work survives a DOM move', () => {
  it('an effect registered with host.addDisposer still runs after the element is moved', async () => {
    const price = signal(1);
    const tag = freshTag();
    defineView({
      tag,
      state: (_inputs, host) => {
        const label = signal('');
        host.addDisposer(
          effect(() => {
            label.set(`price ${price()}`);
          })
        );
        return { label };
      },
      template: ({ label }) => html`<span>${label()}</span>`,
    });
    const a = document.createElement('div');
    const b = document.createElement('div');
    mountElement(a, { parent: document.body });
    mountElement(b, { parent: document.body });
    const el = document.createElement(tag);
    a.append(el);
    expect(el.textContent).toBe('price 1');

    b.append(el); // a plain DOM move: disconnectedCallback, then connectedCallback
    await settleTeardown();
    price.set(2);
    expect(el.textContent).toBe('price 2'); //
  });

  it('a keyedRepeat reorder does not freeze a row whose computed is disposed via addDisposer', async () => {
    const rate = signal(1);
    const tag = freshTag();
    defineView({
      tag,
      props: { amount: 0 },
      state: ({ amount }, host) => {
        const total = computed(() => amount() * rate());
        host.addDisposer(() => total.dispose());
        return { total };
      },
      template: ({ total }) => html`<span>${total()}</span>`,
    });
    const container = document.createElement('div');
    mountElement(container, { parent: document.body });
    const parts = [`<${tag} .amount=`, `></${tag}>`];
    const strings = Object.assign(parts, { raw: parts }) as unknown as TemplateStringsArray;
    const draw = (rows: ReadonlyArray<{ amount: number; id: string }>): void => {
      render(
        html`${keyedRepeat(
          rows,
          (row) => row.id,
          (row) => html(strings, row.amount)
        )}`,
        container
      );
    };
    const first = { id: 'a', amount: 10 };
    const second = { id: 'b', amount: 20 };
    draw([first, second]);
    expect(container.textContent).toBe('1020');
    draw([second, first]); // reorder: lit moves one row's DOM node
    await settleTeardown();
    rate.set(2);
    expect(container.textContent).toBe('4020'); //
  });

  it('a move fans the same hostDisconnected/hostConnected edges as before and runs no disposer', async () => {
    const edges: string[] = [];
    const tag = freshTag();
    defineView({
      tag,
      state: (_inputs, host) => {
        host.addController({
          hostConnected: () => edges.push('connected'),
          hostDisconnected: () => edges.push('disconnected'),
        });
        host.addDisposer(() => edges.push('disposed'));
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const a = document.createElement('div');
    const b = document.createElement('div');
    mountElement(a, { parent: document.body });
    mountElement(b, { parent: document.body });
    const el = document.createElement(tag);
    a.append(el);
    b.append(el);
    // the controller edges stay synchronous and per-cycle.
    expect(edges).toEqual(['connected', 'disconnected', 'connected']);
    await settleTeardown();
    expect(edges).toEqual(['connected', 'disconnected', 'connected']);

    el.remove();
    expect(edges).toEqual(['connected', 'disconnected', 'connected', 'disconnected']);
    await settleTeardown();
    // a real removal still runs the disposer exactly once.
    expect(edges).toEqual(['connected', 'disconnected', 'connected', 'disconnected', 'disposed']);
  });

  it('an element put back by a microtask of the page keeps its disposers, whatever was removed before it', async () => {
    const tag = freshTag();
    const disposed: string[] = [];
    defineView({
      tag,
      props: { name: '' },
      state: ({ name }, host) => {
        const own = name.peek();
        host.addDisposer(() => disposed.push(own));
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const [other, kept] = ['other', 'kept'].map((name) => {
      const el = document.createElement(tag);
      el.setAttribute('name', name);
      mountElement(el, { parent: document.body });
      return el;
    }) as [HTMLElement, HTMLElement];

    other.remove();
    queueMicrotask(() => document.body.append(kept)); // before the teardown of `kept` is queued
    kept.remove();
    await settleTeardown();
    await settleTeardown();
    expect(disposed).toEqual(['other']);
  });

  it('an HMR swap after a move registers the new generation instead of running it immediately', async () => {
    installDefineViewHmr();
    try {
      const tag = freshTag();
      const disposed: string[] = [];
      const makeOpts = (gen: string) => ({
        tag,
        state: (_inputs: unknown, host: { addDisposer(dispose: () => void): void }) => {
          host.addDisposer(() => disposed.push(gen));
          return {};
        },
        template: () => html`<i>x</i>`,
      });
      defineView(makeOpts('gen1'));
      const a = document.createElement('div');
      const b = document.createElement('div');
      mountElement(a, { parent: document.body });
      mountElement(b, { parent: document.body });
      const el = document.createElement(tag);
      a.append(el);
      b.append(el); // move
      await settleTeardown();
      expect(disposed).toEqual([]);

      expect(applyDefineViewHmrUpdate(tag, makeOpts('gen2')).kind).toBe('swapped');
      expect(disposed).toEqual(['gen1']); // gen2 registered, not run at registration time
      el.remove();
      await settleTeardown();
      expect(disposed).toEqual(['gen1', 'gen2']);
    } finally {
      uninstallDefineViewHmr();
    }
  });

  it('a state() retried after a failed connect keeps its disposers until the element is removed', async () => {
    let fail = true;
    let disposed = 0;
    const tag = freshTag();
    defineView({
      tag,
      state: (_inputs, host) => {
        if (fail) throw new Error('not ready');
        host.addDisposer(() => {
          disposed += 1;
        });
        return {};
      },
      template: () => html`<i>x</i>`,
    });
    const el = document.createElement(tag);
    expect(() => surfaceReactionErrors(() => mountElement(el, { parent: document.body }))).toThrow(
      'not ready'
    );
    el.remove();
    await settleTeardown();

    fail = false;
    document.body.append(el); // retry: state() runs again and registers a disposer
    expect(disposed).toBe(0);
    el.remove();
    await settleTeardown();
    expect(disposed).toBe(1);
  });
});
