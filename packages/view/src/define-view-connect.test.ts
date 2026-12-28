// A `defineView` element that is removed or moved by its own connect: by a signal its `state()` writes,
// by a child that connects during the first render, by a focus listener. Whatever the order, a detached
// element holds nothing, and a connected one has one render effect.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { html, nothing } from 'lit-html';
import { Directive, directive } from 'lit-html/directive.js';
import { defineView, type DefineViewOptions } from './define-view.js';
import { installDefineViewHotReload, uninstallDefineViewHotReload } from './define-view-hmr.js';
import { inspectNode, signal } from './signals.js';

const freshTag = (): `${string}-${string}` => statebloomFreshTag('sb-test-connect');

afterEach(cleanup);

class ReadInCommitDirective extends Directive {
  render(read: () => string): string {
    return read();
  }
}
/** Calls `read` during the commit, not while `template()` runs. */
const readInCommit = directive(ReadInCommitDirective);

/** What one guarded element acquired, released and evaluated. */
class Ledger {
  connected = 0;
  disconnected = 0;
  disposed = 0;
  states = 0;
  templates = 0;
}

type Schedule = DefineViewOptions<object>['schedule'];

/** Define `tag` as a view that reads `tick` and records what it does in the returned ledger. */
function defineGuard(
  tag: `${string}-${string}`,
  tick: () => number,
  steps: { readonly content?: () => unknown; readonly schedule?: Schedule; state?(): void }
): Ledger {
  const ledger = new Ledger();
  defineView({
    tag,
    ...(steps.schedule !== undefined && { schedule: steps.schedule }),
    state: (_inputs, host) => {
      ledger.states += 1;
      host.addDisposer(() => {
        ledger.disposed += 1;
      });
      host.addController({
        hostConnected: () => {
          ledger.connected += 1;
        },
        hostDisconnected: () => {
          ledger.disconnected += 1;
        },
      });
      steps.state?.();
      return {};
    },
    template: () => {
      ledger.templates += 1;
      return html`<b>${tick()}</b>${steps.content?.()}`;
    },
  });
  return ledger;
}

/** A parent that shows `guard` for as long as `session` is set. */
function mountParent(guard: Element, session: () => boolean): HTMLElement {
  const tag = freshTag();
  defineView({
    tag,
    state: () => ({}),
    template: () => html`<main>${session() ? guard : nothing}</main>`,
  });
  const parent = document.createElement(tag);
  mountElement(parent, { parent: document.body });
  return parent;
}

/** An element that runs `act` when it connects. */
function onConnect(act: () => void): HTMLElement {
  const tag = freshTag();
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback(): void {
        act();
      }
    }
  );
  return document.createElement(tag);
}

describe('defineView — an element removed while it is connecting', () => {
  it('holds nothing when a signal written in its state() removes it', async () => {
    const session = signal(true);
    const tick = signal(0);
    const tag = freshTag();
    const guard = document.createElement(tag); // upgraded below, outside any flush
    mountParent(guard, session);
    const ledger = defineGuard(tag, tick, { state: () => session.set(false) });

    expect(guard.isConnected).toBe(false);
    await Promise.resolve();
    tick.set(1);
    expect(ledger).toMatchObject({ connected: 0, disconnected: 0, disposed: 1, templates: 0 });
  });

  it('holds nothing when a child that connects in the first render removes it', async () => {
    const session = signal(true);
    const tick = signal(0);
    const tag = freshTag();
    const guard = document.createElement(tag);
    mountParent(guard, session);
    const child = onConnect(() => session.set(false));
    const ledger = defineGuard(tag, tick, { content: () => child });

    expect(guard.isConnected).toBe(false);
    await Promise.resolve();
    tick.set(1);
    expect(ledger).toMatchObject({ disposed: 1, templates: 1 });
    expect(ledger.connected).toBe(ledger.disconnected);
  });

  it('holds nothing when a child removes it directly, and connects in full when it comes back', async () => {
    const tick = signal(0);
    const tag = freshTag();
    let remove = true;
    const child = onConnect(() => {
      if (remove) guard.remove();
    });
    const ledger = defineGuard(tag, tick, { content: () => child });
    const guard = document.createElement(tag);
    mountElement(guard, { parent: document.body });
    await Promise.resolve();
    tick.set(1);
    expect(ledger).toMatchObject({ connected: 0, disposed: 1, templates: 1 });

    remove = false;
    document.body.append(guard);
    expect(ledger).toMatchObject({ connected: 1, states: 1, templates: 2 });
    tick.set(2);
    expect(ledger.templates).toBe(3);
    expect(guard.querySelector('b')?.textContent).toBe('2');
  });

  it('does not run state() for an element that is out of the document again when its turn comes', () => {
    const tick = signal(0);
    const tag = freshTag();
    const ledger = defineGuard(tag, tick, {});
    const host = document.createElement('div');
    mountElement(host, { parent: document.body });
    const late = document.createElement(tag);
    const first = onConnect(() => late.remove());
    // Both are inserted before either connects, so `late` connects after `first` removed it.
    host.append(first, late);
    tick.set(1);
    expect(ledger).toMatchObject({ connected: 0, states: 0, templates: 0 });
  });

  it('stops tracking a deferred commit during which it was removed', async () => {
    const read = signal('a');
    let reads = 0;
    const flushes: Array<() => void> = [];
    const tag = freshTag();
    const child = onConnect(() => guard.remove());
    defineView({
      tag,
      schedule: (flush) => flushes.push(flush),
      state: () => ({}),
      template: () =>
        html`${readInCommit(() => {
          reads += 1;
          return read();
        })}${child}`,
    });
    const guard = document.createElement(tag);
    mountElement(guard, { parent: document.body });
    flushes.shift()!();
    expect([guard.isConnected, reads]).toEqual([false, 1]);
    expect(inspectNode(read)?.dependents.length).toBe(0);
  });
});

describe('defineView — an element removed by a hot update', () => {
  it.each(['state', 'render'] as const)('holds nothing (%s)', async (phase) => {
    installDefineViewHotReload();
    try {
      const tick = signal(0);
      const tag = freshTag();
      defineGuard(tag, tick, {});
      const guard = document.createElement(tag);
      mountElement(guard, { parent: document.body });
      const child = onConnect(() => guard.remove());
      const next = defineGuard(tag, tick, {
        content: () => (phase === 'render' ? child : nothing),
        state: () => {
          if (phase === 'state') guard.remove();
        },
      });
      await Promise.resolve();
      tick.set(1);
      expect(next).toMatchObject({ connected: 0, disposed: 1, states: 1 });
      expect(next.templates).toBe(phase === 'render' ? 1 : 0);
    } finally {
      uninstallDefineViewHotReload();
    }
  });
});

describe('defineView — a focus restored by the connect', () => {
  it('holds nothing when a focus listener removes the element', async () => {
    const tick = signal(0);
    const tag = freshTag();
    const guard = document.createElement(tag);
    const input = document.createElement('input');
    guard.append(input);
    mountElement(guard, { parent: document.body });
    input.focus();
    input.addEventListener('focus', () => guard.remove());
    const ledger = defineGuard(tag, tick, { content: () => input });
    expect(guard.isConnected).toBe(false);
    await Promise.resolve();
    tick.set(1);
    expect(ledger).toMatchObject({ connected: 1, disconnected: 1, disposed: 1, templates: 1 });
  });
});

describe('defineView — an element moved while it is connecting', () => {
  it.each(['state', 'render'] as const)('has one state and one effect (%s)', async (phase) => {
    const tick = signal(0);
    const tag = freshTag();
    const target = document.createElement('div');
    mountElement(target, { parent: document.body });
    let moved = false;
    const move = (): void => {
      if (moved) return;
      moved = true;
      target.append(guard);
    };
    const child = onConnect(() => {
      if (phase === 'render') move();
    });
    const ledger = defineGuard(tag, tick, {
      content: () => child,
      state: () => {
        if (phase === 'state') move();
      },
    });
    const guard = document.createElement(tag);
    mountElement(guard, { parent: document.body });
    await Promise.resolve();

    expect(guard.parentNode).toBe(target);
    expect(ledger).toMatchObject({ connected: 1, disposed: 0, states: 1, templates: 1 });
    tick.set(1);
    expect(ledger.templates).toBe(2);
    expect(guard.querySelector('b')?.textContent).toBe('1');

    guard.remove();
    await Promise.resolve();
    tick.set(2);
    expect(ledger).toMatchObject({ connected: 1, disconnected: 1, disposed: 1, templates: 2 });
  });
});
