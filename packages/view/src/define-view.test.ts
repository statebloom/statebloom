// Coverage for the low-ceremony authoring factory. Verifies that the generated element
// renders on connect, re-renders on a signal write (surgical, effect-driven), and disposes its
// effect on disconnect so a post-removal write does not touch the DOM (the disposal assertion
// mirrors signals.test.ts / reactive-controller.test.ts: write after teardown, assert no update).
// The other defineView features each have their own file: `define-view-inputs.test.ts`,
// `define-view-render.test.ts`, `define-view-content.test.ts`, `define-view-cleanup.test.ts` and
// `define-view-channels.test.ts`.
import { afterEach, describe, expect, it } from 'vitest';
import { containedErrors } from './contained-errors.test.support.js';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { signal } from './signals.js';
import { defineView } from './define-view.js';
import {
  applyDefineViewHotUpdate,
  installDefineViewHotReload,
  uninstallDefineViewHotReload,
} from './define-view-hmr.js';
import { surfaceReactionErrors } from './reaction-errors.test.support.js';

// Registry-safe unique tags from @statebloom/testing's `freshTag()`, wrapped to produce the
// `sb-test-view-N` format used throughout this file.
const freshTag = (): `${string}-${string}` => statebloomFreshTag('sb-test-view');

// Every element this file connects directly to `document.body` (i.e. every site that isn't
// reconnecting an el @statebloom/testing already tracked from its first mount; see the "reconnect"
// comments below) goes through `mountElement(el, { parent: document.body })` instead of a bare
// `document.body.append(el)`. With an explicit `parent`, `mountElement` appends `el` there directly
// (no wrapper container), so the DOM shape is identical to a plain `document.body.append(el)`, but
// the fixture is tracked, so `cleanup()` removes it after each test.
afterEach(cleanup);

describe('defineView', () => {
  it('renders the template into the element light DOM on connect', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({ count: signal(5) }),
      template: ({ count }) => html`<span class="v">count is ${count()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('count is 5');
  });

  it('re-renders when a signal read in the template is written', () => {
    const tag = freshTag();
    const count = signal(0);
    defineView({
      tag,
      state: () => ({ count }),
      template: ({ count }) => html`<span class="v">${count()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('0');

    count.set(42);
    expect(el.querySelector('.v')?.textContent).toBe('42');
  });

  it('disposes its render effect on disconnect — a post-removal write does not update the DOM', () => {
    const tag = freshTag();
    const count = signal(1);
    defineView({
      tag,
      state: () => ({ count }),
      template: ({ count }) => html`<span class="v">${count()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('1');

    el.remove(); // disconnectedCallback disposes the effect
    count.set(999);
    expect(el.querySelector('.v')?.textContent).toBe('1'); // frozen at last render
  });

  it('gives each element instance its own state()', () => {
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({ count: signal(0) }),
      template: ({ count }) =>
        html`<button @click=${() => count.set(count() + 1)}>${count()}</button>`,
    });
    const a = document.createElement(tag);
    const b = document.createElement(tag);
    mountElement(a, { parent: document.body });
    mountElement(b, { parent: document.body });
    a.querySelector('button')!.click();
    // Whitespace-normalized: this template's surrounding ternary can cross oxfmt's printWidth, and
    // the reflow's indentation is a real lit-html text node, so an exact `.toBe(...)` would fail on a
    // formatting-only change. This is the same normalization `@statebloom/testing`'s
    // `renderSnapshot` applies to every text node it serializes.
    const buttonText = (el: Element): string | undefined =>
      el.querySelector('button')?.textContent?.replaceAll(/\s+/g, ' ').trim();
    expect(buttonText(a)).toBe('1');
    expect(buttonText(b)).toBe('0'); // independent instance state
  });

  // `undefined` is a legal `state()` result (a view that only attaches controllers), so it cannot
  // double as the "state() has not run yet" sentinel; if it did, each move would re-run `state()`
  // and stack another controller.
  it('runs state() once per element even when it returns undefined', () => {
    let stateRuns = 0;
    let connects = 0;
    const tag = freshTag();
    defineView({
      tag,
      state: (_inputs, host) => {
        stateRuns += 1;
        host.addController({
          hostConnected: () => {
            connects += 1;
          },
        });
      },
      template: () => html`<span>static</span>`,
    });
    const a = document.createElement('div');
    const b = document.createElement('div');
    mountElement(a, { parent: document.body });
    mountElement(b, { parent: document.body });
    const el = document.createElement(tag);
    a.append(el);
    expect([stateRuns, connects]).toEqual([1, 1]);
    b.append(el); // move #1
    a.append(el); // move #2
    // state() ran once; the single controller saw three connect edges.
    expect([stateRuns, connects]).toEqual([1, 3]);
  });

  it('retries a state() that threw on the next connect', () => {
    let fail = true;
    let stateRuns = 0;
    const tag = freshTag();
    defineView({
      tag,
      state: () => {
        stateRuns += 1;
        if (fail) throw new Error('not ready');
      },
      template: () => html`<span class="v">ok</span>`,
    });
    const el = document.createElement(tag);
    expect(() => surfaceReactionErrors(() => mountElement(el, { parent: document.body }))).toThrow(
      'not ready'
    );
    el.remove();
    fail = false;
    document.body.append(el); // reconnect the same tracked el (see this file's header)
    expect(stateRuns).toBe(2); //
    expect(el.querySelector('.v')?.textContent).toBe('ok');
  });

  it('a retried state() does not keep controllers attached by the failed attempt', () => {
    let fail = true;
    let attempts = 0;
    let selfRemoved = 0;
    const events: string[] = [];
    const tag = freshTag();
    defineView({
      tag,
      state: (_i, host) => {
        attempts += 1;
        const mine = { hostConnected: () => events.push(`mine${attempts}`) };
        host.addController(mine);
        const gone = { hostConnected: () => (selfRemoved += 1) };
        host.addController(gone);
        host.removeController(gone);
        if (fail) throw new Error('not ready');
      },
      template: () => html`<span class="v">ok</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & {
      addController(c: object): void;
    };
    el.addController({
      hostConnected: () => events.push('ext+'),
      hostDisconnected: () => events.push('ext-'),
    });
    expect(() => surfaceReactionErrors(() => mountElement(el, { parent: document.body }))).toThrow(
      'not ready'
    );
    expect(events).toEqual([]); // nothing acquired, nothing released
    el.remove();
    fail = false;
    document.body.append(el);
    expect(events).toEqual(['ext+', 'mine2']);
    expect(selfRemoved).toBe(0);
    el.remove();
    expect(events).toEqual(['ext+', 'mine2', 'ext-']); // one release, no doubled edges
  });

  it('a throwing HMR re-derive leaves no controllers from the failed attempt', () => {
    installDefineViewHotReload();
    try {
      const tag = freshTag();
      let connects = 0;
      const makeOpts = (fail: boolean) => ({
        tag,
        state: (_i: unknown, host: { addController(c: object): void }): void => {
          host.addController({ hostConnected: () => (connects += 1) });
          if (fail) throw new Error('bad swap');
        },
        template: () => html`<span class="v">x</span>`,
      });
      defineView(makeOpts(false));
      const el = document.createElement(tag);
      mountElement(el, { parent: document.body });
      expect(connects).toBe(1);
      // A throwing re-derive is reported as `reload`; the instance is left torn down on its
      // previous generation's state. The failed attempt's controller must not stay attached.
      expect(applyDefineViewHotUpdate(tag, makeOpts(true)).kind).toBe('reload');
      connects = 0;
      el.remove();
      // The reconnect retries the swapped-in `state()` (the instance never derived it), which
      // throws again; neither attempt leaves a controller behind to be acquired.
      expect(containedErrors(() => document.body.append(el))).toMatchObject([
        { message: 'bad swap' },
      ]);
      expect(connects).toBe(0);
      // The edit that fixes it reaches the element, with exactly one controller.
      expect(applyDefineViewHotUpdate(tag, makeOpts(false)).kind).toBe('swapped');
      expect(connects).toBe(1);
    } finally {
      uninstallDefineViewHotReload();
    }
  });

  it('still re-derives a state() that returns undefined on an HMR swap', () => {
    installDefineViewHotReload();
    try {
      const tag = freshTag();
      const runs: string[] = [];
      const makeOpts = (gen: string) => ({
        tag,
        state: (): void => {
          runs.push(gen);
        },
        template: () => html`<span class="v">${gen}</span>`,
      });
      defineView(makeOpts('gen1'));
      const el = document.createElement(tag);
      mountElement(el, { parent: document.body });
      expect(applyDefineViewHotUpdate(tag, makeOpts('gen2')).kind).toBe('swapped');
      expect(runs).toEqual(['gen1', 'gen2']); //
      expect(el.querySelector('.v')?.textContent).toBe('gen2');
    } finally {
      uninstallDefineViewHotReload();
    }
  });

  it('returns the generated class and registers it under the given tag', () => {
    const tag = freshTag();
    const Cls = defineView({
      tag,
      state: () => ({}),
      template: () => html`<i>ok</i>`,
    });
    expect(customElements.get(tag)).toBe(Cls);
  });

  // Each `defineView` call builds a new anonymous class, even with identical state/template, so a
  // second call against the same tag is a collision (a different constructor), not idempotency
  // (`defineElement`'s same-ctor no-op requires referential equality, which two separately built
  // classes never have). It throws by default in dev/test, like any other `defineElement`
  // collision; `define-element.test.ts` covers the full default policy, and this proves the
  // delegation holds through `defineView`.
  it('throws by default (dev/test) when a second defineView call targets the same tag', () => {
    const tag = freshTag();
    const Cls = defineView({
      tag,
      state: () => ({}),
      template: () => html`<i>ok</i>`,
    });
    expect(() => defineView({ tag, state: () => ({}), template: () => html`<i>ok</i>` })).toThrow(
      tag
    );
    expect(customElements.get(tag)).toBe(Cls); // first registration still wins; no clobber
  });

  it('defers registration to the caller when no tag is given', () => {
    const Cls = defineView({ state: () => ({}), template: () => html`<i>x</i>` });
    const tag = freshTag();
    customElements.define(tag, Cls); // caller-owned registration: no module side-effect
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('i')?.textContent).toBe('x');
  });

  // ADR-0006 §2: a collision (a different constructor already holding the tag) throws in
  // dev/test (the default) via the shared `defineElement` authority, instead of silently no-op'ing.
  it('throws by default (dev/test) when a tag is already registered under a different constructor', () => {
    const tag = freshTag();
    customElements.define(tag, class extends HTMLElement {}); // a different, pre-existing constructor

    expect(() => defineView({ tag, state: () => ({}), template: () => html`<i>ok</i>` })).toThrow(
      tag
    );
  });
});

describe('defineView tag type', () => {
  it('rejects a tag without a dash at compile time, which the registry would reject at run time', () => {
    const options = {
      state: () => ({}),
      template: () => html`<p>no dash</p>`,
    };
    // @ts-expect-error a custom-element name needs a dash
    expect(() => defineView({ ...options, tag: 'counter' })).toThrow();
    // A tag widened to `string` is rejected too: it may lack the dash.
    const widened: string = freshTag();
    // @ts-expect-error a `string` is not known to contain a dash
    defineView({ ...options, tag: widened });
    expect(customElements.get(widened)).toBeDefined();
  });
});
