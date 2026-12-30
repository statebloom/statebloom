import { afterEach, describe, expect, it } from 'vitest';
import { html } from 'lit-html';
import { signal } from './signals.js';
import {
  defineView,
  setDefineViewInstrumentationHook,
  type DefineViewInstrumentationTarget,
} from './define-view.js';
import {
  DefineViewInstrumentationController,
  getInspectableComponents,
  installDefineViewProfiler,
  resetInspectables,
  subscribeInspectable,
} from './define-view-instrumentation.js';
import { getRenderStats, resetRenderStats } from './render-profiler.js';

let tagSeq = 0;
const freshTag = (): `${string}-${string}` => `sb-instr-view-${tagSeq++}`;

afterEach(() => {
  document.body.replaceChildren();
  setDefineViewInstrumentationHook(null);
});

/** Install a hook that captures every target the seam emits, for assertions. */
function captureTargets(): DefineViewInstrumentationTarget[] {
  const targets: DefineViewInstrumentationTarget[] = [];
  setDefineViewInstrumentationHook((t) => targets.push(t));
  return targets;
}

describe('defineView instrumentation contract', () => {
  it('emits a target named after the tag, with input metadata (no values)', () => {
    const targets = captureTargets();
    const tag = freshTag();
    defineView({
      tag,
      devtools: { redact: ['secret'] },
      props: { count: 0, label: 'hi' },
      properties: { secret: '', rows: [] as number[] },
      state: () => ({ n: signal(1) }),
      template: () => html`<span>x</span>`,
    });
    document.body.append(document.createElement(tag));

    expect(targets).toHaveLength(1);
    const target = targets[0]!;
    expect(target.name).toBe(tag);

    const inputs = target.describeInputs();
    expect(inputs).toContainEqual({
      channel: 'attribute',
      name: 'count',
      type: 'number',
      attribute: { constraint: 'none', name: 'count', reflect: false },
    });
    expect(inputs).toContainEqual({
      channel: 'attribute',
      name: 'label',
      type: 'string',
      attribute: { constraint: 'none', name: 'label', reflect: false },
    });
    expect(inputs).toContainEqual({ channel: 'property', name: 'secret', type: 'string' });
    expect(inputs).toContainEqual({ channel: 'property', name: 'rows', type: 'object' });
  });

  it('describeState is empty before connect and reports signal fields after connect', () => {
    const targets = captureTargets();
    const tag = freshTag();
    defineView({
      tag,
      state: () => ({ count: signal(3), plain: 'text' }),
      template: ({ count }) => html`<span>${count()}</span>`,
    });
    const el = document.createElement(tag);
    const target = targets[0]!;
    expect(target.describeState()).toEqual([]); // constructed, not yet connected

    document.body.append(el);
    const state = target.describeState();
    expect(state).toContainEqual({ isSignal: true, name: 'count', type: 'number' });
    expect(state).toContainEqual({ isSignal: false, name: 'plain', type: 'string' });
  });

  it('peekInput/peekState return read-only values, redaction sentinel, and unavailable', () => {
    const targets = captureTargets();
    const tag = freshTag();
    defineView({
      tag,
      devtools: { redact: ['token'] },
      properties: { token: 'sk-123', visible: 'ok' },
      state: () => ({ count: signal(7) }),
      template: () => html`<span>x</span>`,
    });
    const el = document.createElement(tag);
    const target = targets[0]!;
    expect(target.peekState('count')).toEqual({ kind: 'unavailable' }); // pre-connect

    document.body.append(el);
    expect(target.peekInput('visible')).toEqual({ kind: 'value', value: 'ok' });
    expect(target.peekInput('token')).toEqual({ kind: 'redacted' });
    expect(target.peekInput('nope')).toEqual({ kind: 'unavailable' });
    expect(target.peekState('count')).toEqual({ kind: 'value', value: 7 });
  });

  it('names tag-less definitions with a stable synthetic label', () => {
    const targets = captureTargets();
    const Ctor = defineView({
      state: () => ({ n: signal(0) }),
      template: () => html`<span>x</span>`,
    });
    customElements.define(freshTag(), Ctor);
    document.body.append(new Ctor());
    expect(targets[0]!.name).toMatch(/^unnamed-view-\d+$/);
  });
});

describe('defineView instrumentation module', () => {
  afterEach(() => {
    installDefineViewProfiler(false);
    resetInspectables();
    resetRenderStats();
    document.body.replaceChildren();
  });

  it('makes a connected defineView appear in render metrics under its name', () => {
    installDefineViewProfiler();
    const tag = freshTag();
    defineView({ tag, state: () => ({ n: signal(0) }), template: () => html`<span>x</span>` });
    document.body.append(document.createElement(tag));
    expect(getRenderStats().find((s) => s.name === tag)?.count).toBeGreaterThanOrEqual(1);
  });

  it('registers per-instance inspectables and deregisters on disconnect', () => {
    installDefineViewProfiler();
    const tag = freshTag();
    defineView({ tag, state: () => ({ n: signal(0) }), template: () => html`<span>x</span>` });
    const a = document.createElement(tag);
    const b = document.createElement(tag);
    document.body.append(a, b);
    expect(getInspectableComponents().filter((c) => c.name === tag)).toHaveLength(2);

    a.remove();
    expect(getInspectableComponents().filter((c) => c.name === tag)).toHaveLength(1);
  });

  it('re-registers the same instance on reconnect', () => {
    installDefineViewProfiler();
    const tag = freshTag();
    defineView({ tag, state: () => ({ n: signal(0) }), template: () => html`<span>x</span>` });
    const el = document.createElement(tag);
    document.body.append(el);
    const id = getInspectableComponents().find((c) => c.name === tag)!.instanceId;
    el.remove();
    expect(getInspectableComponents().find((c) => c.name === tag)).toBeUndefined();
    document.body.append(el);
    expect(getInspectableComponents().find((c) => c.name === tag)?.instanceId).toBe(id);
  });

  it('records ONE render per committed flush under a coalescing scheduler', async () => {
    installDefineViewProfiler();
    let queued: (() => void) | null = null;
    const tag = freshTag();
    const n = signal(0);
    defineView({
      tag,
      schedule: (flush) => {
        queued = flush;
      },
      state: () => ({ n }),
      template: ({ n }) => html`<span>${n()}</span>`,
    });
    const el = document.createElement(tag);
    document.body.append(el); // first (connect) commit is queued
    queued!();
    resetRenderStats();

    n.set(1);
    n.set(2);
    n.set(3); // three template computes, one pending commit
    queued!(); // single commit
    expect(getRenderStats().find((s) => s.name === tag)?.count).toBe(1);
  });

  it('hook unset → no controller, no metrics, no registry entry (zero-cost path)', () => {
    // installDefineViewProfiler is not called in this test.
    const tag = freshTag();
    defineView({ tag, state: () => ({ n: signal(0) }), template: () => html`<span>x</span>` });
    document.body.append(document.createElement(tag));
    expect(getInspectableComponents()).toEqual([]);
    expect(getRenderStats()).toEqual([]);
  });

  it('subscribeInspectable notifies on register/deregister and stops after unsubscribe', async () => {
    installDefineViewProfiler();
    const counts: number[] = [];
    const unsub = subscribeInspectable((cs) => counts.push(cs.length));
    const tag = freshTag();
    defineView({ tag, state: () => ({ n: signal(0) }), template: () => html`<span>x</span>` });
    const el = document.createElement(tag);
    document.body.append(el); // +1
    await Promise.resolve();
    el.remove(); // back to 0
    await Promise.resolve();
    unsub();
    document.body.append(document.createElement(tag)); // no notification
    await Promise.resolve();
    expect(counts).toEqual([1, 0]);
  });

  it('coalesces the notifications of N synchronous connects into one, with the full list', async () => {
    installDefineViewProfiler();
    const counts: number[] = [];
    const unsub = subscribeInspectable((cs) => counts.push(cs.length));
    const tag = freshTag();
    defineView({ tag, state: () => ({ n: signal(0) }), template: () => html`<span>x</span>` });
    for (let i = 0; i < 20; i += 1) document.body.append(document.createElement(tag));
    expect(counts).toEqual([]);
    await Promise.resolve();
    expect(counts).toEqual([20]);
    unsub();
  });

  it('drops an instance from the registry when its element disconnects', () => {
    installDefineViewProfiler();
    const tag = freshTag();
    defineView({ tag, state: () => ({ n: signal(0) }), template: () => html`<span>x</span>` });
    const el = document.createElement(tag);
    document.body.append(el);
    expect(getInspectableComponents()).toHaveLength(1);
    el.remove();
    expect(getInspectableComponents()).toEqual([]);
  });

  it('DefineViewInstrumentationController times flushes and (de)registers via direct calls', () => {
    const target: DefineViewInstrumentationTarget = {
      addController: () => {},
      describeInputs: () => [],
      describeState: () => [],
      name: 'direct-target',
      peekInput: () => ({ kind: 'unavailable' }),
      peekState: () => ({ kind: 'unavailable' }),
      renderCauses: () => [],
    };
    let clock = 0;
    const controller = new DefineViewInstrumentationController(target, { now: () => clock });

    controller.hostConnected?.();
    expect(getInspectableComponents().find((c) => c.name === 'direct-target')).toBeDefined();

    clock = 5;
    controller.hostUpdate?.();
    clock = 8;
    controller.hostUpdated?.();
    expect(getRenderStats().find((s) => s.name === 'direct-target')).toMatchObject({
      count: 1,
      lastMs: 3,
    });

    controller.hostDisconnected?.();
    expect(getInspectableComponents().find((c) => c.name === 'direct-target')).toBeUndefined();
  });
});

import * as dev from './dev.js';

describe('the /dev entry', () => {
  it('exports the dev instrumentation API but not the internal hook setter', () => {
    expect(typeof dev.installDefineViewProfiler).toBe('function');
    expect(typeof dev.installRuntimeProfiler).toBe('function');
    expect(typeof dev.getInspectableComponents).toBe('function');
    expect(typeof dev.subscribeInspectable).toBe('function');
    expect('setDefineViewInstrumentationHook' in dev).toBe(false);
  });
});
