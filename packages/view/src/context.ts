// Context Protocol: the Web Components Community Group Context Protocol (`context-request` event)
// implemented as a `@statebloom/view` primitive without a `@lit/context` dependency. This is the same
// structural-interop approach ADR-0006 takes for reactive controllers: because the wire protocol
// (event name, event field shape) matches `@lit/context`'s exactly, a StateBloom provider can serve
// a Lit consumer and vice versa, with no shared dependency. It is StateBloom's answer to
// React-style context.
//
// The protocol (https://github.com/webcomponents-cg/community-protocols/blob/main/proposals/context.md):
//   - A consumer that wants a value dispatches a `context-request` event (bubbles + composed) carrying,
//     as own properties on the event instance (not inside `.detail`): `context` (the key),
//     `callback`,
//     and optionally `subscribe: boolean`.
//   - A provider listens for `context-request` on an element it (or an ancestor) owns, checks
//     `event.context === myContext`, and on a match calls `event.callback(value, unsubscribe?)` and
//     `event.stopPropagation()`; the stop is what makes the nearest provider win. A provider whose
//     context does not match does nothing (no stop), so the event keeps bubbling to the right
//     provider.
//   - `subscribe: true` retains the callback and re-invokes it on every future value change until the
//     handed-back `unsubscribe` is called (e.g. on consumer teardown).
//
// Design: `getElement` injection (as in `click-outside-controller.ts`). A `MountHost` is not an
// `EventTarget`; only the DOM container it renders into is, and that is closed over by its render
// callback, not exposed on the host. A `defineView` element is both host and element. So neither
// controller assumes `host` is dispatchable: the `host` argument is only for the lifecycle edges
// (`hostConnected`/`hostDisconnected`), and a separate injected `getElement` accessor supplies the
// DOM node to listen/dispatch on. For a `defineView` self-attaching from its own `state(props,
// host)` factory, `getElement` is `() => host`; a `mount*` controller passes the container element
// it already has in scope.
//
// Design: light DOM connects in tree order, so a provider connects before the consumers beneath it
// and a request is normally answered during its dispatch. A request goes unanswered when its
// provider arrives later: a compound part whose tag is defined before its Root's upgrades and
// requests while the Root is still an undefined element, or a provider is attached to an
// already-connected host. Such a request waits for a provider, without a shared `ContextRoot`. The
// protocol's answer is the `context-provider` event: a provider announces itself on connect, and
// whoever holds the unanswered request re-dispatches it. `@lit/context` holds them in a
// `ContextRoot` the app attaches to the document. Here each `ContextConsumer` whose request goes
// unanswered registers as a waiter on its composed root node (the document, or the root of a
// detached tree) until it is answered or disconnects. The waiters of one root share a single
// `context-provider` listener on it, added with the first waiter and removed with the last: a part
// that legitimately never gets a provider (a standalone `sb-toggle`) costs one entry in a set, not a
// listener of its own, and nothing is installed at import time or outlives the last unanswered
// request. An announcement is read once and offered to each waiter; one for its context from a node
// that contains it (across shadow roots) queues one re-dispatch in a
// microtask. The microtask is what keeps the nearest provider winning: one `customElements.define`
// upgrades every instance of a Root in tree order before it returns, so nested Roots of one tag
// have all connected, inner ones included, when the re-dispatch bubbles. A consumer already
// answered is not re-bound to a nearer provider that appears later: it only requests on connect,
// whichever way its first request was answered. Our `ContextProvider` announces with
// `@lit/context`'s `ContextProviderEvent` shape, so a Lit `ContextRoot` replays its own buffered
// requests to it too. Signals cover the value-changes-over-time need that `ContextRoot` is
// otherwise used for.
import type { ReactiveController, ReactiveControllerHost } from './reactive-controller.js';
import {
  effect,
  noteContextValue,
  readonly,
  signal,
  unowned,
  untrack,
  type Dispose,
  type ReadonlySignal,
  type Signal,
} from './signals.js';

/**
 * A context key branded with the type of value it carries. Runtime identity is the raw `key` you
 * pass to {@link createContext} (the brand is phantom, erased at runtime), so `event.context ===
 * ctx`
 * identity comparison works whether the other side used {@link createContext} or dispatched the bare
 * key directly, which is what makes cross-library interop work. Matches `@lit/context`'s `Context`.
 */
export type Context<T> = { readonly __contextValue__?: T };

/**
 * The callback a consumer hands a provider. Called with the current value, plus, when the request
 * was a subscription, an `unsubscribe` to stop future notifications. A non-subscribing request gets
 * no
 * `unsubscribe` (there is nothing to release).
 */
export type ContextCallback<T> = (value: T, unsubscribe?: () => void) => void;

/** A provider's value source: a plain value (static), or a {@link Signal}/{@link ReadonlySignal} whose
 * changes propagate reactively to every subscribed consumer. */
export type ContextValueSource<T> = T | Signal<T> | ReadonlySignal<T>;

/** Options for a {@link ContextConsumer}. */
export interface ContextConsumerOptions {
  /** When true, ask the provider to retain the callback and re-invoke it on every future value change
   * (until the consumer disconnects). Defaults to false: a one-shot read. */
  subscribe?: boolean;
}

/** The `context-request` event name: the single wire-protocol string, matching the community
 * protocol
 * and `@lit/context`. */
const CONTEXT_REQUEST = 'context-request';

/** The `context-provider` event name: a provider announcing that it now answers a context, so a
 * request that went unanswered can be dispatched again. Community protocol and `@lit/context`. */
const CONTEXT_PROVIDER = 'context-provider';

/** The community-protocol event shape as seen by a provider's listener: the fields are own
 * properties
 * on the event itself, and `.detail` holds none of them. A boundary type for reading a
 * `context-request` `Event` whether
 * it came from our {@link ContextRequestEvent} or a hand-written/foreign (e.g. Lit) consumer. */
interface ContextRequestFields {
  readonly callback: ContextCallback<unknown>;
  readonly context: unknown;
  readonly subscribe?: boolean;
}

/** The `context-provider` event shape as a waiting consumer reads it, whichever library sent it. */
interface ContextProviderFields {
  readonly context: unknown;
}

/**
 * Create a {@link Context} from any value with a unique identity (a `Symbol`, a class, a plain object).
 * Purely a compile-time brand (the returned value is `key` at runtime), so a provider and consumer
 * that
 * share the same key agree on the value type without any runtime wrapper. Matches `@lit/context`.
 */
export function createContext<T>(key: unknown): Context<T> {
  return key as Context<T>;
}

/**
 * The `context-request` event a {@link ContextConsumer} dispatches, protocol-compatible with
 * `@lit/context`'s own event: `bubbles`/`composed` true, and `context`/`callback`/`subscribe` set as
 * own properties on the instance (not in `.detail`), so a foreign provider reads them the same way
 * ours
 * does. Exported so a consumer written directly against the protocol can construct one without
 * assembling the field shape by hand.
 */
export class ContextRequestEvent<T> extends Event {
  readonly context: Context<T>;
  readonly callback: ContextCallback<T>;
  readonly subscribe: boolean;

  constructor(context: Context<T>, callback: ContextCallback<T>, subscribe = false) {
    super(CONTEXT_REQUEST, { bubbles: true, composed: true });
    this.context = context;
    this.callback = callback;
    this.subscribe = subscribe;
  }
}

/** The `context-provider` event a {@link ContextProvider} dispatches from its element on connect:
 * `bubbles`/`composed` true, `context` and `contextTarget` as own properties, the shape of
 * `@lit/context`'s `ContextProviderEvent`. Internal: consumers only read `context` from it. */
class ContextProviderEvent extends Event {
  readonly context: unknown;
  readonly contextTarget: Element;

  constructor(context: unknown, contextTarget: Element) {
    super(CONTEXT_PROVIDER, { bubbles: true, composed: true });
    this.context = context;
    this.contextTarget = contextTarget;
  }
}

/** What a consumer waiting for a provider hands its root's shared listener: called when a provider
 * at `provider` announces that it now answers `context`. */
type ProviderWaiter = (context: unknown, provider: EventTarget) => void;

/** The waiters on one root node and the single listener that serves them. */
interface RootWatch {
  readonly listener: (event: Event) => void;
  readonly waiters: Set<ProviderWaiter>;
}

/** One {@link RootWatch} per root node with at least one waiter; keyed weakly, so a detached tree's
 * entry goes with the tree. */
const rootWatches = new WeakMap<Node, RootWatch>();

function watchRoot(root: Node, waiter: ProviderWaiter): void {
  let watch = rootWatches.get(root);
  if (watch === undefined) {
    const waiters = new Set<ProviderWaiter>();
    const listener = (event: Event): void => {
      // Boundary read of the protocol's own-property `context`, from our provider or a foreign one.
      // The announcing node is read from `composedPath()`, which names the shadow host instead when
      // the provider sits in a closed shadow root: that may queue a re-dispatch no provider
      // answers, which leaves the consumer waiting as before.
      const provider = event.composedPath()[0];
      if (provider === undefined) return;
      const { context } = event as Event & ContextProviderFields;
      for (const waiter of waiters) waiter(context, provider);
    };
    watch = { waiters, listener };
    rootWatches.set(root, watch);
    root.addEventListener(CONTEXT_PROVIDER, listener);
  }
  watch.waiters.add(waiter);
}

function unwatchRoot(root: Node, waiter: ProviderWaiter): void {
  const watch = rootWatches.get(root);
  if (watch === undefined) return;
  watch.waiters.delete(waiter);
  if (watch.waiters.size > 0) return;
  root.removeEventListener(CONTEXT_PROVIDER, watch.listener);
  rootWatches.delete(root);
}

/** Whether `node` is `ancestor` or below it, leaving each shadow root through its host. */
function containsComposed(ancestor: EventTarget, node: Node): boolean {
  let current: Node | null = node;
  while (current !== null) {
    if (current === ancestor) return true;
    current = current.parentNode ?? (current as Partial<ShadowRoot>).host ?? null;
  }
  return false;
}

/** True when `source` is a signal accessor (callable with a `.peek`). A plain value
 * that happens to be a bare function without `.peek` is correctly treated as a static value. */
function isSignalLike<T>(source: ContextValueSource<T>): source is Signal<T> | ReadonlySignal<T> {
  return (
    typeof source === 'function' &&
    typeof (source as Partial<ReadonlySignal<T>>).peek === 'function'
  );
}

/** What a {@link ContextProvider} keeps per subscribed callback. `early` holds the value it was answered with
 * while the provider's effect was not running, until that runs. */
type Subscription<T> = [unsubscribe: () => void, early?: T];

/**
 * Provides a context value to descendant consumers over the `context-request` protocol. Attach it
 * to a
 * host (`defineView` element or `MountHost`); it listens for `context-request` on the element
 * {@link getElement} returns, answers requests whose `context` matches, and, for subscribing
 * requests and signal-valued sources, keeps notifying until the consumer unsubscribes.
 *
 * The value source is a plain value (static) or a `Signal`/`ReadonlySignal`. When a signal, an
 * {@link effect} wired in `hostConnected` (disposed in `hostDisconnected`) re-notifies every
 * subscribed consumer on each change, so consumers get reactivity with no subscription protocol of
 * their own.
 *
 * Surviving a DOM re-parent: moving a provider's host in the DOM is a disconnect immediately
 * followed by a reconnect. Retained consumer subscriptions are not cleared on
 * `hostDisconnected`: they survive the round trip, and `hostConnected`'s re-armed effect
 * re-notifies every surviving subscriber with the current value on reconnect, then keeps delivering
 * later changes. A consumer that goes away for good still removes itself via the `unsubscribe`
 * closure handed back at subscribe time (see `subscriptions`), so retaining subscriptions across a
 * provider reconnect does not leak departed consumers.
 */
export class ContextProvider<T> implements ReactiveController {
  /** Callbacks retained for `subscribe: true` consumers, re-invoked on each signal change, each
   * with the one `unsubscribe` handed to it for as long as it stays subscribed. The community
   * protocol (and `@lit/context`'s `ContextConsumer`) treats a changed `unsubscribe`
   * identity as "the provider changed" and calls the old one, which here would remove the very
   * callback being notified. */
  private readonly subscriptions = new Map<ContextCallback<T>, Subscription<T>>();
  private element: HTMLElement | null = null;
  private disposeEffect: Dispose | undefined = undefined;

  constructor(
    host: ReactiveControllerHost,
    private readonly getElement: () => HTMLElement | null,
    private readonly context: Context<T>,
    private readonly source: ContextValueSource<T>
  ) {
    host.addController(this);
    // Listen from construction, not only from `hostConnected`: a `defineView` provider is built in
    // `state()`, before its first render, and `hostConnected` fires after it. A consumer its own
    // template renders connects during that render and would otherwise find no listener. Repeated
    // `addEventListener` calls with this one handler are no-ops, so `hostConnected` re-arming it
    // is harmless.
    this.listen();
  }

  private listen(): void {
    this.element = this.getElement();
    this.element?.addEventListener(CONTEXT_REQUEST, this.onRequest);
  }

  hostConnected(): void {
    this.listen();
    const element = this.element;
    // Signal-valued source: re-notify every subscribed consumer whenever it changes. The effect's
    // mandatory first run serves two cases. On a first connect `subscriptions` holds the consumers
    // answered since the constructor began to listen (one in the provider's own template, for example):
    // `notify` skips those that hold the value already. On a reconnect after a DOM re-parent it also
    // holds the consumers that survived `hostDisconnected` (intentionally not cleared there; see the
    // class doc comment), so the first run re-notifies each of them with the current value, catching
    // them up on whatever changed while the provider was disconnected.
    //
    // A subscriber that throws in that first run must not escape it: `effect()` would dispose itself
    // and the announcement below would be skipped. Its error is thrown once both are done.
    let connecting = true;
    let failure: { readonly error: unknown } | undefined;
    if (isSignalLike(this.source)) {
      const read = this.source;
      this.disposeEffect = effect(() => {
        const value = read(); // Must stay tracked: this is what re-runs the effect when the source
        // signal changes. The fan-out below must not be tracked. A subscriber's callback is
        // arbitrary consumer code that may read (or write) signals of its own unrelated to
        // `read()`. Left tracked, any such read becomes a dependency of this provider effect, so a
        // later change to that unrelated signal re-runs the effect and re-notifies every subscriber
        // with an unchanged value; a callback that writes a signal it also reads would also trip
        // the `ReactiveCycleError` re-entrancy guard as a false positive attributed to the
        // provider. `run()` in async-resource.ts guards the same hazard (see its `untrack()`
        // comment): an incidental read inside a synchronously-invoked callback must not entangle
        // the caller's tracked scope. Unowned too: an effect the callback creates belongs to its
        // consumer, not to this provider effect, so the provider's next re-run must not dispose it.
        try {
          untrack(() => unowned(() => this.notify(value)));
        } catch (error) {
          if (!connecting) throw error;
          failure = { error };
        }
      });
      connecting = false;
    }
    // Announce last, once this provider answers requests and its effect has run: a foreign
    // `ContextRoot` re-dispatches its buffered requests synchronously from this event, and a
    // subscriber added before the effect's first run would be notified twice.
    element?.dispatchEvent(new ContextProviderEvent(this.context, element));
    if (failure !== undefined) throw failure.error;
  }

  /** Call every subscriber with `value`, except one that a request answered with that very value
   * before the effect ran for the first time since the connect. One that throws does not keep it from
   * the others: the errors are thrown afterwards, a single one as it is, several as an
   * `AggregateError`. */
  private notify(value: T): void {
    let errors: unknown[] | undefined;
    for (const [callback, subscription] of this.subscriptions) {
      const [unsubscribe] = subscription;
      if (subscription.length > 1 && Object.is(subscription.pop(), value)) continue;
      try {
        callback(value, unsubscribe);
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
    if (errors === undefined) return;
    throw errors.length === 1
      ? errors[0]
      : new AggregateError(errors, `${errors.length} context subscribers threw`);
  }

  hostDisconnected(): void {
    this.element?.removeEventListener(CONTEXT_REQUEST, this.onRequest);
    this.element = null;
    this.disposeEffect?.();
    this.disposeEffect = undefined;
    // `subscriptions` is intentionally not cleared here. A re-parent in the DOM is a disconnect
    // immediately followed by a reconnect, not a teardown. Clearing here would permanently stop
    // every subscribed consumer's updates as soon as this provider's element moved, with nothing to
    // re-establish them (a consumer only dispatches its request on its own `hostConnected`, so it
    // has no reason to re-request when an ancestor provider reconnects). Retaining the set means
    // `hostConnected`'s re-armed effect re-notifies every survivor with the current value on
    // reconnect (see its comment) and resumes normal delivery after that. This does not leak: a
    // consumer that disconnects for good removes itself via the `unsubscribe` closure captured at
    // subscribe time
    // (see `subscriptions` and `ContextConsumer.hostDisconnected`), independently of this provider's
    // own connect/disconnect cycle.
  }

  /** The provider's current value: the signal's value (via `peek`, untracked) or the plain value.
   * */
  private currentValue(): T {
    return isSignalLike(this.source) ? this.source.peek() : this.source;
  }

  private readonly onRequest = (rawEvent: Event): void => {
    // Boundary read of the community-protocol event shape (own properties, not `.detail`). The cast
    // is
    // the validated DOM-event boundary; `context` identity is checked before the value is trusted.
    const request = rawEvent as Event & ContextRequestFields;
    if (request.context !== this.context) return; // not ours: do not stop; keep bubbling outward
    rawEvent.stopPropagation(); // nearest-provider-wins: a farther provider must not also answer
    const callback = request.callback as ContextCallback<T>;
    const value = this.currentValue();
    // `onRequest` runs synchronously off whatever dispatched the `context-request` event, which may
    // itself be inside an ambient effect (e.g. a consumer's `hostConnected` running as part of an
    // enclosing render/effect). `callback` is the consumer's own code and may read signals of its own;
    // left tracked, that read would be attributed to the ambient dispatching effect, not to
    // anything the provider owns, over-subscribing it. Same untracked-invocation idiom as the
    // fan-out above and as `run()` in async-resource.ts: only the invocation is untracked, never
    // the bookkeeping. Unowned for the same reason: an effect the callback creates belongs to the
    // consumer, and the ambient effect must not dispose it on its next run.
    if (request.subscribe === true) {
      // Created once per subscription; a repeated request by the same callback reuses it.
      const unsubscribe = this.subscriptions.get(callback)?.[0] ?? (() => this.remove(callback));
      // Only the first run of the effect is still to deliver a value that is not a change.
      this.subscriptions.set(callback, this.disposeEffect ? [unsubscribe] : [unsubscribe, value]);
      untrack(() => unowned(() => callback(value, unsubscribe)));
    } else {
      untrack(() => unowned(() => callback(value)));
    }
  };

  /** Remove a retained subscription callback. Backs the `unsubscribe` handed to each subscribing callback. */
  remove(callback: ContextCallback<T>): void {
    this.subscriptions.delete(callback);
  }
}

/**
 * Requests a context value from an ancestor provider over the `context-request` protocol. Attach it to
 * a host (`defineView` element or `MountHost`); on `hostConnected` it dispatches a {@link
 * ContextRequestEvent} from the element {@link getElement} returns, and invokes `callback` with the
 * resolved value. With `{ subscribe: true }`, the provider keeps calling `callback` on every change;
 * the consumer releases that subscription on `hostDisconnected`.
 *
 * When no provider answers on connect, the consumer waits for one: the first matching provider that
 * connects around its element answers it, in a microtask after that provider's connect, and
 * `callback` then runs as it would have on connect (see the module header). A consumer that
 * disconnects first stops waiting and is never called.
 */
export class ContextConsumer<T> implements ReactiveController {
  private unsubscribe: (() => void) | undefined = undefined;
  /** Set by {@link receive}: whether the dispatch just made was answered. */
  private answered = false;
  /** While a request is unanswered: the element it is dispatched from and the root node it is a
   * waiter on for `context-provider`. `null` otherwise, with no registration. */
  private waiting: { readonly element: HTMLElement; readonly root: Node } | null = null;
  /** A re-dispatch is queued; later announcements in the same task share it. */
  private retryQueued = false;

  constructor(
    host: ReactiveControllerHost,
    private readonly getElement: () => HTMLElement | null,
    private readonly context: Context<T>,
    private readonly callback: ContextCallback<T>,
    private readonly options: ContextConsumerOptions = {}
  ) {
    host.addController(this);
  }

  hostConnected(): void {
    const element = this.getElement();
    if (element === null) return; // nothing to dispatch from (e.g. element not created yet)
    this.answered = false;
    this.request(element);
    if (this.answered) return;
    const root = element.getRootNode({ composed: true });
    watchRoot(root, this.onProvider);
    this.waiting = { element, root };
  }

  hostDisconnected(): void {
    this.stopWaiting();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  private request(element: HTMLElement): void {
    const subscribe = this.options.subscribe === true;
    element.dispatchEvent(new ContextRequestEvent<T>(this.context, this.receive, subscribe));
  }

  private stopWaiting(): void {
    if (this.waiting === null) return;
    unwatchRoot(this.waiting.root, this.onProvider);
    this.waiting = null;
  }

  /** The callback handed to the provider. Ends any wait, retains the `unsubscribe` (for subscribing
   * requests) so teardown can release it, then forwards to the caller's callback. */
  private readonly receive: ContextCallback<T> = (value, unsubscribe) => {
    this.answered = true;
    this.stopWaiting();
    if (this.options.subscribe === true && unsubscribe !== undefined) {
      this.unsubscribe = unsubscribe;
    }
    this.callback(value, unsubscribe);
  };

  /** A provider announced itself. One for this context around the waiting element queues one
   * re-dispatch; anything else is ignored. */
  private readonly onProvider: ProviderWaiter = (context, provider) => {
    const waiting = this.waiting;
    if (waiting === null || this.retryQueued) return;
    if (context !== this.context) return;
    if (!containsComposed(provider, waiting.element)) return;
    this.retryQueued = true;
    queueMicrotask(this.retry);
  };

  /** Re-dispatch the waiting request. Deferred so every Root upgraded by the same `define` call has
   * connected first and the nearest one answers (see the module header). */
  private readonly retry = (): void => {
    this.retryQueued = false;
    if (this.waiting !== null) this.request(this.waiting.element);
  };
}

/**
 * Ergonomic sugar over {@link ContextConsumer}: subscribe to `context` and expose its value as a
 * `ReadonlySignal<T | undefined>` a template can read directly (`undefined` until a provider
 * answers,
 * i.e. before the host connects, or if none matches, also after the element moved away from the
 * provider it had). Composes with the signal core: reading it in a
 * `defineView` template subscribes the render effect, so a provider value change re-renders the view.
 * Teardown is handled by the underlying consumer's `hostDisconnected` (attached to `host`).
 *
 * If the ancestor provider this subscribes to is re-parented (disconnected then reconnected
 * elsewhere in the DOM), the returned signal keeps working across the move: the provider retains
 * this
 * subscription across its own disconnect and re-notifies it with the current value on reconnect, so the
 * signal catches up and keeps updating on every later change. The consumer side does not
 * re-request.
 */
export function consume<T>(
  host: ReactiveControllerHost,
  getElement: () => HTMLElement | null,
  context: Context<T>
): ReadonlySignal<T | undefined> {
  const value = signal<T | undefined>(undefined);
  try {
    // The bare read folds in a production bundle, which then has none of it.
    if (process.env.NODE_ENV !== 'production') noteContextValue(value, context);
  } catch {
    // No `process`: a page with an import map, whose signals are not observed.
  }
  let answered = false;
  // A connect that no provider answers drops the value of the one the element has left. After the
  // request, not before it, so a move within reach of a provider never reads `undefined`.
  class SignalConsumer extends ContextConsumer<T> {
    override hostConnected(): void {
      answered = false;
      super.hostConnected();
      if (!answered) value.set(undefined);
    }
  }
  const receive = (next: T): void => {
    answered = true;
    value.set(next);
  };
  new SignalConsumer(host, getElement, context, receive, { subscribe: true });
  return readonly(value);
}
