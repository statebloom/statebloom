// @vitest-environment happy-dom
// Node only: forces garbage collection through `node:v8`.
// Consumer-level proofs for the signals core through defineView: the error-recovery contract — a
// template reading a computed that failed and then recovered to its pre-error value must repaint
// with the independent state that changed in the meantime — and the release of derived computeds —
// a view's `state()` computed over a longer-lived signal must not stay reachable from that signal
// once the view unmounts.
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { containedErrors } from './contained-errors.test.support.js';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { computed, signal } from './signals.js';
import { defineView } from './define-view.js';

afterEach(cleanup);

describe('defineView — derived computeds over a long-lived signal are released on unmount', () => {
  setFlagsFromString('--expose-gc');
  const collectGarbage = runInNewContext('gc') as () => void;
  // Real macrotask turns, not fake timers: a WeakRef target stays alive until the job that created
  // or dereferenced it ends, so `deref()` only means something after yielding to the event loop.
  const settleAndCollect = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 0);
      await promise;
      collectGarbage();
    }
  };

  const theme = signal('light'); // app-lifetime: a store field, a context value, a route

  const mountAndRemove = (tag: string, count: number): Array<WeakRef<HTMLElement>> => {
    const refs: Array<WeakRef<HTMLElement>> = [];
    const container = document.createElement('div');
    mountElement(container, { parent: document.body });
    for (let i = 0; i < count; i++) {
      const el = document.createElement(tag);
      container.append(el);
      refs.push(new WeakRef(el));
    }
    container.replaceChildren();
    return refs;
  };

  const alive = (refs: ReadonlyArray<WeakRef<object>>): number =>
    refs.filter((ref) => ref.deref() !== undefined).length;

  it('nothing of a removed element stays reachable from a signal its state derives from', async () => {
    const controlStates: Array<WeakRef<object>> = [];
    const controlTag = statebloomFreshTag('sb-test-release-control');
    defineView({
      tag: controlTag,
      props: { label: 'x' },
      state: ({ label }) => {
        const state = { className: computed(() => `local ${label()}`) };
        controlStates.push(new WeakRef(state.className));
        return state;
      },
      template: ({ className }) => html`<span class=${`${theme()} ${className()}`}></span>`,
    });

    const derivedStates: Array<WeakRef<object>> = [];
    const derivedTag = statebloomFreshTag('sb-test-release-derived');
    defineView({
      tag: derivedTag,
      props: { label: 'x' },
      // The shape the `state` docs describe: signals plus derived computeds.
      state: ({ label }) => {
        const state = { className: computed(() => `${theme()} ${label()}`) };
        derivedStates.push(new WeakRef(state.className));
        return state;
      },
      template: ({ className }) => html`<span class=${className()}></span>`,
    });

    const hostTag = statebloomFreshTag('sb-test-release-host');
    defineView({
      tag: hostTag,
      // The derivation reads the host itself (its dataset), so retaining it retains the element.
      state: (_inputs, host) => ({
        className: computed(() => `${theme()} ${host.dataset['density'] ?? 'cozy'}`),
      }),
      template: ({ className }) => html`<span class=${className()}></span>`,
    });

    const controlElements = mountAndRemove(controlTag, 50);
    const derivedElements = mountAndRemove(derivedTag, 50);
    const hostElements = mountAndRemove(hostTag, 50);
    await settleAndCollect();

    // Control: with only element-local sources, a removed element and its computed are collected.
    expect([alive(controlElements), alive(controlStates)]).toEqual([0, 0]);
    expect({
      derivedComputeds: alive(derivedStates),
      derivedElements: alive(derivedElements),
      hostElements: alive(hostElements),
    }).toEqual({ derivedComputeds: 0, derivedElements: 0, hostElements: 0 });
  });

  it('a write to the signal does not walk the computeds of unmounted views', () => {
    const tag = statebloomFreshTag('sb-test-release-walk');
    defineView({
      tag,
      props: { label: 'x' },
      state: ({ label }) => ({ className: computed(() => `${theme()} ${label()}`) }),
      template: ({ className }) => html`<span class=${className()}></span>`,
    });
    mountAndRemove(tag, 50);
    // `set` snapshots the signal's observers before colouring them: the first array built during
    // the write is its observer walk.
    const from = vi.spyOn(Array, 'from');
    try {
      theme.set(theme.peek() === 'light' ? 'dark' : 'light');
      const walk = from.mock.results[0];
      expect(walk?.type === 'return' ? (walk.value as unknown[]).length : -1).toBe(0);
    } finally {
      from.mockRestore();
    }
  });
});

describe('defineView — a view connected by a parent render is not owned by it', () => {
  it("keeps a child view rendering after its parent's render effect re-runs", () => {
    const childText = signal('A');
    const parentTick = signal(0);
    const childTag = statebloomFreshTag('sb-test-owned-child');
    defineView({
      tag: childTag,
      state: () => ({}),
      template: () => html`<span class="child">${childText()}</span>`,
    });
    const child = document.createElement(childTag);
    const parentTag = statebloomFreshTag('sb-test-owned-parent');
    defineView({
      tag: parentTag,
      state: () => ({}),
      // The child connects during this render, i.e. inside the parent's render effect; later renders
      // keep the same node in place.
      template: () => html`<p data-tick=${parentTick()}>${child}</p>`,
    });
    const parent = document.createElement(parentTag);
    mountElement(parent, { parent: document.body });
    const text = (): string | null | undefined => parent.querySelector('.child')?.textContent;
    expect(text()).toBe('A');

    parentTick.set(1); // the parent re-renders; the same child element stays connected
    childText.set('B');
    expect(text()).toBe('B');
  });
});

describe('defineView — a view connected by a parent render runs its lifecycle untracked', () => {
  // The child element is inserted by the parent's template, so its connect and disconnect run
  // synchronously inside the parent's render effect.
  const mountParent = (template: () => unknown): HTMLElement => {
    const parentTag = statebloomFreshTag('sb-test-untracked-parent');
    defineView({ tag: parentTag, state: () => ({}), template: () => template() as never });
    const parent = document.createElement(parentTag);
    mountElement(parent, { parent: document.body });
    return parent;
  };

  it('a child whose state() writes a signal the parent template read renders without ReactiveCycleError', () => {
    const pageTitle = signal('Home');
    const route = signal('home');
    const childTag = statebloomFreshTag('sb-test-untracked-child');
    defineView({
      tag: childTag,
      state: () => {
        pageTitle.set('Settings');
        return {};
      },
      template: () => html`<p class="c">settings</p>`,
    });
    const child = document.createElement(childTag);
    const parent = mountParent(
      () =>
        html`<h1>${pageTitle()}</h1>
          ${route() === 'settings' ? child : ''}`
    );

    expect(() => route.set('settings')).not.toThrow();
    expect(pageTitle()).toBe('Settings');
    expect(child.querySelector('.c')?.textContent).toBe('settings');
    expect(parent.querySelector('h1')?.textContent).toBe('Settings');
  });

  it("a child controller's hostConnected/hostDisconnected may write a signal the parent template read", () => {
    const registered = signal(0);
    const show = signal(true);
    const childTag = statebloomFreshTag('sb-test-untracked-ctrl-child');
    defineView({
      tag: childTag,
      state: (_inputs, host) => {
        host.addController({
          hostConnected: () => registered.set(registered.peek() + 1),
          hostDisconnected: () => registered.set(registered.peek() - 1),
        });
        return {};
      },
      template: () => html`<p>child</p>`,
    });
    const child = document.createElement(childTag);
    const parent = mountParent(
      () => html`<span class="n">${registered()}</span>${show() ? child : ''}`
    );
    expect(registered()).toBe(1);
    expect(parent.querySelector('.n')?.textContent).toBe('1');

    expect(() => show.set(false)).not.toThrow();
    expect(registered()).toBe(0);
    expect(parent.querySelector('.n')?.textContent).toBe('0');
  });

  it('a child state() read does not re-render the parent', () => {
    const childInput = signal(1);
    let parentRenders = 0;
    const childTag = statebloomFreshTag('sb-test-untracked-read-child');
    defineView({
      tag: childTag,
      state: () => ({ initial: childInput() }),
      template: ({ initial }) => html`<p>${initial}</p>`,
    });
    const child = document.createElement(childTag);
    mountParent(() => {
      parentRenders += 1;
      return html`<div>${child}</div>`;
    });
    expect(parentRenders).toBe(1);

    childInput.set(2);
    expect(parentRenders).toBe(1);
  });
});

describe('defineView — computed recovering to its pre-error value', () => {
  it('repaints the label that changed during the failure once the computed recovers', () => {
    const tag = statebloomFreshTag('sb-test-recover');
    const label = signal('A');
    const s = signal(1);
    const c = computed(() => {
      if (s() === 2) throw new Error('bad');
      return 10;
    });
    defineView({
      tag,
      state: () => ({ label, c }),
      template: ({ label, c }) => html`<span class="v">${label()}|${c()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    const text = (): string | null | undefined => el.querySelector('.v')?.textContent;
    expect(text()).toBe('A|10');

    const errors = containedErrors(() => {
      s.set(2);
      label.set('B');
    });
    expect(errors).toMatchObject([{ message: 'bad' }, { message: 'bad' }]);
    expect(el.textContent).toBe(''); // the element shows nothing while its template cannot render

    s.set(3); // c recovers to 10, equal to its pre-error cache
    expect(text()).toBe('B|10');
  });
});
