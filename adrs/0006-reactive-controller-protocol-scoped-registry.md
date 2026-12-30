# ADR-0006: Reactive Controller protocol + scoped custom-element registry (StateBloom view layer)

- Status: Accepted. The Reactive Controller protocol, the tag prefix, the registration guard and
  explicit registration are implemented. **Scoped custom-element registries are not built**; they
  remain a possible opt-in tier (§2).
- Date: 2026-07-01
- Scope: how `@statebloom/view` packages reusable stateful behavior, and how StateBloom elements get
  their tag names on a page they share with other code.
- Related: [ADR-0008](./0008-headless-state-exposure-styling-contract.md) (the styling side of the
  same primitives), [ADR-0010](./0010-compound-parts.md) (compound elements, which host controllers),
  [ADR-0011](./0011-baseline-support-floor.md) (the browser support floor),
  [ADR-0017](./0017-progressive-custom-element-ownership.md) (who owns which DOM), and
  [`packages/view/DESIGN.md`](../packages/view/DESIGN.md) (implementation reasoning)
- Supersedes nothing.
- Amended: 2026-12-25: status changed from Draft to Accepted. Three undated addenda (one prefix per
  page, the collision default, state-preserving HMR) were folded into §2, the migration note became
  §3, and the worked examples now use code from this repository.

## Context

StateBloom was extracted from an application. When this decision was made, its view layer had two
gaps that stood in the way of an embeddable library.

**Reusable behavior had no common shape.** On 2026-07-01 the application had about 34
`mount*(container, ...args) => Dispose` functions. Each created an element, wired its subscriptions
and returned a teardown closure. They shared no signature, no named lifecycle and no way to compose
two behaviors. The cost was concrete. Four list views had to rebuild their data readers when the
workspace id arrived after mount. Code that missed that asynchronous rebuild passed its unit tests
and failed end-to-end tests against a fresh stack. A fix written inside one `mount*` function does
not reach the next one. The shared routine extracted for those views worked with no domain coupling
once its scope signal was passed in, which showed that the behavior could be a reusable unit.

**Tag registration is global.** `customElements.define('sb-toaster', ...)` writes to the document's
one global registry. If the page already defines that tag, or loads two StateBloom versions, the
second `define` throws `NotSupportedError`. A library that other pages embed cannot assume it owns a
tag name.

Two facts constrain the solution:

1. **StateBloom does not use LitElement.** `@statebloom/view` is signals-first
   (`signal`/`computed`/`effect` with `html`/`render`), and its elements are plain `HTMLElement`
   subclasses. A lifecycle protocol has to drive rendering through StateBloom's own scheduling, in
   place of Lit's reactive properties.
2. **The core is headless and renders into light DOM.** Consumers bring their own styling, so page
   CSS has to reach the elements. The scoped-registry approach available on 2026-07-01 attached a
   registry to a shadow root, which these elements do not have.

The `mount*` entry point was fine as an imperative façade. What was missing was an object with a
lifecycle underneath it, to which behavior could be attached.

## Decision

### 1. Adopt the Reactive Controller protocol, structurally, over our own host

StateBloom uses Lit's Reactive Controller interface pair with Lit's member names, and takes no
runtime dependency on LitElement. The interfaces are in `packages/view/src/reactive-controller.ts`:

```ts
export interface ReactiveController {
  hostConnected?(): void; // the host connected: acquire subscriptions, readers, listeners
  hostDisconnected?(): void; // the host was torn down: release everything acquired above
  hostUpdate?(): void; // before the host renders: derive state the render reads
  hostUpdated?(): void; // after the host renders: measure DOM, manage focus
}

export interface ReactiveControllerHost {
  addController(controller: ReactiveController): void;
  removeController(controller: ReactiveController): void;
  requestUpdate(): void;
  readonly updateComplete: Promise<boolean>;
}
```

The **host** owns the render loop and the lifecycle edges. A **controller** owns one slice of
behavior, such as a timer, a subscription or roving tabindex. Composing behavior means attaching
several controllers to one host. A controller receives what it needs (signals, element accessors)
through its constructor and does not import an application singleton, so it can be reused and tested
alone.

Three hosts implement the protocol, sharing one internal controller list
(`packages/view/src/controller-registry.ts`):

| Host                                         | Rendering                                          | `hostConnected` runs    |
| -------------------------------------------- | -------------------------------------------------- | ----------------------- |
| `MountHost`                                  | Calls the render callback given to its constructor | Before the first render |
| The element `defineView` generates           | Renders its template into its own light DOM        | After the first render  |
| `CompoundHostElement`, the base for ADR-0010 | None; `requestUpdate()` does nothing               | When the element asks   |

`defineView` connects controllers after its first render because they manage the children that render
creates: `RovingTabindexController` reads its items in `hostConnected`. The parts of a compound
element update through their own effects, so `hostUpdate` and `hostUpdated` never run on that host.

**Scheduling is synchronous by default.** `requestUpdate()` on a connected `MountHost` or `defineView`
element renders before it returns, except that a `defineView` element inside a signal `batch()`
renders when the batch ends. Both accept a scheduler (`MountHost`'s second constructor argument,
`defineView`'s `schedule` option) that can defer the work to an animation frame or a microtask, and
requests made before the scheduler runs are coalesced. In `defineView` the scheduler defers only the
DOM commit and `hostUpdated`. The template still runs as soon as a signal it reads changes, because
that is how it stays subscribed. By default, an update requested from inside a flush is drained in
the same flush, up to 100 iterations, after which the host throws a flush-loop error.

**`updateComplete`** resolves `true` when the pending update commits. It resolves `false` when a render
or an update hook throws, or when the host disconnects first. The error itself propagates to the code
that triggered the update, or to the scheduler that ran it.

**Connect and disconnect are balanced.** Controllers disconnect in reverse order of attachment. An
error in one controller's connect or disconnect hook does not stop its siblings, and is rethrown
after all of them have run. A controller added to a connected host is connected at once, and one
removed from a connected host is disconnected at once.

**The `mount*` façade stays** as an adapter for code that needs an imperative entry point:
`mount*(container) => Dispose` creates an element that owns its host, or composes a `MountHost`
directly, and returns the teardown. This let existing call sites survive while behavior moved to
controllers one at a time. It is not a recommended way to write a new component; use `defineView` for
components and a controller for shared behavior. The `mount-host-compose` lint rule in
`packages/statebloom-lint-preset` reports an exported `mount*` function that wires its own lifecycle,
in files that import `MountHost` or `ReactiveController`.

### 2. The default is a configurable prefix and a registration guard

Light DOM rules out a shadow-root registry as the default (constraint 2), so StateBloom registers in
the global registry and manages the names. The code is `packages/view/src/define-element.ts`.

- **`configureTagPrefix(prefix)`** sets the prefix, which is `sb` by default. An application calls it
  once at startup, before anything registers.
- **`tag(localName)`** resolves a name under the current prefix: `tag('toaster')` returns `sb-toaster`.
  It only builds the name. Library code resolves its tags through it, so the prefix has one source of
  truth. Every `defineX()` function in `@statebloom/view` and `@statebloom/ui` uses the current prefix
  when called without a tag, and `@statebloom/devtools` does the same in
  `installStatebloomDevtools()`.
- **`defineElement(name, ctor, options?)`** is the one registration path. It takes the full tag name.
  Registering the same class under the same tag again does nothing. Without a custom-element registry
  (server rendering, a Node test) it does nothing. `defineView({ tag })` registers through it.

`defineElement` replaced a guard that covered form elements only (`defineFormElement`, removed in
[#204](https://github.com/statebloom/statebloom/issues/204)).

#### One prefix per page

The prefix is module-wide. There is no prefix per application instance, for these reasons:

- **Several instances of one version already work.** They share one copy of the module and register
  the same classes under the same tags, which is the no-op case. They want the same tags, because they
  are the same components.
- **Two versions on one page are the real gap, and a per-instance option would not close it.** They are
  almost always bundled separately, so each has its own copy of the module and its own prefix. Each
  can already set a distinct prefix at startup. The collision goes away only if the two prefixes
  differ, and no local API can coordinate that between separately built bundles. The trap is that
  `sb` is the default for everyone.
- **The cost is high.** Resolving `tag()` per instance would mean threading a resolver through every
  template in the component tree, with no consumer to design it against.

The question reopens when a consumer needs tags that differ per instance.

#### Collisions throw in development and test, and warn in production

A collision is either a tag already held by a different class, or a class already registered under a
different tag (the Custom Elements specification forbids both). In either case the existing
registration stays.

- **Outside production** `defineElement` throws an error that names the tag and the fix.
- **In production** (`NODE_ENV === 'production'`) it logs a `console.warn` and continues, so a
  collision does not take down a page. The second class never backs the tag, and the warning is easy
  to miss.
- **`onCollision`** in `options` replaces the default in every environment. An embedder can pass a
  function that throws, logs to its own telemetry or ignores the collision. It receives the requested
  tag, the class involved and, when the class already has another tag, that tag.

This is the same split StateBloom uses for other authoring errors, such as an unregistered icon name.
A development collision is worth an immediate error because it is a real bug: two components chose one
tag, one module was loaded as two copies, or a test registered a tag twice. `defineView` creates a new
class on every call, so calling it twice with one tag is a collision too.
`packages/view/src/define-element.test.ts` and `packages/view/src/define-element.node.test.ts` cover
both defaults and the override.

#### Hot reload does not trip the collision error

Without a plugin, nothing accepts a hot update for a module that registers an element, so Vite reloads
the page. The new page starts with an empty registry, and no collision occurs.

State-preserving hot reload is an opt-in for `defineView`. `@statebloom/vite-hmr` provides it, and the
`create-statebloom` template enables it. It has to avoid the collision path, because a registered
class cannot be replaced and re-running the module creates a new one:

- **Mechanism.** The generated class stays registered and reads its options through a mutable
  reference. When an edited module calls `defineView` with the same tag, the hook swaps that reference
  and re-renders the live instances in place, keeping compatible state. `defineElement` is not called.
  A changed `schedule` or `devtools.redact` takes effect with the swap, and a changed `properties`
  default for elements created after it: live ones keep their value.
- **Opt-in.** The swap happens only after `installDefineViewHotReload()` runs, which the plugin injects
  in the dev server. Without it, a repeated `defineView` with one tag throws as described above. With
  it, a repeated tag is read as an edit of the same component, including when two components have
  picked the same tag by mistake. That is the tradeoff of turning it on.
- **Fallback.** An edit that cannot be swapped reloads the page. That covers changes to the declared
  `props` or `properties` names, a prop's default, attribute or reflect flag, the declared `events` or
  their dispatch options, and the declared `cssStates` names. An error thrown while swapping also
  reloads.
- **Production.** The swap code is reachable only from a `process.env.NODE_ENV !== 'production'`
  branch, so a production build drops it, whether or not the hook is installed. A nullable hook alone
  would not achieve that, because a bundler cannot prove the variable stays `null`.
  `packages/view/src/define-view-hmr.prod-bundle.node.test.ts` checks esbuild and Vite builds.

#### Scoped registries are not built

A scoped registry would let two libraries use one tag name with no coordination, which is stronger
isolation than a prefix. It was accepted as an opt-in tier for primitives that need shadow DOM and for
pages that must run several versions side by side. No package ships it. The one StateBloom element with
a shadow root, `<sb-select-trigger>` (ADR-0017, profile 4), has no element of its own in it.

The route named on 2026-07-01 was open-wc's `ScopedElementsMixin` over the
`@webcomponents/scoped-custom-element-registry` polyfill. The platform has moved since. As checked on
2026-12-25:

- Native scoped registries are
  [Baseline Newly available since 2026-10-27](https://web-platform-dx.github.io/web-features-explorer/features/scoped-custom-element-registries/).
  Under ADR-0011, using them needs a capability check and a fallback.
- The native API can also
  [scope a registry to an individual element](https://developer.chrome.com/blog/scoped-registries), so
  a shadow root is no longer the only place to attach one. Ordinary page markup still uses the
  document's registry, and
  [a node's registry cannot be changed once set](https://developer.mozilla.org/en-US/docs/Web/API/CustomElementRegistry/initialize).

The default therefore stays the prefix and the guard. Anyone building the tier should start from the
native API and decide again which elements it applies to.

### 3. Registration is an explicit call

A module that calls `customElements.define()` when it loads depends on being loaded. TypeScript erases
an import used only for types, and a bundler can drop an import from a package marked free of side
effects. The element then never registers and stays inert. In the originating application this passed
unit tests, which import the module directly, and failed in the bundled application. A library is more
exposed, because the consumer owns the bundler configuration.

So importing a StateBloom package registers no elements. Registration happens in a function the
application calls: `defineInput()`, `defineSelect()`, `defineView({ tag })`, or a function such as
`openDialog()` that registers the element it is about to create. A bundler keeps a call the application
makes, and the guard in §2 makes repeating it safe. Spectrum Web Components addresses the same problem
with a separate registering entry point per component.

Each package declares its remaining side effects in `package.json`. `@statebloom/view` and
`@statebloom/devtools` set `"sideEffects": false`. `@statebloom/ui` lists its CSS files and
`dist/merge.js`, which registers a class merger. A package that adds a module which registers elements
on import must list that module.

## Worked examples

### A controller on a `defineView` element

From `examples/devtools-demo/src/docs/composition.ts`. The controller acquires its timer on connect and
releases it on disconnect. The template reads the controller's signal, so no `requestUpdate()` call is
needed.

```ts
export class ClockController implements ReactiveController {
  readonly now = signal(new Date());
  private timer = 0;

  constructor(host: ReactiveControllerHost) {
    host.addController(this);
  }

  hostConnected(): void {
    this.timer = setInterval(() => this.now.set(new Date()), 1000);
  }

  hostDisconnected(): void {
    clearInterval(this.timer);
  }
}

export const ClockView = defineView({
  tag: 'docs-clock',
  state: (_inputs, host) => ({ clock: new ClockController(host) }),
  template: ({ clock }) => html`<time>${clock.now().toISOString()}</time>`,
});
```

### One controller on two hosts, and a `mount*` façade

`examples/devtools-demo` builds one member picker twice. In `member-picker-stage2.ts` a `defineView`
element is the host:

```ts
new RovingTabindexController(host, {
  container: () => host.querySelector('[data-list]'),
  items: () => [...host.querySelectorAll<HTMLElement>('[data-option]')],
});
```

In `member-picker-stage3.ts` a hand-written element owns a `MountHost` and attaches the same controller
with the same accessors. The element calls `host.connect()` and `host.disconnect()` from its own
lifecycle callbacks, and paints in the host's render callback. The façade is then short:

```ts
export function mountMemberPicker(container: HTMLElement, config: MemberPickerConfig): Dispose {
  const el = document.createElement(MEMBER_PICKER_STAGE3_TAG) as MemberPickerElement;
  el.configuration = config;
  container.append(el);
  return () => {
    el.remove();
  };
}
```

[The tutorial](../guides/one_spectrum_tutorial.md) walks through both versions.

## Consequences

Positive:

- Reusable behavior has a name, a lifecycle and a composition rule. A lifecycle fix made in a
  controller reaches every consumer.
- The interfaces match Lit's, so controllers can move between the two libraries with no shared
  dependency, within the limits below.
- `mount*` call sites could migrate one controller at a time, and each step could be reverted.
- The registration default works in light DOM, and two versions can share a page under distinct
  prefixes.
- Registration does not depend on how a consumer's bundler treats side effects.

Tradeoffs:

- **A prefix is weaker isolation than a scoped registry.** Two versions coexist only if they choose
  different prefixes, and a page that already holds a prefixed tag keeps it.
- **Matching Lit's names invites the assumption that StateBloom is Lit.** The match is structural, and
  behavior differs. StateBloom hosts render synchronously by default. `updateComplete` resolves
  `false` on an error, where Lit's rejects. `removeController` disconnects the controller, where Lit's
  only forgets it. A `defineView` element runs `hostConnected` after its first render, where Lit runs
  it before. A controller that relies on `requestUpdate()` to repaint does nothing useful on a
  compound element. No test in this repository runs a Lit controller on a StateBloom host, or the
  reverse.
- **StateBloom maintains its own hosts and scheduling.** That is code LitElement would have supplied.

## Rejected alternatives

- **Standardize the `mount*` signature without a lifecycle protocol.** It would align the arguments and
  leave composition unsolved. Each function would still wire its own subscriptions, which is where the
  asynchronous rebuild bug came from.
- **Adopt LitElement.** It would add a second reactivity system beside signals, along with
  property-based updates and a shadow root by default. That conflicts with a small signals core that
  renders into light DOM. Matching the interface gives controller interoperability without the
  dependency.
- **Scoped registries as the default.** The approach available on 2026-07-01 needed a shadow root,
  which the light-DOM core does not create. §2 records what has changed and why the default stands.
- **Keep fixed global tags and document the collision as a limitation.** A page with a conflicting tag
  could not embed the library, which was the problem to solve.
- **Register as a side effect of importing a module.** It depends on bundler behavior the library does
  not control (§3).
- **A tag prefix per application instance.** It would not separate two bundled versions, and it would
  touch every template (§2).
