// State-preserving, custom-element-aware HMR for `defineView`. Real Vite HMR cannot run in
// a test, so every scenario drives the dev-only apply seam (`applyDefineViewHotUpdate`)
// and/or a second `defineView` call with the hook installed, which is what a re-executed module
// does through the runtime hook. AC6's five scenarios (repeated updates, multiple instances,
// controller teardown/rebind, runtime-failure recovery, explicit fallback) each have a named test
// below.
//
// The hook is opt-in: installed here in `beforeEach` and torn down in `afterEach`, so the rest of
// the package suite (which never installs it) keeps `defineView`'s collision-throw default.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { containedErrors } from './contained-errors.test.support.js';
import { html } from 'lit-html';
import { signal, type Signal } from './signals.js';
import { defineView, eventType } from './define-view.js';
import {
  applyDefineViewHotUpdate,
  installDefineViewHotReload,
  uninstallDefineViewHotReload,
} from './define-view-hmr.js';
import {
  getInspectableComponents,
  installDefineViewProfiler,
  resetInspectables,
} from './define-view-instrumentation.js';
import { getRenderStats, resetRenderStats } from './render-profiler.js';
import type { ReactiveController, ReactiveControllerHost } from './reactive-controller.js';

let tagSeq = 0;
const freshTag = (): `${string}-${string}` => `sb-hmr-view-${tagSeq++}`;

beforeEach(() => {
  installDefineViewHotReload();
});

afterEach(() => {
  uninstallDefineViewHotReload();
  document.body.replaceChildren();
});

// Whitespace-normalized: oxfmt reflows the html`` templates below when they cross printWidth, and
// lit-html's indentation between tags is real text, so an exact `.toBe(...)` would fail on a
// formatting-only change. This is the same normalization `@statebloom/testing`'s `renderSnapshot`
// applies to every text node it serializes, kept local rather than exported (a
// `@statebloom/testing` export is a public-surface change, for
// no gain over a one-line local helper).
const text = (el: Element, sel = '.v'): string | undefined =>
  el.querySelector(sel)?.textContent?.replaceAll(/\s+/g, ' ').trim();

describe('defineView HMR — in-place swap (AC2)', () => {
  it('a compatible edit updates in place with no collision and no reload', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({ count: signal(0) }),
      template: ({ count }) => html`<span class="v">v1:${count()}</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);
    expect(text(el)).toBe('v1:0');

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      state: () => ({ count: signal(0) }),
      template: ({ count }) => html`<span class="v">v2:${count()}</span>`,
    });
    expect(result.kind).toBe('swapped');
    expect(text(el)).toBe('v2:0'); // template refreshed in place, no reload
  });

  it('routes a second defineView(tag) call through a swap (not the duplicate-tag collision throw) and keeps the stable class', () => {
    const tag = freshTag();
    const makeOpts = (v: string) => ({
      tag,
      state: () => ({ count: signal(0) }),
      template: ({ count }: { count: Signal<number> }) =>
        html`<button @click=${() => count.set(count() + 1)}>${v}:${count()}</button>`,
    });
    const first = defineView(makeOpts('v1'));
    const el = document.createElement(tag);
    document.body.append(el);
    el.querySelector('button')!.click();
    expect(text(el, 'button')).toBe('v1:1');

    // Without HMR a second call throws (a new class under a registered tag is a collision). With the
    // hook installed it hot-swaps instead, returns the stable class, and preserves the click count.
    const second = defineView(makeOpts('v2'));
    expect(second).toBe(first); // the stable, registered constructor, never a new one
    expect(customElements.get(tag)).toBe(first);
    expect(text(el, 'button')).toBe('v2:1'); // template refreshed, state kept
  });
});

describe('defineView HMR — state preservation across repeated updates (AC3, AC6 repeated)', () => {
  it('preserves component-local signal state across three successive compatible edits', () => {
    const tag = freshTag();
    const makeOpts = (v: string) => ({
      tag,
      state: () => ({ count: signal(0) }),
      template: ({ count }: { count: Signal<number> }) =>
        html`<button @click=${() => count.set(count() + 1)}>${v}:${count()}</button>`,
    });
    defineView(makeOpts('v1'));
    const el = document.createElement(tag);
    document.body.append(el);
    el.querySelector('button')!.click();
    el.querySelector('button')!.click(); // count = 2
    expect(text(el, 'button')).toBe('v1:2');

    expect(applyDefineViewHotUpdate(tag, makeOpts('v2')).kind).toBe('swapped');
    expect(text(el, 'button')).toBe('v2:2'); // state survived edit 1

    expect(applyDefineViewHotUpdate(tag, makeOpts('v3')).kind).toBe('swapped');
    expect(text(el, 'button')).toBe('v3:2'); // survived edit 2

    // The refreshed handler still works against the preserved state.
    el.querySelector('button')!.click();
    expect(text(el, 'button')).toBe('v3:3');
  });

  it('preserves prop/attribute values across a compatible edit', () => {
    const tag = freshTag();
    const makeOpts = (v: string) => ({
      tag,
      props: { label: 'x' },
      state: () => ({}),
      template: (_s: unknown, { label }: { label: () => string }) =>
        html`<span class="v">${v}:${label()}</span>`,
    });
    defineView(makeOpts('v1'));
    const el = document.createElement(tag) as HTMLElement & { label: string };
    document.body.append(el);
    el.label = 'set';
    expect(text(el)).toBe('v1:set');

    expect(applyDefineViewHotUpdate(tag, makeOpts('v2')).kind).toBe('swapped');
    expect(text(el)).toBe('v2:set'); // prop value preserved, template refreshed
    expect(el.label).toBe('set');
  });
});

describe('defineView HMR — multiple instances (AC6 multiple)', () => {
  it('refreshes every live instance and preserves each instance’s independent state', () => {
    const tag = freshTag();
    const makeOpts = (v: string) => ({
      tag,
      state: () => ({ count: signal(0) }),
      template: ({ count }: { count: Signal<number> }) =>
        html`<button @click=${() => count.set(count() + 1)}>${v}:${count()}</button>`,
    });
    defineView(makeOpts('v1'));
    const a = document.createElement(tag);
    const b = document.createElement(tag);
    document.body.append(a, b);
    a.querySelector('button')!.click();
    a.querySelector('button')!.click();
    a.querySelector('button')!.click(); // a = 3
    b.querySelector('button')!.click(); // b = 1

    const result = applyDefineViewHotUpdate(tag, makeOpts('v2'));
    expect(result.kind).toBe('swapped');
    expect(result.kind === 'swapped' && result.instances).toBe(2);
    expect(text(a, 'button')).toBe('v2:3'); // independent state preserved
    expect(text(b, 'button')).toBe('v2:1');
  });
});

describe('defineView HMR — controller teardown/rebind (AC4, AC6 controller)', () => {
  it('tears down old controllers and rebinds fresh ones with no leak across a swap', () => {
    const tag = freshTag();
    let connects = 0;
    let disconnects = 0;
    let updates = 0;
    // A self-attached controller (the `new Controller(host)` inside state() pattern). Each swap must
    // fan hostDisconnected to the old one and hostConnected to a new one, never leaving both live.
    class Spy implements ReactiveController {
      constructor(host: ReactiveControllerHost) {
        host.addController(this);
      }
      hostConnected(): void {
        connects += 1;
      }
      hostDisconnected(): void {
        disconnects += 1;
      }
      hostUpdate(): void {
        updates += 1;
      }
    }
    const makeOpts = () => ({
      tag,
      state: (_inputs: unknown, host: ReactiveControllerHost) => {
        new Spy(host);
        return { n: signal(0) };
      },
      template: ({ n }: { n: () => number }) => html`<span class="v">${n()}</span>`,
    });
    defineView(makeOpts());
    const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
    document.body.append(el);
    expect(connects).toBe(1);
    expect(disconnects).toBe(0);
    const updatesAfterConnect = updates; // one hostUpdate from the initial render

    expect(applyDefineViewHotUpdate(tag, makeOpts()).kind).toBe('swapped');
    expect(disconnects).toBe(1); // old controller released
    expect(connects).toBe(2); // a fresh controller acquired

    // No leak: a forced render fans hostUpdate to exactly one controller, not two.
    const before = updates;
    el.requestUpdate();
    expect(updates).toBe(before + 1);
    expect(updatesAfterConnect).toBeGreaterThan(0);
  });
});

// A swap releases every controller of the old generation, but only the ones that generation's
// `state()` attached are dropped: controllers attached from outside `state()` (before connect, by
// the dev instrumentation hook, by application code calling `addController`) keep their place and
// are re-acquired by the rebuild, so each sees one `hostDisconnected` and one `hostConnected` per
// swap. After a swap the registry order is: every surviving external controller in its original
// relative order, then the new generation's `state()` controllers.
describe('defineView HMR — controllers attached outside state()', () => {
  type Host = HTMLElement & ReactiveControllerHost & { addDisposer(dispose: () => void): void };

  /** A controller that logs its lifecycle edges and its updates under `name`. */
  const logging = (name: string, log: string[]): ReactiveController => ({
    hostConnected: () => log.push(`${name}:connected`),
    hostDisconnected: () => log.push(`${name}:disconnected`),
    hostUpdate: () => log.push(`${name}:update`),
  });

  /** The connect/disconnect edges of `log`, without the `hostUpdate` and disposer entries. */
  const edges = (log: readonly string[]): string[] =>
    log.filter((e) => e.endsWith(':connected') || e.endsWith(':disconnected'));

  /** One generation of a view: `state()` attaches a logged controller and a logged disposer. */
  const generation = (tag: `${string}-${string}`, gen: number, log: string[]) => ({
    tag,
    state: (_inputs: unknown, host: Host) => {
      host.addController(logging(`state${gen}`, log));
      host.addDisposer(() => log.push(`state${gen}:disposed`));
      return { n: signal(0) };
    },
    template: ({ n }: { n: () => number }) => html`<span class="v">gen${gen}:${n()}</span>`,
  });

  const mount = (tag: `${string}-${string}`): Host => {
    const el = document.createElement(tag) as Host;
    document.body.append(el);
    return el;
  };

  it('an externally attached controller survives a swap (disconnect + reconnect edges)', () => {
    const tag = freshTag();
    const edgeLog: string[] = [];
    let updates = 0;
    const makeOpts = (gen: number) => ({
      tag,
      state: () => ({ n: signal(0) }),
      template: ({ n }: { n: () => number }) => html`<span class="v">gen${gen}:${n()}</span>`,
    });
    defineView(makeOpts(1));
    const el = mount(tag);
    el.addController({
      hostConnected: () => edgeLog.push('connected'),
      hostDisconnected: () => edgeLog.push('disconnected'),
      hostUpdate: () => {
        updates += 1;
      },
    });
    expect(edgeLog).toEqual(['connected']);

    expect(applyDefineViewHotUpdate(tag, makeOpts(2)).kind).toBe('swapped');
    expect(edgeLog).toEqual(['connected', 'disconnected', 'connected']);
    expect(text(el)).toBe('gen2:0');

    // Still attached, once: the next update reaches it.
    const before = updates;
    el.requestUpdate();
    expect(updates).toBe(before + 1);
  });

  it('keeps external controllers in their original order, ahead of the new generation’s state() controllers', () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView(generation(tag, 1, log));
    const el = document.createElement(tag) as Host;
    el.addController(logging('ext1', log)); // before connect
    document.body.append(el);
    el.addController(logging('ext2', log)); // after connect
    expect(edges(log)).toEqual(['ext1:connected', 'state1:connected', 'ext2:connected']);

    log.length = 0;
    expect(applyDefineViewHotUpdate(tag, generation(tag, 2, log)).kind).toBe('swapped');
    expect(edges(log)).toEqual([
      // Released in reverse attach order.
      'ext2:disconnected',
      'state1:disconnected',
      'ext1:disconnected',
      // Re-acquired externals first, in their original relative order, then the new generation's.
      'ext1:connected',
      'ext2:connected',
      'state2:connected',
    ]);

    // The order is stable from then on, and nothing stacks: one slot per controller.
    log.length = 0;
    expect(applyDefineViewHotUpdate(tag, generation(tag, 3, log)).kind).toBe('swapped');
    expect(edges(log)).toEqual([
      'state2:disconnected',
      'ext2:disconnected',
      'ext1:disconnected',
      'ext1:connected',
      'ext2:connected',
      'state3:connected',
    ]);
    log.length = 0;
    el.requestUpdate();
    expect(log).toEqual(['ext1:update', 'ext2:update', 'state3:update']);
  });

  it('keeps a controller attached externally between swaps, with its own edges across each swap', () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView(generation(tag, 1, log));
    const el = mount(tag);
    expect(applyDefineViewHotUpdate(tag, generation(tag, 2, log)).kind).toBe('swapped');

    log.length = 0;
    el.addController(logging('late', log)); // acquired at once: the element is connected
    expect(edges(log)).toEqual(['late:connected']);

    log.length = 0;
    expect(applyDefineViewHotUpdate(tag, generation(tag, 3, log)).kind).toBe('swapped');
    expect(edges(log)).toEqual([
      'late:disconnected',
      'state2:disconnected',
      'late:connected',
      'state3:connected',
    ]);
    log.length = 0;
    el.requestUpdate();
    expect(log).toEqual(['late:update', 'state3:update']);
  });

  it('does not resurrect a controller that was removed before the swap, whoever attached it', () => {
    const tag = freshTag();
    const log: string[] = [];
    const selfAttached = logging('selfRemoved', log);
    const makeOpts = (gen: number) => ({
      tag,
      state: (_inputs: unknown, host: Host) => {
        if (gen === 1) host.addController(selfAttached);
        host.addController(logging(`state${gen}`, log));
        return { n: signal(0) };
      },
      template: ({ n }: { n: () => number }) => html`<span class="v">gen${gen}:${n()}</span>`,
    });
    defineView(makeOpts(1));
    const el = mount(tag);
    const external = logging('externalRemoved', log);
    el.addController(external);
    log.length = 0;

    el.removeController(selfAttached); // the old generation drops its own controller...
    el.removeController(external); // ...and the application drops one of its own
    expect(edges(log)).toEqual(['selfRemoved:disconnected', 'externalRemoved:disconnected']);

    log.length = 0;
    expect(applyDefineViewHotUpdate(tag, makeOpts(2)).kind).toBe('swapped');
    el.requestUpdate();
    // Neither comes back: no edge, no update, and the rest of the swap is unaffected.
    const removed = log.filter((e) => /^(selfRemoved|externalRemoved):/.test(e));
    expect(removed).toEqual([]);
    expect(edges(log)).toEqual(['state1:disconnected', 'state2:connected']);
  });

  it('a throwing hostDisconnected does not skip the rest of the teardown', () => {
    const tag = freshTag();
    const log: string[] = [];
    let throwing = true;
    defineView(generation(tag, 1, log));
    const el = document.createElement(tag) as Host;
    el.addController(logging('before', log)); // attach order: before, state1, thrower
    document.body.append(el);
    el.addController({
      ...logging('thrower', log),
      hostDisconnected: () => {
        log.push('thrower:disconnected');
        if (throwing) throw new Error('boom in thrower');
      },
    });
    log.length = 0;

    // The apply seam recovers a teardown throw to a full reload, but only after every stage ran:
    // every controller released (reverse order, the thrower first) and the disposers run.
    expect(applyDefineViewHotUpdate(tag, generation(tag, 2, log))).toEqual({
      kind: 'reload',
      reason: 'boom in thrower',
    });
    expect(log).toEqual([
      'thrower:disconnected',
      'state1:disconnected',
      'before:disconnected',
      'state1:disposed',
    ]);

    // The instance is released exactly once, then recovers on its next connect: re-derived under the
    // active generation, with the surviving external controllers re-acquired.
    log.length = 0;
    el.remove();
    expect(log).toEqual([]);
    document.body.append(el);
    expect(edges(log)).toEqual(['before:connected', 'thrower:connected', 'state2:connected']);
    throwing = false; // the test's own cleanup removes the element again
  });

  describe('an instance torn down twice releases each controller once per acquire', () => {
    it('a swap followed by a disconnect', () => {
      const tag = freshTag();
      const log: string[] = [];
      defineView(generation(tag, 1, log));
      const el = mount(tag);
      el.addController(logging('ext', log));
      log.length = 0;

      expect(applyDefineViewHotUpdate(tag, generation(tag, 2, log)).kind).toBe('swapped');
      el.remove();
      expect(edges(log)).toEqual([
        'ext:disconnected',
        'state1:disconnected',
        'ext:connected',
        'state2:connected',
        // the real disconnect releases the new generation once
        'state2:disconnected',
        'ext:disconnected',
      ]);
    });

    it('a swap that failed in the new state(), followed by a disconnect and a reconnect', () => {
      const tag = freshTag();
      const log: string[] = [];
      let failing = true;
      defineView(generation(tag, 1, log));
      const el = mount(tag);
      el.addController(logging('ext', log));
      log.length = 0;

      const gen2 = generation(tag, 2, log);
      expect(
        applyDefineViewHotUpdate(tag, {
          ...gen2,
          state: (inputs: unknown, host: Host) => {
            const state = gen2.state(inputs, host);
            if (failing) throw new Error('boom in gen-2 state()');
            return state;
          },
        }).kind
      ).toBe('reload');
      // The failed swap's teardown released generation 1 and the external controller once; the
      // failed attempt's own controller was dropped, never acquired.
      expect(edges(log)).toEqual(['ext:disconnected', 'state1:disconnected']);

      log.length = 0;
      el.remove(); // already released: nothing fires twice
      expect(edges(log)).toEqual([]);
      failing = false;
      document.body.append(el);
      expect(edges(log)).toEqual(['ext:connected', 'state2:connected']);
    });

    it('a disconnect, a swap that skipped the detached instance, then a reconnect', () => {
      const tag = freshTag();
      const log: string[] = [];
      defineView(generation(tag, 1, log));
      const el = mount(tag);
      el.addController(logging('ext', log));
      log.length = 0;

      el.remove();
      expect(edges(log)).toEqual(['ext:disconnected', 'state1:disconnected']);
      expect(applyDefineViewHotUpdate(tag, generation(tag, 2, log))).toMatchObject({
        kind: 'swapped',
        instances: 0,
      });

      log.length = 0;
      document.body.append(el); // the stale generation is released again: no second release edge
      expect(edges(log)).toEqual(['ext:connected', 'state2:connected']);
    });
  });

  describe('dev instrumentation', () => {
    afterEach(() => {
      installDefineViewProfiler(false);
      resetInspectables();
      resetRenderStats();
    });

    it('keeps registering and recording a swapped instance', () => {
      installDefineViewProfiler();
      const tag = freshTag();
      const makeOpts = (gen: number) => ({
        tag,
        state: () => ({ n: signal(0) }),
        template: ({ n }: { n: () => number }) => html`<span class="v">gen${gen}:${n()}</span>`,
      });
      defineView(makeOpts(1));
      const el = mount(tag);
      const mine = () => getInspectableComponents().filter((c) => c.name === tag);
      expect(mine()).toHaveLength(1);
      const instanceId = mine()[0]!.instanceId;

      expect(applyDefineViewHotUpdate(tag, makeOpts(2)).kind).toBe('swapped');
      // Released and re-acquired across the swap: still listed, under the same instance id.
      expect(mine().map((c) => c.instanceId)).toEqual([instanceId]);

      resetRenderStats();
      el.requestUpdate();
      expect(getRenderStats().find((s) => s.name === tag)?.count).toBe(1);

      el.remove();
      expect(mine()).toEqual([]);
    });
  });
});

describe('defineView HMR — schedule, properties defaults and devtools.redact (#924)', () => {
  type Schedule = (flush: () => void) => void;

  const counter = (tag: `${string}-${string}`, gen: number, schedule?: Schedule) => ({
    tag,
    ...(schedule && { schedule }),
    state: () => ({ n: signal(0) }),
    template: ({ n }: { n: Signal<number> }) => html`
      <button class="v" @click=${() => n.set(n() + 1)}>gen${gen}:${n()}</button>
    `,
  });

  it('commits through a scheduler that is added, replaced or removed', () => {
    const tag = freshTag();
    defineView(counter(tag, 1));
    const el = document.createElement(tag);
    document.body.append(el);

    const first: Array<() => void> = [];
    const added = applyDefineViewHotUpdate(
      tag,
      counter(tag, 2, (flush) => first.push(flush))
    );
    expect(added.kind).toBe('swapped');
    expect(first).toHaveLength(1);
    expect(text(el)).toBe('gen1:0');
    first.shift()!();
    expect(text(el)).toBe('gen2:0');
    el.querySelector('button')!.click();
    expect(text(el)).toBe('gen2:0');

    // The commit of that click is still with the first scheduler, which is not waited for.
    const second: Array<() => void> = [];
    applyDefineViewHotUpdate(
      tag,
      counter(tag, 3, (flush) => second.push(flush))
    );
    expect([first.length, second.length]).toEqual([1, 1]);
    second.shift()!();
    expect(text(el)).toBe('gen3:1');

    applyDefineViewHotUpdate(tag, counter(tag, 4));
    expect(text(el)).toBe('gen4:1');
    el.querySelector('button')!.click();
    expect(text(el)).toBe('gen4:2');
    expect([first.length, second.length]).toEqual([1, 0]);
    first.shift()!(); // a commit that arrives late changes nothing
    expect(text(el)).toBe('gen4:2');
  });

  it('gives a new `properties` default to new elements and leaves live values alone', () => {
    const tag = freshTag();
    const heading = (value: string) => ({
      tag,
      properties: { heading: value },
      state: () => ({}),
      template: (_s: object, inputs: { heading: () => string }) =>
        html`<span class="v">${inputs.heading()}</span>`,
    });
    defineView(heading('old'));
    const live = document.createElement(tag);
    document.body.append(live);

    expect(applyDefineViewHotUpdate(tag, heading('new')).kind).toBe('swapped');
    const created = document.createElement(tag);
    document.body.append(created);
    expect(text(created)).toBe('new');
    expect(text(live)).toBe('old');
  });

  it('redacts an input and a state field added to `devtools.redact`', () => {
    installDefineViewProfiler();
    try {
      const tag = freshTag();
      const view = (redact: readonly string[]) => ({
        tag,
        devtools: { redact },
        properties: { token: 'input' },
        state: () => ({ secret: signal('state') }),
        template: () => html``,
      });
      defineView(view([]));
      document.body.append(document.createElement(tag));
      const target = getInspectableComponents().find((c) => c.name === tag)!;
      expect(target.peekInput('token')).toEqual({ kind: 'value', value: 'input' });

      expect(applyDefineViewHotUpdate(tag, view(['secret', 'token'])).kind).toBe('swapped');
      expect(target.peekInput('token')).toEqual({ kind: 'redacted' });
      expect(target.peekState('secret')).toEqual({ kind: 'redacted' });

      applyDefineViewHotUpdate(tag, view([]));
      expect(target.peekState('secret')).toEqual({ kind: 'value', value: 'state' });
    } finally {
      installDefineViewProfiler(false);
      resetInspectables();
      resetRenderStats();
    }
  });
});

describe('defineView HMR — explicit fallback (AC3/AC8 incompatible, AC6 fallback)', () => {
  it('falls back to a full reload when the declared props keys change', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { label: 'a' },
      state: () => ({}),
      template: (_s, { label }) => html`<span class="v">${label()}</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);
    expect(text(el)).toBe('a');

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      props: { label: 'a', extra: 'x' }, // a new declared input: accessors are construction-fixed
      state: () => ({}),
      template: (_s, { label }) => html`<span class="v">${label()}</span>`,
    });
    expect(result.kind).toBe('reload');
    expect(result.kind === 'reload' && result.reason).toMatch(/input|prop/i);
    expect(text(el)).toBe('a'); // untouched — no partial swap on the incompatible path
  });

  it('falls back to a full reload when the declared properties keys change', () => {
    const tag = freshTag();
    defineView({
      tag,
      properties: { data: { v: 1 } as { v: number } },
      state: () => ({}),
      template: (_s, { data }) => html`<span class="v">${data().v}</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      properties: { data: { v: 1 } as { v: number }, more: [] as number[] },
      state: () => ({}),
      template: (_s, { data }) => html`<span class="v">${data().v}</span>`,
    });
    expect(result.kind).toBe('reload');
  });

  it('reports the reset state-field delta when the state shape changes but inputs are compatible', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({ count: signal(0), keep: signal('a') }),
      template: ({ count, keep }) => html`<span class="v">${count()}:${keep()}</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);

    // Drop `count`, add `added`; `keep` survives with its value.
    const result = applyDefineViewHotUpdate(tag, {
      tag,
      state: () => ({ keep: signal('a'), added: signal(9) }),
      template: ({ keep, added }) => html`<span class="v">${keep()}:${added()}</span>`,
    });
    expect(result.kind).toBe('swapped');
    if (result.kind === 'swapped') {
      expect([...result.resetStateKeys].sort()).toEqual(['added', 'count']);
    }
    expect(text(el)).toBe('a:9');
  });

  it('returns unregistered for a tag that was never defined', () => {
    const result = applyDefineViewHotUpdate('sb-never-defined-tag', {
      state: () => ({}),
      template: () => html`<i>x</i>`,
    });
    expect(result.kind).toBe('unregistered');
  });
});

describe('defineView HMR — runtime-failure recovery (AC6 failure)', () => {
  it('falls back to a full reload (never an uncaught crash) when the new state() throws', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({ n: signal(0) }),
      template: ({ n }) => html`<span class="v">${n()}</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);
    expect(text(el)).toBe('0');

    let result: ReturnType<typeof applyDefineViewHotUpdate> | undefined;
    expect(() => {
      result = applyDefineViewHotUpdate(tag, {
        tag,
        state: () => {
          throw new Error('boom in new state()');
        },
        template: ({ n }: { n: () => number }) => html`<span class="v">${n()}</span>`,
      });
    }).not.toThrow(); // graceful recovery, not an uncaught exception
    expect(result?.kind).toBe('reload');
    expect(result?.kind === 'reload' && result.reason).toMatch(/boom/);
  });

  it('swaps in a template that throws, which the element contains until the next edit', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({ n: signal(0) }),
      template: ({ n }) => html`<span class="v">${n()}</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);

    const state = () => ({ n: signal(0) });
    const errors = containedErrors(() => {
      const result = applyDefineViewHotUpdate(tag, {
        tag,
        state,
        template: () => {
          throw new Error('boom in new template()');
        },
      });
      expect(result.kind).toBe('swapped');
    });
    expect(errors).toMatchObject([{ message: 'boom in new template()' }]);
    expect(el.textContent).toBe('');

    applyDefineViewHotUpdate(tag, { tag, state, template: () => html`<span class="v">ok</span>` });
    expect(text(el)).toBe('ok');
  });

  describe('one instance’s failed swap does not hold back the others', () => {
    const counterOpts = (tag: `${string}-${string}`, v: string) => ({
      tag,
      state: () => ({ count: signal(0) }),
      template: ({ count }: { count: Signal<number> }) =>
        html`<button @click=${() => count.set(count() + 1)}>${v}:${count()}</button>`,
    });

    /** A live counter clicked once, so a swap that carries its state shows `:1`. */
    const mountClicked = (tag: `${string}-${string}`): HTMLElement & ReactiveControllerHost => {
      const el = document.createElement(tag) as HTMLElement & ReactiveControllerHost;
      document.body.append(el);
      el.querySelector('button')!.click();
      return el;
    };

    /** Attach a controller whose release throws `message` while `armed()` holds. */
    const throwOnRelease = (
      el: ReactiveControllerHost,
      message: string,
      armed: () => boolean
    ): void => {
      el.addController({
        hostDisconnected: () => {
          if (armed()) throw new Error(message);
        },
      });
    };

    it('swaps the instances after one whose teardown throws, and reports its error', () => {
      const tag = freshTag();
      let throwing = true;
      defineView(counterOpts(tag, 'v1'));
      const first = mountClicked(tag);
      const second = mountClicked(tag);
      const third = mountClicked(tag);
      throwOnRelease(second, 'boom in the second teardown', () => throwing);

      expect(applyDefineViewHotUpdate(tag, counterOpts(tag, 'v2'))).toEqual({
        kind: 'reload',
        reason: 'boom in the second teardown',
      });
      expect(text(first, 'button')).toBe('v2:1');
      expect(text(third, 'button')).toBe('v2:1');
      // The throwing instance is left torn down: its last render stays, nothing live behind it,
      expect(text(second, 'button')).toBe('v1:1');
      // until its next connect re-derives it under the new generation, carrying its state over.
      throwing = false;
      second.remove();
      document.body.append(second);
      expect(text(second, 'button')).toBe('v2:1');
    });

    it('reports every failed instance’s error when more than one teardown throws', () => {
      const tag = freshTag();
      let throwing = true;
      defineView(counterOpts(tag, 'v1'));
      const first = mountClicked(tag);
      const second = mountClicked(tag);
      const third = mountClicked(tag);
      throwOnRelease(first, 'boom in the first teardown', () => throwing);
      throwOnRelease(third, 'boom in the third teardown', () => throwing);

      const result = applyDefineViewHotUpdate(tag, counterOpts(tag, 'v2'));
      expect(result.kind).toBe('reload');
      expect(result.kind === 'reload' && result.reason).toMatch(
        /boom in the first teardown.*boom in the third teardown/
      );
      expect(text(second, 'button')).toBe('v2:1');
      throwing = false; // the suite's cleanup removes the elements again
    });
  });
});

describe('defineView HMR — events/cssStates gate', () => {
  it('falls back to a full reload when an `events` key is added', () => {
    const tag = freshTag();
    defineView({
      tag,
      events: { ping: eventType() },
      state: () => ({}),
      template: () => html`<span class="v">a</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      events: { ping: eventType(), pong: eventType() }, // a new declared event name
      state: () => ({}),
      template: () => html`<span class="v">b</span>`,
    });
    expect(result.kind).toBe('reload');
    expect(result.kind === 'reload' && result.reason).toMatch(/event/i);
    expect(text(el)).toBe('a'); // untouched — no partial swap on the incompatible path
  });

  it('falls back to a full reload when an `events` key is removed', () => {
    const tag = freshTag();
    defineView({
      tag,
      events: { ping: eventType(), pong: eventType() },
      state: () => ({}),
      template: () => html`<span class="v">a</span>`,
    });
    document.body.append(document.createElement(tag));

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      events: { ping: eventType() }, // `pong` removed
      state: () => ({}),
      template: () => html`<span class="v">b</span>`,
    });
    expect(result.kind).toBe('reload');
    expect(result.kind === 'reload' && result.reason).toMatch(/event/i);
  });

  it('falls back to a full reload when an unchanged event name gets an altered bubbles/cancelable/composed init', () => {
    const tag = freshTag();
    defineView({
      tag,
      events: { ping: eventType({ cancelable: false }) },
      state: () => ({}),
      template: () => html`<span class="v">a</span>`,
    });
    document.body.append(document.createElement(tag));

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      events: { ping: eventType({ cancelable: true }) }, // same name, changed init
      state: () => ({}),
      template: () => html`<span class="v">b</span>`,
    });
    expect(result.kind).toBe('reload');
    expect(result.kind === 'reload' && result.reason).toMatch(/event/i);
  });

  it('does NOT reload when an `events` declaration is re-spelled to its own default (resolved-value equality)', () => {
    const tag = freshTag();
    defineView({
      tag,
      events: { ping: eventType({}) }, // bubbles/composed omitted → default true, cancelable default false
      state: () => ({}),
      template: () => html`<span class="v">a</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      // Spelled out explicitly, but resolves to the same init as the omitted-fields version above,
      // so it must hot-swap, not reload: the gate must not punish a no-op re-spelling.
      events: { ping: eventType({ bubbles: true, cancelable: false, composed: true }) },
      state: () => ({}),
      template: () => html`<span class="v">b</span>`,
    });
    expect(result.kind).toBe('swapped');
    expect(text(el)).toBe('b');
  });

  it('falls back to a full reload when a `cssStates` key is added', () => {
    const tag = freshTag();
    defineView({
      tag,
      cssStates: { open: false },
      state: () => ({}),
      template: () => html`<span class="v">a</span>`,
    });
    document.body.append(document.createElement(tag));

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      cssStates: { open: false, busy: true }, // a new declared state name
      state: () => ({}),
      template: () => html`<span class="v">b</span>`,
    });
    expect(result.kind).toBe('reload');
    expect(result.kind === 'reload' && result.reason).toMatch(/cssstate/i);
  });

  it('falls back to a full reload when a `cssStates` key is removed', () => {
    const tag = freshTag();
    defineView({
      tag,
      cssStates: { open: false, busy: true },
      state: () => ({}),
      template: () => html`<span class="v">a</span>`,
    });
    document.body.append(document.createElement(tag));

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      cssStates: { open: false }, // `busy` removed
      state: () => ({}),
      template: () => html`<span class="v">b</span>`,
    });
    expect(result.kind).toBe('reload');
    expect(result.kind === 'reload' && result.reason).toMatch(/cssstate/i);
  });

  it('does NOT reload when an unchanged `cssStates` name gets an altered initial-presence value (still hot-swaps)', () => {
    const tag = freshTag();
    defineView({
      tag,
      cssStates: { open: false },
      state: () => ({}),
      template: () => html`<span class="v">a</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      cssStates: { open: true }, // same name, flipped initial-presence value
      state: () => ({}),
      template: () => html`<span class="v">b</span>`,
    });
    expect(result.kind).toBe('swapped');
    expect(text(el)).toBe('b');
  });

  it('still hot-swaps an edit that touches neither the events nor the cssStates channel', () => {
    const tag = freshTag();
    defineView({
      tag,
      events: { ping: eventType({ cancelable: true }) },
      cssStates: { open: false },
      state: () => ({ n: signal(1) }),
      template: ({ n }) => html`<span class="v">a:${n()}</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el);

    const result = applyDefineViewHotUpdate(tag, {
      tag,
      events: { ping: eventType({ cancelable: true }) }, // byte-for-byte identical declarations
      cssStates: { open: false },
      state: () => ({ n: signal(1) }),
      template: ({ n }) => html`<span class="v">b:${n()}</span>`, // only the template changed
    });
    expect(result.kind).toBe('swapped'); // proves the gate does not regress into "always reload"
    expect(text(el)).toBe('b:1');
  });
});

// A swap refreshes only the instances connected at that moment. An element detached across one
// keeps the previous generation's state, controllers and disposers while the definition already
// points at the new template, so its next connect has to re-derive under the active generation
// before it renders (cached tabs, route panels and portal round-trips hit this in development).
describe('defineView HMR — instances detached during a swap', () => {
  type Host = ReactiveControllerHost & { addDisposer(dispose: () => void): void };

  /** One generation of a view whose lifecycle is logged: each `state()` call attaches a controller
   * and registers a disposer, and the template is a counter button. */
  const loggedGeneration = (tag: `${string}-${string}`, gen: number, log: string[]) => ({
    tag,
    state: (_inputs: unknown, host: Host) => {
      log.push(`gen${gen}:state`);
      host.addController({
        hostConnected: () => log.push(`gen${gen}:connected`),
        hostDisconnected: () => log.push(`gen${gen}:disconnected`),
      });
      host.addDisposer(() => log.push(`gen${gen}:disposed`));
      return { count: signal(0) };
    },
    template: ({ count }: { count: Signal<number> }) =>
      html`<button class="v" @click=${() => count.set(count() + 1)}>gen${gen}:${count()}</button>`,
  });

  const stateRuns = (log: readonly string[]): string[] => log.filter((e) => e.endsWith(':state'));

  it('an instance detached during a swap re-derives under the new generation on reconnect', () => {
    const tag = freshTag();
    let gen2Derived = 0;
    defineView({
      tag,
      state: () => ({ count: signal(0) }),
      template: ({ count }) =>
        html`<button @click=${() => count.set(count() + 1)}>v1:${count()}</button>`,
    });
    const live = document.createElement(tag);
    const detached = document.createElement(tag);
    document.body.append(live, detached);
    detached.querySelector('button')!.click(); // count = 1
    detached.remove();

    const makeGen2 = () => ({
      tag,
      state: () => {
        gen2Derived += 1;
        return { count: signal(0), label: signal('new') };
      },
      template: ({ count, label }: { count: Signal<number>; label: Signal<string> }) =>
        html`<button @click=${() => count.set(count() + 1)}>v2:${count()}:${label()}</button>`,
    });
    const result = applyDefineViewHotUpdate(tag, makeGen2());
    expect(result).toEqual({ kind: 'swapped', instances: 1, resetStateKeys: ['label'] });
    expect(text(live, 'button')).toBe('v2:0:new');
    expect(gen2Derived).toBe(1); // only the live instance: no state() side effects on a detached node

    expect(() => document.body.append(detached)).not.toThrow();
    expect(gen2Derived).toBe(2);
    expect(text(detached, 'button')).toBe('v2:1:new'); // count carried over, `label` derived
    detached.querySelector('button')!.click();
    expect(text(detached, 'button')).toBe('v2:2:new'); // the new handler drives the new state
    expect(text(live, 'button')).toBe('v2:0:new'); // an independent instance is untouched

    // Tracked as live again, exactly once: the next swap refreshes both in place.
    const next = applyDefineViewHotUpdate(tag, makeGen2());
    expect(next.kind === 'swapped' && next.instances).toBe(2);
    expect(text(detached, 'button')).toBe('v2:2:new');
  });

  it('cleans up the old generation exactly once when its terminal teardown already ran while detached', async () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView(loggedGeneration(tag, 1, log));
    const el = document.createElement(tag);
    document.body.append(el);
    el.remove();
    await Promise.resolve(); // generation 1's disposer runs at the end of this microtask
    expect(log).toEqual(['gen1:state', 'gen1:connected', 'gen1:disconnected', 'gen1:disposed']);

    expect(applyDefineViewHotUpdate(tag, loggedGeneration(tag, 2, log)).kind).toBe('swapped');
    document.body.append(el);
    // Nothing of generation 1 fires again, and generation 2 starts cleanly.
    expect(log.slice(4)).toEqual(['gen2:state', 'gen2:connected']);

    el.remove();
    await Promise.resolve();
    // Generation 2's disposer waited for its own removal instead of running at registration.
    expect(log.slice(6)).toEqual(['gen2:disconnected', 'gen2:disposed']);
  });

  it('cleans up the old generation exactly once when the element is re-attached before its teardown ran', async () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView(loggedGeneration(tag, 1, log));
    const el = document.createElement(tag);
    document.body.append(el);
    el.remove();
    expect(applyDefineViewHotUpdate(tag, loggedGeneration(tag, 2, log)).kind).toBe('swapped');
    document.body.append(el); // same task as the removal: generation 1's disposer is still pending
    expect(log).toEqual([
      'gen1:state',
      'gen1:connected',
      'gen1:disconnected',
      'gen1:disposed',
      'gen2:state',
      'gen2:connected',
    ]);

    await Promise.resolve(); // the removal's queued teardown sees a connected element and stands down
    expect(log).toHaveLength(6);

    el.remove();
    await Promise.resolve();
    expect(log.slice(6)).toEqual(['gen2:disconnected', 'gen2:disposed']);
  });

  it('re-derives once, under the latest generation, an instance detached across two swaps', () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView(loggedGeneration(tag, 1, log));
    const el = document.createElement(tag);
    document.body.append(el);
    el.querySelector('button')!.click(); // count = 1
    el.remove();

    expect(applyDefineViewHotUpdate(tag, loggedGeneration(tag, 2, log))).toMatchObject({
      kind: 'swapped',
      instances: 0,
    });
    expect(applyDefineViewHotUpdate(tag, loggedGeneration(tag, 3, log))).toMatchObject({
      kind: 'swapped',
      instances: 0,
    });
    document.body.append(el);

    expect(stateRuns(log)).toEqual(['gen1:state', 'gen3:state']); // generation 2 never ran for it
    expect(text(el)).toBe('gen3:1');
    expect(log.filter((e) => e.endsWith(':disposed'))).toEqual(['gen1:disposed']);
    expect(log.filter((e) => e.endsWith(':connected'))).toEqual([
      'gen1:connected',
      'gen3:connected',
    ]);
  });

  it('leaves a detached instance on its own generation across an incompatible swap, as it does a live one', () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView({ ...loggedGeneration(tag, 1, log), props: { label: 'a' } });
    const live = document.createElement(tag);
    const detached = document.createElement(tag);
    document.body.append(live, detached);
    detached.remove();

    const result = applyDefineViewHotUpdate(tag, {
      ...loggedGeneration(tag, 2, log),
      props: { label: 'a', extra: 'x' }, // a new declared input: not swappable in place
    });
    expect(result.kind).toBe('reload');
    expect(text(live)).toBe('gen1:0');

    expect(() => document.body.append(detached)).not.toThrow();
    expect(text(detached)).toBe('gen1:0'); // the same outcome as the live instance: untouched
    expect(stateRuns(log)).toEqual(['gen1:state', 'gen1:state']); // neither re-derived

    // The active generation did not move, so a later compatible swap refreshes both in place.
    const later = applyDefineViewHotUpdate(tag, {
      ...loggedGeneration(tag, 3, log),
      props: { label: 'a' },
    });
    expect(later.kind === 'swapped' && later.instances).toBe(2);
    expect(text(detached)).toBe('gen3:0');
  });

  it('reconnects a detached instance under the last applied generation when a later swap was incompatible', () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView({ ...loggedGeneration(tag, 1, log), props: { label: 'a' } });
    const el = document.createElement(tag);
    document.body.append(el);
    el.remove();

    expect(
      applyDefineViewHotUpdate(tag, {
        ...loggedGeneration(tag, 2, log),
        props: { label: 'a' },
      }).kind
    ).toBe('swapped');
    expect(
      applyDefineViewHotUpdate(tag, {
        ...loggedGeneration(tag, 3, log),
        props: { label: 'a', extra: 'x' },
      }).kind
    ).toBe('reload');
    document.body.append(el);

    expect(stateRuns(log)).toEqual(['gen1:state', 'gen2:state']); // the rejected edit never ran
    expect(text(el)).toBe('gen2:0');
  });

  it('derives an instance that was never connected before the swap under the new generation, once', () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView(loggedGeneration(tag, 1, log));
    const fresh = document.createElement(tag); // constructed, never connected

    expect(applyDefineViewHotUpdate(tag, loggedGeneration(tag, 2, log))).toMatchObject({
      kind: 'swapped',
      instances: 0,
    });
    document.body.append(fresh);
    expect(log).toEqual(['gen2:state', 'gen2:connected']); // no generation-1 work, no second derive
    expect(text(fresh)).toBe('gen2:0');

    // Tracked as live from now on: the next swap refreshes it in place.
    expect(applyDefineViewHotUpdate(tag, loggedGeneration(tag, 3, log))).toMatchObject({
      kind: 'swapped',
      instances: 1,
    });
    expect(text(fresh)).toBe('gen3:0');
  });

  it('does not re-derive an instance that reconnects under the generation it already runs', () => {
    const tag = freshTag();
    const log: string[] = [];
    defineView(loggedGeneration(tag, 1, log));
    const el = document.createElement(tag);
    document.body.append(el);
    el.querySelector('button')!.click(); // count = 1

    el.remove(); // a plain move: no swap in between
    document.body.append(el);
    expect(stateRuns(log)).toEqual(['gen1:state']);

    // A live swap re-derives the instance, so its recorded generation is the new one.
    expect(applyDefineViewHotUpdate(tag, loggedGeneration(tag, 2, log))).toMatchObject({
      kind: 'swapped',
      instances: 1,
    });
    el.remove();
    document.body.append(el);
    expect(stateRuns(log)).toEqual(['gen1:state', 'gen2:state']);
    expect(text(el)).toBe('gen2:1');
  });

  it('re-derives an instance whose live swap failed when it reconnects, instead of reusing its old state', () => {
    const tag = freshTag();
    const log: string[] = [];
    let failing = true;
    defineView(loggedGeneration(tag, 1, log));
    const el = document.createElement(tag);
    document.body.append(el);
    el.querySelector('button')!.click(); // count = 1

    const gen2 = loggedGeneration(tag, 2, log);
    const failed = applyDefineViewHotUpdate(tag, {
      ...gen2,
      state: (inputs: unknown, host: Host) => {
        const state = gen2.state(inputs, host);
        if (failing) throw new Error('boom in gen-2 state()');
        return state;
      },
    });
    expect(failed.kind).toBe('reload');

    el.remove();
    failing = false;
    expect(() => document.body.append(el)).not.toThrow();
    expect(text(el)).toBe('gen2:1'); // re-derived under generation 2, the count carried over
    expect(log).toEqual([
      'gen1:state',
      'gen1:connected',
      'gen1:disconnected', // the failed swap's teardown released generation 1 once
      'gen1:disposed',
      'gen2:state',
      'gen2:disposed', // the failed attempt's own disposer ran, its controller was dropped
      'gen2:state',
      'gen2:connected',
    ]);
  });

  it('retries the re-derive on the next connect when the new generation’s state() throws', async () => {
    const tag = freshTag();
    const log: string[] = [];
    let failing = true;
    defineView(loggedGeneration(tag, 1, log));
    const el = document.createElement(tag);
    document.body.append(el);
    el.remove();

    const gen2 = loggedGeneration(tag, 2, log);
    expect(
      applyDefineViewHotUpdate(tag, {
        ...gen2,
        state: (inputs: unknown, host: Host) => {
          const state = gen2.state(inputs, host);
          if (failing) throw new Error('boom in gen-2 state()');
          return state;
        },
      })
    ).toMatchObject({ kind: 'swapped', instances: 0 });

    expect(containedErrors(() => document.body.append(el))).toMatchObject([
      { message: 'boom in gen-2 state()' },
    ]);
    el.remove();
    failing = false;
    document.body.append(el);
    expect(text(el)).toBe('gen2:0');
    expect(log).toEqual([
      'gen1:state',
      'gen1:connected',
      'gen1:disconnected',
      'gen1:disposed',
      'gen2:state',
      'gen2:disposed', // the failed attempt: disposer ran, controller dropped, never acquired
      'gen2:state',
      'gen2:connected',
    ]);

    el.remove();
    await Promise.resolve();
    expect(log.slice(8)).toEqual(['gen2:disconnected', 'gen2:disposed']);
  });
});

describe('defineView HMR — opt-in only (default/production posture preserved)', () => {
  it('after uninstall, a second defineView(tag) throws the duplicate-tag collision default again', () => {
    uninstallDefineViewHotReload();
    const tag = freshTag();
    defineView({ tag, state: () => ({}), template: () => html`<i>ok</i>` });
    expect(() => defineView({ tag, state: () => ({}), template: () => html`<i>ok</i>` })).toThrow(
      tag
    );
    installDefineViewHotReload(); // restore for the afterEach symmetry
  });
});
