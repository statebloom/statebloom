// The Web Components CG Context Protocol (`context-request`) as a `@statebloom/view` primitive,
// protocol-compatible with `@lit/context` without depending on it. Covered here:
// nearest-provider-wins, subscribe/late value semantics, teardown, signal-valued reactivity, both
// authoring paths (defineView + MountHost), wire-format interop with a hand-rolled
// consumer/provider, and two independent app roots on one page.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MountHost } from './reactive-controller.js';
import { computed, signal } from './signals.js';
import { html } from 'lit-html';
import { defineView } from './define-view.js';
import {
  ContextConsumer,
  ContextProvider,
  ContextRequestEvent,
  consume,
  createContext,
  type Context,
  type ContextValueSource,
} from './context.js';

let tagSeq = 0;
const freshTag = (): `${string}-${string}` => `sb-ctx-test-${tagSeq++}`;

/** Build a `container > child` pair, appended to the document so DOM events bubble as in a real page. */
function tree(): { child: HTMLElement; container: HTMLElement } {
  const container = document.createElement('div');
  const child = document.createElement('div');
  container.append(child);
  document.body.append(container);
  return { container, child };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('createContext', () => {
  it('returns the key itself so identity comparison (event.context === ctx) holds', () => {
    const key = Symbol('theme');
    const ctx = createContext<string>(key);
    // Runtime identity is the raw key — this is what makes a hand-rolled consumer that dispatches the
    // bare key interoperable with a provider created via createContext (matches @lit/context exactly).
    expect(ctx).toBe(key);
  });
});

describe('ContextProvider / ContextConsumer resolution', () => {
  it('resolves a plain value across a light-DOM tree', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, 'dark');
    providerHost.connect();

    const received = vi.fn();
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(consumerHost, () => child, ctx, received);
    consumerHost.connect();

    expect(received).toHaveBeenCalledExactlyOnceWith('dark', undefined);
  });

  it('nearest provider wins — an inner provider stops the request before the outer one sees it', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const outer = document.createElement('div');
    const inner = document.createElement('div');
    const leaf = document.createElement('div');
    outer.append(inner);
    inner.append(leaf);
    document.body.append(outer);

    // Both providers are live; the consumer receiving the inner value (never the outer) proves the
    // inner provider shadowed the outer one via stopPropagation.
    const outerHost = new MountHost(() => {});
    new ContextProvider(outerHost, () => outer, ctx, 'OUTER');
    outerHost.connect();

    const innerHost = new MountHost(() => {});
    new ContextProvider(innerHost, () => inner, ctx, 'INNER');
    innerHost.connect();

    const received = vi.fn();
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(consumerHost, () => leaf, ctx, received);
    consumerHost.connect();

    expect(received).toHaveBeenCalledExactlyOnceWith('INNER', undefined);
  });

  it('keeps bubbling past a provider whose context does not match', () => {
    const theme = createContext<string>(Symbol('theme'));
    const density = createContext<string>(Symbol('density'));
    const outer = document.createElement('div');
    const inner = document.createElement('div');
    const leaf = document.createElement('div');
    outer.append(inner);
    inner.append(leaf);
    document.body.append(outer);

    // Outer provides theme; inner provides a different context (density). A theme request must skip
    // the inner provider (no match, no stopPropagation) and resolve against the outer one.
    const outerHost = new MountHost(() => {});
    new ContextProvider(outerHost, () => outer, theme, 'dark');
    outerHost.connect();
    const innerHost = new MountHost(() => {});
    new ContextProvider(innerHost, () => inner, density, 'compact');
    innerHost.connect();

    const received = vi.fn();
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(consumerHost, () => leaf, theme, received);
    consumerHost.connect();

    expect(received).toHaveBeenCalledExactlyOnceWith('dark', undefined);
  });

  it('delivers nothing when no provider matches (unresolved request)', () => {
    const ctx = createContext<string>(Symbol('missing'));
    const { child } = tree();
    const received = vi.fn();
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(consumerHost, () => child, ctx, received);
    consumerHost.connect();
    expect(received).not.toHaveBeenCalled();
  });
});

describe('subscribe / late-value semantics', () => {
  it('re-notifies a subscribed consumer when a signal-valued context changes (values arrive late)', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, theme);
    providerHost.connect();

    const seen: string[] = [];
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      (v) => seen.push(v),
      { subscribe: true }
    );
    consumerHost.connect();

    expect(seen).toEqual(['light']);
    theme.set('dark'); // a value arriving after subscription: the "late provider" edge
    expect(seen).toEqual(['light', 'dark']);
    theme.set('sepia');
    expect(seen).toEqual(['light', 'dark', 'sepia']);
  });

  it('does NOT re-notify when an UNRELATED signal read inside a subscriber callback changes (no over-tracking)', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const unrelated = signal(0); // read by the consumer callback but has nothing to do with `theme`
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, theme);
    providerHost.connect();

    let notifications = 0;
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      () => {
        notifications++;
        unrelated(); // incidental read of a signal the provider's value does not depend on
      },
      { subscribe: true }
    );
    consumerHost.connect();

    expect(notifications).toBe(1); // initial subscribe answer (the synchronous onRequest path)

    // A genuine source change: this is what first runs the callback loop from inside the provider's
    // signal effect (the initial subscribe answer above goes through onRequest, not the effect), so
    // this is also where the callback's incidental `unrelated()` read would be tracked by the
    // effect if the fan-out loop were not untracked.
    theme.set('dark');
    expect(notifications).toBe(2);

    // Changing a signal the callback merely happened to read must not re-run the provider's effect.
    // If the read above were tracked, this write would re-notify every subscriber with an unchanged
    // `theme` value (3 notifications instead of 2).
    unrelated.set(1);
    expect(notifications).toBe(2); // unchanged: no spurious re-notify

    // The provider must still re-notify when the actual source signal changes again: untracking the
    // callbacks must not suppress the legitimate notification.
    theme.set('sepia');
    expect(notifications).toBe(3);
  });

  it('a non-subscribing consumer of a signal context gets the value once and no updates', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, theme);
    providerHost.connect();

    const seen: string[] = [];
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      (v) => seen.push(v)
    ); // no subscribe
    consumerHost.connect();

    expect(seen).toEqual(['light']);
    theme.set('dark');
    expect(seen).toEqual(['light']); // never updated
  });
});

// Verbatim port of `_callback` from @lit/context@1.1.6 (development/lib/controllers/context-consumer.js),
// which is not installed here: a changed `unsubscribe` identity is read as "the provider changed".
function litStyleConsumer(subscribe: boolean): {
  callback: (value: unknown, unsubscribe?: () => void) => void;
  values: unknown[];
} {
  const self = {
    provided: false,
    subscribe,
    unsubscribe: undefined as (() => void) | undefined,
    values: [] as unknown[],
  };
  const callback = (value: unknown, unsubscribe?: () => void): void => {
    if (self.unsubscribe) {
      if (self.unsubscribe !== unsubscribe) {
        self.provided = false;
        self.unsubscribe();
      }
      if (!self.subscribe) self.unsubscribe();
    }
    if (!self.provided || self.subscribe) {
      self.provided = true;
      self.values.push(value);
    }
    self.unsubscribe = unsubscribe;
  };
  return { callback, values: self.values };
}

describe('@lit/context consumer interop', () => {
  const request = (
    child: HTMLElement,
    ctx: ReturnType<typeof createContext<string>>,
    callback: (value: string, unsubscribe?: () => void) => void
  ): void => {
    const event = new Event('context-request', { bubbles: true, composed: true });
    Object.assign(event, { context: ctx, callback, subscribe: true });
    child.dispatchEvent(event);
  };

  it('keeps notifying a Lit-style subscribing consumer on every change', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const { container, child } = tree();
    const theme = signal('light');
    const host = new MountHost(() => {});
    new ContextProvider(host, () => container, ctx, theme);
    host.connect();

    const consumer = litStyleConsumer(true);
    request(child, ctx, consumer.callback);

    theme.set('dark');
    theme.set('sepia');
    expect(consumer.values).toEqual(['light', 'dark', 'sepia']);
  });

  it('hands one callback the identical unsubscribe on every notification, across a provider re-parent', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const { container, child } = tree();
    const theme = signal('light');
    const host = new MountHost(() => {});
    new ContextProvider(host, () => container, ctx, theme);
    host.connect();

    const unsubscribes: Array<(() => void) | undefined> = [];
    request(child, ctx, (_v, unsubscribe) => unsubscribes.push(unsubscribe));
    theme.set('dark');
    host.disconnect();
    theme.set('sepia');
    host.connect(); // re-parent: the survivor is caught up
    theme.set('mauve');

    expect(unsubscribes).toHaveLength(4);
    expect(unsubscribes[0]).toBeTypeOf('function');
    expect(new Set(unsubscribes).size).toBe(1);
  });

  it('still unsubscribes: the shared unsubscribe stops further notifications', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const { container, child } = tree();
    const theme = signal('light');
    const host = new MountHost(() => {});
    new ContextProvider(host, () => container, ctx, theme);
    host.connect();

    const seen: string[] = [];
    let unsubscribe: (() => void) | undefined;
    request(child, ctx, (v, u) => {
      seen.push(v);
      unsubscribe = u;
    });
    theme.set('dark');
    unsubscribe?.();
    theme.set('sepia');
    expect(seen).toEqual(['light', 'dark']);
  });
});

describe('teardown', () => {
  it('stops delivering to a subscribed consumer after it disconnects (unsubscribe on teardown)', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, theme);
    providerHost.connect();

    const seen: string[] = [];
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      (v) => seen.push(v),
      { subscribe: true }
    );
    consumerHost.connect();
    expect(seen).toEqual(['light']);

    consumerHost.disconnect(); // consumer teardown → unsubscribe from the provider
    theme.set('dark');
    expect(seen).toEqual(['light']); // no delivery after teardown
  });

  it('removes its listener on provider disconnect — a later request resolves to nothing', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, 'dark');
    providerHost.connect();
    providerHost.disconnect();

    const received = vi.fn();
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(consumerHost, () => child, ctx, received);
    consumerHost.connect();
    expect(received).not.toHaveBeenCalled();
  });
});

describe('a subscriber answered before the provider connects (#923)', () => {
  /** A consumer that connected before the host of its provider, whose value is a signal. */
  function early() {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const { child, container } = tree();
    const calls: string[] = [];
    const provider = new MountHost(() => {});
    new ContextProvider(provider, () => container, ctx, theme);
    const consumer = new MountHost(() => {});
    new ContextConsumer(
      consumer,
      () => child,
      ctx,
      (value) => calls.push(value),
      { subscribe: true }
    );
    consumer.connect();
    return { calls, provider, theme };
  }

  it('is not called again when the provider connects', () => {
    const { calls, provider, theme } = early();
    provider.connect();
    expect(calls).toEqual(['light']);
    theme.set('dark');
    expect(calls).toEqual(['light', 'dark']);
  });

  it('gets a value that changed before the provider connected', () => {
    const { calls, provider, theme } = early();
    theme.set('dark');
    provider.connect();
    expect(calls).toEqual(['light', 'dark']);
  });

  it('is called once when the template of its own provider renders it', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const calls: string[] = [];
    const consumerTag = freshTag();
    const providerTag = freshTag();
    defineView({
      tag: consumerTag,
      state: (_props, host) => {
        new ContextConsumer(
          host,
          () => host,
          ctx,
          (value) => calls.push(value),
          { subscribe: true }
        );
        return {};
      },
      template: () => html``,
    });
    defineView({
      tag: providerTag,
      state: (_props, host) => {
        new ContextProvider(host, () => host, ctx, theme);
        return { consumer: document.createElement(consumerTag) };
      },
      template: ({ consumer }) => html`<div>${consumer}</div>`,
    });
    document.body.append(document.createElement(providerTag));
    expect(calls).toEqual(['light']);
    theme.set('dark');
    expect(calls).toEqual(['light', 'dark']);
  });
});

describe('provider re-parent (disconnect + reconnect) survives', () => {
  it('keeps delivering to a subscribed consumer after the PROVIDER reconnects elsewhere in the DOM', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, theme);
    providerHost.connect();

    const seen: string[] = [];
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      (v) => seen.push(v),
      { subscribe: true }
    );
    consumerHost.connect();
    expect(seen).toEqual(['light']);

    // Simulate a provider re-parent: a real DOM move (removeChild + appendChild elsewhere) fires
    // disconnectedCallback then connectedCallback on a custom element; MountHost's disconnect()/
    // connect() drive the same ReactiveController lifecycle hooks directly, and are documented as
    // idempotent and fully re-entrant (disconnect() never clears the controller list). This moves
    // the provider's host, not the consumer's; the consumer never disconnects here.
    providerHost.disconnect();
    theme.set('dark'); // changes while the provider is disconnected are not observed by anyone yet
    providerHost.connect(); // reconnect: same DOM element, new parent in a real re-parent

    // hostDisconnected() keeps `subscriptions`, so the effect re-armed on reconnect still has this
    // consumer and catches it up to the current value. Clearing them on disconnect would cut the
    // consumer off permanently: `seen` would stay `['light']` even after further theme changes.
    expect(seen).toEqual(['light', 'dark']);

    // Delivery must also resume normally for subsequent changes, not just the one-time catch-up.
    theme.set('sepia');
    expect(seen).toEqual(['light', 'dark', 'sepia']);
  });

  it('a STATIC (non-signal) provider value needs no re-notification on reconnect — subscriber already holds the right value', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, 'dark'); // static value: no isSignalLike effect
    providerHost.connect();

    const seen: string[] = [];
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      (v) => seen.push(v),
      { subscribe: true }
    );
    consumerHost.connect();
    expect(seen).toEqual(['dark']);

    // Re-parent the static provider. There is no effect to re-arm (isSignalLike is false), so there is
    // no reconnect notification — and none is needed: a static value never changes, so the subscriber
    // already holds the correct (only) value. This must not throw and must not spuriously re-notify.
    providerHost.disconnect();
    providerHost.connect();
    expect(seen).toEqual(['dark']);
  });
});

describe('consume() helper', () => {
  it('exposes the context value as a reactive ReadonlySignal', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, theme);
    providerHost.connect();

    const consumerHost = new MountHost(() => {});
    const value = consume(consumerHost, () => child, ctx);
    expect(value()).toBeUndefined(); // not yet connected → no request dispatched
    consumerHost.connect();
    expect(value()).toBe('light');
    theme.set('dark');
    expect(value()).toBe('dark');
  });
});

describe('authoring paths', () => {
  it('works with a defineView consumer under a MountHost provider', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const container = document.createElement('div');
    document.body.append(container);

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, 'from-mount-host');
    providerHost.connect();

    let received: string | undefined;
    const consumerTag = freshTag();
    defineView({
      tag: consumerTag,
      // getElement is simply () => host: a defineView element is both its own host and DOM node.
      state: (_props, host) => {
        new ContextConsumer(
          host,
          () => host,
          ctx,
          (v) => {
            received = v;
          }
        );
        return {};
      },
      template: () => html`<span>consumer</span>`,
    });
    const consumerEl = document.createElement(consumerTag);
    container.append(consumerEl); // connects → dispatches → bubbles to container → provider answers

    expect(received).toBe('from-mount-host');
  });

  it('works with a defineView provider serving a MountHost consumer targeting its templated child', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const providerTag = freshTag();
    defineView({
      tag: providerTag,
      state: (_props, host) => {
        new ContextProvider(host, () => host, ctx, 'from-define-view');
        return {};
      },
      template: () => html`<div class="child"></div>`,
    });
    const providerEl = document.createElement(providerTag);
    document.body.append(providerEl); // fully connects → provider listener attached, .child rendered
    const child = providerEl.querySelector<HTMLElement>('.child')!;

    let received: string | undefined;
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      (v) => {
        received = v;
      }
    );
    consumerHost.connect(); // dispatches from .child → bubbles to providerEl → provider answers

    expect(received).toBe('from-define-view');
  });

  it('answers a defineView consumer its own provider renders, on the first render', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const consumerTag = freshTag();
    const providerTag = freshTag();
    defineView({
      tag: consumerTag,
      state: (_props, host) => ({ theme: consume(host, () => host, ctx) }),
      template: ({ theme }) => html`${theme()}`,
    });
    defineView({
      tag: providerTag,
      state: (_props, host) => {
        new ContextProvider(host, () => host, ctx, 'from-own-template');
        return {};
      },
      template: () => html`<div>${document.createElement(consumerTag)}</div>`,
    });
    const providerEl = document.createElement(providerTag);
    document.body.append(providerEl);

    // The consumer connects during the provider's first render, before the provider's `hostConnected`;
    // it is answered synchronously, with no wait for a `context-provider` announcement.
    expect(providerEl.querySelector(consumerTag)!.textContent).toBe('from-own-template');
  });
});

describe('community-protocol wire-format interop', () => {
  it('answers a HAND-ROLLED context-request event (own-property context/callback/subscribe)', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, 'interop-value');
    providerHost.connect();

    // A consumer written against the bare community protocol: no ContextConsumer, and no
    // createContext wrapper on its side beyond the shared key. The protocol fields are own
    // properties on the event instance (not inside .detail), which is what @lit/context dispatches
    // and what the provider must read. This is the core interop assertion.
    let received: string | undefined;
    let gotUnsubscribe = false;
    const event = Object.assign(new Event('context-request', { bubbles: true, composed: true }), {
      context: ctx,
      callback: (value: string, unsubscribe?: () => void) => {
        received = value;
        gotUnsubscribe = typeof unsubscribe === 'function';
      },
      subscribe: false,
    });
    child.dispatchEvent(event);

    expect(received).toBe('interop-value');
    expect(gotUnsubscribe).toBe(false); // subscribe:false → no unsubscribe handed back
  });

  it('our ContextConsumer resolves against a HAND-ROLLED provider listener', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const { container, child } = tree();

    // A provider written against the bare community protocol: listen for context-request, match on the
    // event's own `context` property, stop propagation (nearest-provider-wins), and invoke `callback`.
    container.addEventListener('context-request', (rawEvent: Event) => {
      const request = rawEvent as Event & {
        callback: (value: string, unsubscribe?: () => void) => void;
        context: unknown;
      };
      if (request.context !== ctx) return;
      rawEvent.stopPropagation();
      request.callback('hand-rolled-provider-value');
    });

    let received: string | undefined;
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      (v) => {
        received = v;
      }
    );
    consumerHost.connect();

    expect(received).toBe('hand-rolled-provider-value');
  });

  it('ContextRequestEvent carries the protocol fields as own properties', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const callback = vi.fn();
    const event = new ContextRequestEvent<string>(ctx, callback, true);

    expect(event.type).toBe('context-request');
    expect(event.bubbles).toBe(true);
    expect(event.composed).toBe(true);
    expect(Object.hasOwn(event, 'context')).toBe(true);
    expect(Object.hasOwn(event, 'callback')).toBe(true);
    expect(Object.hasOwn(event, 'subscribe')).toBe(true);
    expect(event.context).toBe(ctx);
    expect(event.callback).toBe(callback);
    expect(event.subscribe).toBe(true);
  });
});

describe('multi-instance independence (two application roots on one page)', () => {
  it('two independent trees resolve their own providers with no cross-talk', () => {
    const ctx: Context<string> = createContext<string>(Symbol('theme'));

    // Root A
    const { container: containerA, child: childA } = tree();
    const providerHostA = new MountHost(() => {});
    new ContextProvider(providerHostA, () => containerA, ctx, 'root-A');
    providerHostA.connect();

    // Root B: same context key, different provider value, separate DOM subtree.
    const { container: containerB, child: childB } = tree();
    const providerHostB = new MountHost(() => {});
    new ContextProvider(providerHostB, () => containerB, ctx, 'root-B');
    providerHostB.connect();

    const receivedA = vi.fn();
    const consumerHostA = new MountHost(() => {});
    new ContextConsumer(consumerHostA, () => childA, ctx, receivedA);
    consumerHostA.connect();

    const receivedB = vi.fn();
    const consumerHostB = new MountHost(() => {});
    new ContextConsumer(consumerHostB, () => childB, ctx, receivedB);
    consumerHostB.connect();

    // Each consumer sees only its own root's provider despite sharing the context key: the provider
    // lives on the DOM tree (no module-level state), so two app instances on one page never collide.
    expect(receivedA).toHaveBeenCalledExactlyOnceWith('root-A', undefined);
    expect(receivedB).toHaveBeenCalledExactlyOnceWith('root-B', undefined);
  });
});

describe('a computed as a provider value', () => {
  it('re-notifies subscribed consumers when the computed changes', () => {
    const ctx = createContext<string>(Symbol('theme'));
    const items = signal<string[]>([]);
    // compile check: a `Computed<string>` is a `ContextValueSource<string>`.
    const theme: ContextValueSource<string> = computed(() =>
      items().length > 0 ? 'dark' : 'light'
    );
    const { container, child } = tree();

    const providerHost = new MountHost(() => {});
    new ContextProvider(providerHost, () => container, ctx, theme);
    providerHost.connect();

    const seen: string[] = [];
    const consumerHost = new MountHost(() => {});
    new ContextConsumer(
      consumerHost,
      () => child,
      ctx,
      (v) => seen.push(v),
      { subscribe: true }
    );
    consumerHost.connect();

    expect(seen).toEqual(['light']);
    items.set(['a']);
    expect(seen).toEqual(['light', 'dark']);
    items.set(['a', 'b']); // the computed stays 'dark': no re-notification
    expect(seen).toEqual(['light', 'dark']);
  });
});

describe('a subscriber that throws (#746)', () => {
  /** A provider of `theme` with subscribers A (throws while `failing`) and B (collects). */
  function setup(failing: { on: boolean }) {
    const ctx = createContext<string>(Symbol('theme'));
    const theme = signal('light');
    const { container, child } = tree();
    const provider = new MountHost(() => {});
    new ContextProvider(provider, () => container, ctx, theme);
    provider.connect();
    const consumers = new MountHost(() => {});
    const seen: string[] = [];
    const subscribe = (callback: (value: string) => void): void =>
      void new ContextConsumer(consumers, () => child, ctx, callback, { subscribe: true });
    subscribe(() => {
      if (failing.on) throw new Error('subscriber A');
    });
    subscribe((value) => seen.push(value));
    consumers.connect();
    return { ctx, provider, seen, theme };
  }

  it('does not keep the next subscriber from the value', () => {
    const failing = { on: false };
    const { seen, theme } = setup(failing);
    failing.on = true;
    expect(() => theme.set('dark')).toThrow('subscriber A');
    expect(() => theme.set('high')).toThrow('subscriber A');
    expect(seen).toEqual(['light', 'dark', 'high']);
  });

  it('on reconnect leaves the provider updating and announced', () => {
    const failing = { on: false };
    const { ctx, provider, seen, theme } = setup(failing);
    const announced: unknown[] = [];
    const onProvider = (event: Event): void =>
      void announced.push((event as Event & { context: unknown }).context);
    document.addEventListener('context-provider', onProvider);
    provider.disconnect();
    failing.on = true;
    expect(() => provider.connect()).toThrow('subscriber A');
    document.removeEventListener('context-provider', onProvider);
    expect(announced).toEqual([ctx]);
    failing.on = false;
    theme.set('dark');
    expect(seen).toEqual(['light', 'light', 'dark']);
  });

  it('throws several errors as one AggregateError', () => {
    const failing = { on: false };
    const { ctx, seen, theme } = setup(failing);
    const second = new MountHost(() => {});
    new ContextConsumer(
      second,
      () => document.body.querySelector('div > div') as HTMLElement,
      ctx,
      () => {
        if (failing.on) throw new Error('subscriber C');
      },
      { subscribe: true }
    );
    second.connect();
    failing.on = true;
    expect(() => theme.set('dark')).toThrow(AggregateError);
    expect(seen).toEqual(['light', 'dark']);
  });
});

describe('consume() after its element moved (#857)', () => {
  /** A `defineView` consumer of `theme` inside one provider of it, and a second provider. */
  function setup() {
    const ctx = createContext<string>(Symbol('theme'));
    const tag = freshTag();
    const rendered: string[] = [];
    defineView({
      tag,
      state: (_props, host) => ({ theme: consume(host, () => host, ctx) }),
      template: ({ theme }) => {
        rendered.push(String(theme()));
        return html`${String(theme())}`;
      },
    });
    const provide = (value: string): HTMLElement => {
      const container = document.createElement('div');
      document.body.append(container);
      const host = new MountHost(() => {});
      new ContextProvider(host, () => container, ctx, signal(value));
      host.connect();
      return container;
    };
    const first = provide('light');
    const consumer = document.createElement(tag);
    first.append(consumer);
    return { consumer, ctx, first, provide, rendered };
  }

  it('reads undefined where no provider is an ancestor, until one arrives', async () => {
    const { consumer, ctx } = setup();
    expect(consumer.textContent).toBe('light');
    const plain = document.createElement('div');
    document.body.append(plain);
    plain.append(consumer);
    expect(consumer.textContent).toBe('undefined');

    const late = new MountHost(() => {});
    new ContextProvider(late, () => plain, ctx, 'late');
    late.connect();
    await Promise.resolve();
    expect(consumer.textContent).toBe('late');
  });

  it('reads the other provider after a move to it', () => {
    const { consumer, provide } = setup();
    provide('dark').append(consumer);
    expect(consumer.textContent).toBe('dark');
  });

  it('never reads undefined on a move inside one provider', () => {
    const { consumer, first, rendered } = setup();
    rendered.length = 0;
    const inner = document.createElement('div');
    first.append(inner);
    inner.append(consumer);
    expect(consumer.textContent).toBe('light');
    expect(rendered).not.toContain('undefined');
  });
});
