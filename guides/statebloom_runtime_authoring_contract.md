# StateBloom runtime authoring contract

**Scope:** `packages/view` (`@statebloom/view`): the reactivity core
(`signals.ts`) and the owned renderer/controller layer (`reactive-controller.ts`, `define-view.ts`,
`render.ts`). This page collects two pieces of authoring know-how in one place: **when a write
reaches the screen** (the two-clock scheduling model), and **how a component talks to the outside
world** (callback-props and `CustomEvent`). It is written for contributors to this repository and
for adopters of the published package.

This document describes existing runtime behavior and one convention (the events rule below). It
does not change the protocol shape that ADR-0006 defines.

---

## 1. The two-clock model

The runtime has two independent clocks. Confusing them is the most likely cause of a "my state is
updated but the DOM isn't" bug.

- **Clock A — signals flush synchronously.** A `signal.set()` call (`packages/view/src/signals.ts`)
  does not queue anything for later: it walks that signal's observers, colors them `DIRTY`, and,
  unless it is nested inside an outer `batch()`, calls `flush()` before `set()` returns. `flush()`
  drains the pending-effects set in a loop ("a running effect may itself write a signal and queue
  more effects; drain until stable"), so a whole cascade of effect → signal write → effect settles
  within that one `set()` call, synchronously, before your code sees control return.
- **Clock B — the render frame.** Reading a signal inside a `MountHost`/`defineView` render effect
  subscribes that effect the ordinary way, so it is part of Clock A's cascade too. _When the DOM
  paint happens_ is governed by a second concept, the `UpdateScheduler`
  (`packages/view/src/reactive-controller.ts`). Both hosts default to the same immediate,
  synchronous behavior, and both accept the same opt-in coalescing scheduler:
  - **`MountHost`** takes an injectable `UpdateScheduler` in its constructor. It defaults to
    `synchronousScheduler` (`(flush) => flush()`, which runs the flush immediately and keeps the
    synchronous render semantics of the `mount*` controllers), but a caller may inject a rAF- or
    microtask-coalescing scheduler instead. `requestUpdate()` schedules exactly one flush through
    whatever scheduler is in play; that flush runs `hostUpdate` (all attached controllers) → the
    host's `render` callback → `hostUpdated` (all attached controllers), in that order, looping
    internally (capped at `MAX_FLUSH_ITERATIONS`) if a controller's own hook requests another update
    mid-flush.
  - **`defineView`'s generated custom element** (`packages/view/src/define-view.ts`) takes the
    same optional `schedule: UpdateScheduler` on `defineView({...})`'s options, defaulting to the same
    synchronous behavior. The interposition point is narrower than `MountHost`'s: `template()`
    still evaluates synchronously inside the tracked render effect on every triggering write (that
    read is what keeps the effect subscribed to whatever signals the template touches; deferring it
    would silently stop tracking future writes). Only the DOM-mutating `render(...)` call and the
    paired `hostUpdated` fan-out are handed to the scheduler, coalesced to the latest computed
    template if several writes land before it flushes. A signal lit-html reads during a deferred
    commit (a `guard` or `repeat` callback, a custom directive's `render`) is still a dependency of
    the view, as with the synchronous scheduler. No shipped `defineView` consumer passes a
    non-default scheduler; the option is covered by the "render scheduler" suite in
    `define-view-render.test.ts`.

**`updateComplete` semantics follow directly from this split:**

- On both a `defineView` element and a `MountHost`, `updateComplete` is only pre-resolved when
  nothing is scheduled; otherwise it is a **real** promise settled by the flush that eventually runs.
  With the default synchronous scheduler that flush has _already happened_ by the time
  `requestUpdate()` returns, so `updateComplete` reads as already resolved. With an injected
  rAF/microtask scheduler (on either host), the promise stays pending until that scheduler's
  callback fires, potentially a full frame later.

### Failed-update settlement

A commit can fail: the DOM-patching call itself (a template that throws while `render(...)` builds or
patches DOM) or a controller's `hostUpdated` hook can both throw, on either host. Neither host lets
that error vanish: it propagates out of whatever caller triggered the commit (a `signal.set()`, an
explicit `requestUpdate()`), the same as any other effect-body throw (`signals.ts`'s per-effect
isolation). Both hosts also settle the _pending `updateComplete` promise_ the same way once that
error has propagated:

- **`defineView`** settles the pending `updateComplete` to **`false`** ("the update did not complete
  cleanly"), the same convention it uses when the element disconnects mid-flight
  (`disconnectedCallback`, and `requestUpdate()`'s own post-disconnect guard). The DOM commit and the
  `hostUpdated` fan-out sit inside a `try`/`finally`, so a throw from either still settles the
  promise. A `template()` or `hostUpdate` that throws during a re-render also settles `updateComplete`
  to `false` before the error propagates. Because `requestUpdate()` only opens a _new_ promise when none is pending, a promise that
  never settled would be reused by every later `requestUpdate()` on that element. A failed commit
  does not wedge the element: it settles only the promise instance that was pending at the time, and
  the next successful render commits and resolves `updateComplete` to `true` as usual.
- **`MountHost.flush()`** also settles the pending `updateComplete` to **`false`**: a `committed`
  flag starts `false` and is set `true` only after the `hostUpdate`/`render`/`hostUpdated` drain loop
  in `flush()`'s `try` completes normally, and its `finally` resolves whatever value `committed`
  holds. A caller relying on `updateComplete`'s resolved value alone (rather than independently
  catching the write that triggered it) can therefore tell a failed commit apart from a clean one on
  both hosts. This includes the `MAX_FLUSH_ITERATIONS` re-entrant-loop guard
  (`MountHostFlushLoopError`), which, like any other throw inside the loop, leaves `committed` at its
  initial `false`.

### Worked example — read-after-write inside a click handler

```ts
const count = signal(0);
const doubled = signal(0);

// An effect elsewhere derives `doubled` from `count`; the template below does not read `count`.
effect(() => doubled.set(count() * 2));

// Somewhere in a defineView template:
// html`<button @click=${() => count.set(count() + 1)}>${doubled()}</button>`
```

Tracing this through the two clocks:

1. The `@click` handler runs. `packages/view/src/render.ts` wraps every `@event=`-bound plain
   function so the entire handler body executes inside `batch()`. If the handler makes several
   `.set()` calls, their dependent effects flush only **once**, at the end of the handler. (With the single `count.set()` call here, batching changes nothing observable; it
   matters as soon as a handler writes more than one signal.)
2. `count.set(count() + 1)` colors `count`'s observers `DIRTY`. The `effect(() => doubled.set(...))`
   above is one of them, so it is queued in `pending`.
3. When the outermost batch exits (end of the click handler, per step 1), `flush()` runs. It executes
   the `doubled`-deriving effect, which calls `doubled.set(...)`, a **nested** write. That nested
   write's own notification loop queues _this_ button's render effect (which reads `doubled()`) into
   `pending`, and `flush()`'s `while (pending.size > 0)` loop drains it in the same pass.
4. **If the button's host (`defineView` or `MountHost`) uses the default synchronous scheduler**,
   that render effect runs right there, synchronously, as part of step 3, so by the time the click
   handler returns the DOM has already repainted with the new `doubled` value. A DOM read performed
   synchronously right after dispatching the click (e.g. in a test) already sees the new frame; there
   is nothing to await.
5. **If the button's host is constructed with an injected rAF/microtask `UpdateScheduler`** (either
   `MountHost`'s constructor option or `defineView`'s `schedule` option), step 3's cascade still
   colors and queues the render, but the commit is deferred until that scheduler's callback runs, for
   example on the next animation frame. A synchronous DOM read immediately after the click will _not_
   see the new frame in this case. This is what `host.updateComplete` is for: `await
   host.updateComplete` resolves only after the deferred flush has run, giving a caller (a test, an
   imperative focus-after-render call, a scroll-into-view) a reliable point to observe the update,
   regardless of which scheduler that host was built with.

The rule of thumb: **signal writes and their effect cascades are always synchronous (Clock A); only
the render frame itself (Clock B) is ever deferred, and only when a host (`MountHost` or
`defineView`) is given a non-default scheduler.** With the default scheduler, awaiting either host's
`updateComplete` resolves on already-settled state rather than waiting for anything.

### A third clock: debouncing genuine wall-clock time before Clock A ever runs

With the default synchronous scheduler, Clocks A and B are both effectively immediate: a
`signal.set()` and its whole effect/render cascade complete before the call that triggered them
returns. Neither clock introduces real wall-clock delay on its own. A **debounce** is different in
kind: it holds a rapidly changing input value for a span of wall-clock time a human perceives before
it is allowed to become a signal write at all. Once the delay elapses and the debounced call fires,
Clocks A and B behave as described above; the debounce sits entirely _upstream_ of both, gating when
the first signal write of the cascade happens and leaving its propagation untouched.

`createDebouncedCallback` (`packages/view/src/debounce.ts`) is the shared primitive for this:
a plain closure-based factory (the same shape as `createAbortHandle`) wrapping a callback so that
a burst of `call()` invocations in quick succession collapses into exactly one `fn` call, `delayMs`
after the _last_ call in the burst, with that call's argument. It is a **debounce**
(a filter-as-you-type input should act once after a pause, so a fixed-cadence throttle does not fit),
and it is **callback-shaped**: its call sites are callback props invoked
from DOM event handlers (`onSearchChange`, `@input`) and none is a signal read reactively, so a signal
wrapper would add a read/subscribe step nothing uses.

Because the held timer is a real `setTimeout`, it survives past a component's teardown unless
cancelled. A `mount*` controller using this must call the returned `cancel()` from its own
`Dispose` (for example, a debounced search setter's `cancel()` in the teardown callback), the same cancel-on-dispose discipline `createAbortHandle` applies to in-flight requests.
Without it, a stale timer can still fire `fn`, and with it a signal write, re-render or
`navigator.navigate`, after the `mount*` graph and the DOM/navigator it closes over are gone.

The default delay is `DEFAULT_DEBOUNCE_MS` (250ms): long enough that a fast typist's per-character
keystrokes collapse into one settled call, short enough that the delay reads as instantaneous once
the user pauses. It sits in the middle of the commonly cited 150-400ms search-as-you-type window.

---

## 2. Events: the decision, and the typed-augmentation recipe

**Decision (binding on the generic layer):** typed **callback-props**, meaning function options passed
into a factory's or component's options object (`defineView`'s `state`/`template` closures, the
primitive factories' `onClick`-style options such as `button({ onClick })`), are the convention for
component APIs in `@statebloom/view` and the primitives built on it, **for same-runtime composition**.
An application view mounting a primitive from a lit-html template receives every callback-prop as a
property.

**The subset of an API that crosses a host boundary also gets a second, declared channel:** a
`CustomEvent`. `CustomEvent` is the channel for "an element that does not know, and should not need
to know, who is listening", and that includes the case where the consumer is another framework.

### The host-boundary consequence of the convention above

**No framework host delivers an `on*`-named callback-prop as a DOM property.** Measured against the
versions pinned in `examples/framework-interop-conformance/README.md`: React 19 and Svelte 5 strip
`on` and `addEventListener` the verbatim remainder, so `onCountChange` becomes a listener for
`CountChange`; Vue 3 hyphenates, so the same prop becomes a listener for `count-change`; Solid 1.9
lowercases, so it becomes `countchange`. Angular 22 refuses `[onCountChange]` with NG0306, but the
`(CountChange)` binding that error proposes is the React/Svelte derivation, so an adopter who
follows it lands in the same place. In every case the element's property stays at its declared
default and **the callback never fires**, with no attribute, no type error, and no warning in a
production build. In development builds, `defineView` warns when a listener for any derived name is
attached while the declared callback-property is still at its default. The warning is a safety net
for the callback-props the dual-channel rule below does not cover; it is not a substitute for that
rule.

This is not an edge case. It is the first thing that happens when someone follows this section's own
recommendation from outside `@statebloom/view`, which is why the consequence is stated here rather than
only cross-referenced.

Vue's failure mode is the worst of these and is worth naming separately: the spelling a React or
Svelte adopter carries over, `oncount-change`, registers nothing in Vue **and** writes the handler's
own source text into the DOM as an attribute, leaving `oncount-change="(event) => {...}"` on the
element.

### The dual-channel rule

**An API that crosses a host boundary ships both channels: the callback-prop, and a declared event
emitted from the same place at the same moment with the same detail.** Same-runtime composition uses
the callback-prop, which keeps its name. The event gives the host's interception something real to
land on: the host converts the prop into a listener regardless, so the element provides an event for
that listener to hear.

### The criterion: what "crosses a host boundary" means

Two conditions, both facts rather than forecasts, and **both** must hold:

1. **The element is exported from a published package entry** (`@statebloom/ui` or
   `@statebloom/view`), so it appears in that package's `custom-elements.json`. Code this
   repository does not own can therefore place the tag in its own markup.
2. **The callback is declared in the element's `properties` channel**, i.e. it is part of the
   element's documented input surface rather than a closure internal to a `defineView` `state()`.

Two cases that look close and do not qualify:

- **A factory option is not a boundary.** `button({ onClick })` is a TypeScript function call in the
  same program that calls the factory. There is no attribute and no property for a host to intercept,
  because the host never sees the call. Only element inputs are at risk.
- **An element composed only inside its own application is not a boundary.** The application's own
  StateBloom views mount it from lit-html templates, where a callback-prop is delivered as a
  property. It fails condition 1.

"Likely to be adopted from another framework" is not part of the test. Condition 1 is a fact about
the package's exports that can be read off the manifest; a criterion an author has to forecast is
one two authors will answer differently.

### The canonical name shape: kebab-case

**Declared boundary events are named in kebab-case**: `value-change`, `count-change`,
`overlay-close`. Every candidate shape was run against all host frameworks (React, Vue and Svelte in
chromium, firefox and webkit; Solid and Angular in happy-dom), and kebab-case is **the only shape
reachable from all of them**. The alternatives each fail on at least one host:

| Emitted name    | plain DOM | React 19 | Vue 3                 | Svelte 5              | Solid 1.9             | Angular 22            |
| --------------- | --------- | -------- | --------------------- | --------------------- | --------------------- | --------------------- |
| `count-change`  | reached   | reached  | reached               | reached               | reached               | reached               |
| `CountChange`   | reached   | reached  | `on:CountChange` only | reached               | `on:CountChange` only | reached               |
| `countchange`   | reached   | reached  | reached               | reached               | reached               | reached               |
| `overlay:close` | reached   | reached  | reached               | **cannot be written** | reached               | **cannot be written** |

`CountChange` is exactly what React and Svelte derive from the `onCountChange` prop an adopter writes
by habit; making it canonical would bless the collision rather than resolve it, and Vue reaches it
only through the non-obvious `on:CountChange`. `countchange` is reachable everywhere but unreadable
past two words and collides with the DOM's own all-lowercase event namespace.

**Do not use a colon-namespaced name.** A colon in an attribute position is Svelte's directive
separator, so `onoverlay:close` parses as a directive `onoverlay` with a `close` modifier and is
**rejected at compile time**: a Svelte adopter cannot write the subscription at all. Angular rejects
it too: a colon in an event binding names a global target (`(window:resize)`), so `(overlay:close)`
fails with "Unexpected global target 'overlay'". This is why `OverlayElement`'s close event is
`overlay-close`.

### There is no universal subscription spelling, and the docs must say so per host

A kebab-case name is reachable from every host, but the _binding_ is spelled differently in each, so
a single recipe would be wrong for most of them.

| Host                 | Subscribing to `count-change`                                   |
| -------------------- | --------------------------------------------------------------- |
| plain DOM / lit-html | `el.addEventListener('count-change', …)` · `@count-change=${…}` |
| React 19             | `oncount-change={…}`                                            |
| Vue 3                | `@count-change="…"` (equivalently `onCountChange`)              |
| Svelte 5             | `oncount-change={…}`                                            |
| Solid 1.9            | `on:count-change={…}` (equivalently `oncount-change`)           |
| Angular 22           | `(count-change)="…"`                                            |

Vue reaches the same event from the `onCountChange` an adopter writes by habit. Vue is the one host
where the habitual spelling works, which is why it must not be generalised.

### Recipe

Use `defineView`'s `events` declaration and `host.emit` to dispatch events and avoid raw `dispatchEvent`. The declaration
is load-bearing rather than metadata: `emit` refuses a name the definition does not declare, so the
manifest's `events[]` cannot drift from what the component dispatches, and the `.d.ts` generator
recovers the detail type for the emitted declaration from the same source.

```ts
// count-button.ts
import { defineView, eventType, html, signal } from '@statebloom/view';

/** Detail payload for the `count-change` boundary event. */
export interface CountChangeDetail {
  count: number;
}

// Module augmentation: teaches TypeScript's DOM lib that any HTMLElement can dispatch/receive
// `count-change`, so `addEventListener('count-change', …)` and a lit-html `@count-change=${…}`
// binding both infer `CustomEvent<CountChangeDetail>` — no manual cast at the call site.
declare global {
  interface HTMLElementEventMap {
    'count-change': CustomEvent<CountChangeDetail>;
  }
}

defineView({
  tag: 'sb-count-button',
  events: {
    'count-change': eventType<CountChangeDetail>(),
  },
  properties: {
    // The callback-prop stays the same-runtime convention. `properties` takes the default value,
    // which is what fixes the type.
    onCountChange: undefined as ((detail: CountChangeDetail) => void) | undefined,
  },
  state: ({ onCountChange }, host) => {
    const count = signal(0);
    const bump = () => {
      count.set(count() + 1);
      const detail = { count: count() };
      // Both channels from one call site, at the same moment, with the same detail. Two call sites
      // are two things to remember, and forgetting one is the silent failure this section describes.
      onCountChange()?.(detail);
      host.emit('count-change', detail);
    };
    return { bump, count };
  },
  template: ({ bump, count }) => html`<button @click=${bump}>${count()}</button>`,
});
```

```ts
// Consumer side — no cast required, `event.detail` is `CountChangeDetail`:
countButton.addEventListener('count-change', (event) => {
  console.log(event.detail.count); // typed
});
```

Two rules make the augmentation hold in practice:

- **Augment `HTMLElementEventMap`** when the event only ever fires on the specific element type that
  dispatches it (or any `HTMLElement`, since the map has no per-tag specialization in the DOM lib
  itself); augment `GlobalEventHandlersEventMap` only if the event is meant to be listened for on
  `document`/`window` as well as elements.
- **Colocate the augmentation with the dispatching module** and keep it out of a shared ambient-types file. The
  event name and its detail shape are that module's contract, and `declare global` merges correctly
  regardless of which file it lives in as long as it is included in the program.

**Where callback-props live on `defineView`:** `defineView` has two input channels, declared
side by side in the same `{ props, properties, state, template }` call. `props` reflects as observed,
kebab-cased HTML attributes and is limited to coercible primitives (`string | number | boolean`); it
cannot carry a callback. `properties` is the rich, property-only channel (objects, arrays, callbacks,
and `Renderable` content), never reflected as an attribute, never coerced, with updates deduped by
`Object.is`. A callback-prop input on a `defineView` element is therefore always declared under
`properties` and never under `props`. The decision table for choosing between the two channels per input (and
the reserved-name rule that makes a shadowing input name throw at definition time) is the authoring
page's "Rich inputs" section (`site/src/pages/getting-started.astro#inputs`); this paragraph only
states the callback-prop corollary.

### What this does not cover

A callback-prop that does **not** meet the criterion still fails silently under a host. The
development-mode warning described above turns that into a named failure. Do not widen the
dual-channel rule to cover it by declaring events for everything: an event name is public surface,
and the package's export snapshot makes adding one a one-way door.

---

## Cross-references

- The two-clock model's file-level sources: `packages/view/src/signals.ts` (Clock A),
  `packages/view/src/reactive-controller.ts` (`MountHost`, the pluggable `UpdateScheduler`),
  `packages/view/src/define-view.ts` (the per-element render effect and its optional `schedule`).
- The auto-batch mechanism referenced in the worked example: `packages/view/src/render.ts`.
- The debounce primitive: `packages/view/src/debounce.ts`
  (`createDebouncedCallback`/`DEFAULT_DEBOUNCE_MS`).
- [`packages/view/README.md`](../packages/view/README.md): package overview; links
  here for the full scheduling/events story.
- [ADR-0006](../adrs/0006-reactive-controller-protocol-scoped-registry.md): the Reactive Controller
  protocol this document's scheduling section builds on. Its §2 records the dev-only
  state-preserving HMR path for `defineView`.
- State-preserving `defineView` HMR, shipped as the `@statebloom/vite-hmr` package: the exact "what
  is / isn't state-preserving" contract is in a scaffolded app's `README.md` ("Hot reloading (dev)"),
  and the implementation is split across `packages/view/src/define-view-hmr.ts` (the swap/registry)
  and `packages/vite-hmr/src/vite-statebloom-hmr.ts` (the Vite plugin, consumed by
  `create-statebloom`'s scaffold and installable directly in an existing app; see that package's
  README). Dev-only and tree-shaken from production.
- **`template()` has no error boundary.** A throw on a signal-driven re-render propagates out of the
  write that triggered it and leaves every sibling view that already re-rendered in the new state, so
  the page can end up half-updated. The runtime does not contain it; an application that needs to
  should catch it around the write, for example at the route.
- [`design_system_authoring.md`](./design_system_authoring.md) §9 ("Coming from React"): maps a
  React developer's `useEffect`/`onClick` intuitions onto this document's scheduling and events
  sections.
