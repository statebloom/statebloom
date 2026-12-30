# framework-interop-conformance

One shared conformance specification, eight hosts: **plain DOM** (the control), **React**, **Vue**,
**Svelte**, **Solid**, **Angular**, **Lit** and **Preact**. It proves that a StateBloom element keeps
[ADR-0017](../../adrs/0017-progressive-custom-element-ownership.md)'s one-writer
ownership contract under realistic host-framework rerenders — including the round-trip binding
(element callback → host state → element input) that must converge instead of looping.

This package is **adopter evidence only**. `react`, `react-dom`, `vue`, `svelte`,
`@sveltejs/vite-plugin-svelte`, `solid-js`, `lit`, `preact` and
`@angular/{core,compiler,common,platform-browser}` are
`devDependencies` of this private workspace and of nothing else: they reach no publishable
StateBloom package and no production bundle
(`scripts/framework-dependency-containment.test.ts` fails otherwise).

## Documentation samples

`src/samples/` holds every React, Vue, Svelte, Solid and Angular sample of the docs site, so a page
prints code that was compiled and run. `samples.test.ts` mounts each one in the three engines. For the
five framework pages it checks `defaultValue` against `value`, the events and `defer-hydration`, and
for React it hydrates server markup. The React samples of the component pages are mounted with
nothing reported on the console.

`pnpm build` type-checks the `.ts` and `.tsx` files, with the tags typed by the packages' `jsx/`
entries; `src/types/` holds what those types refuse. It
does not type-check the templates of the `.vue`, `.svelte` and Angular samples: the tests compile and
run them. The Vue, Solid and Svelte compilers run as Vite plugins (`sample-compilers.ts`).

## Live children

`src/live-children.test.ts` runs in the three engines and mounts one `defineView` element with
`shadow: shadowRoot()` in each of the eight hosts. The host adds, moves and removes the children, and each
time the slots show what the host rendered, with the same nodes for the items it kept. React also hydrates
children the server sent. In an element without the option the same updates make a development build
report SB313, in every host.

## Verified versions

Recorded so an upgrade is a deliberate act. The real-browser leg prints the resolved versions on
every run, so a drift between this table and reality is visible without trusting the table.

| Host      | Version | Notes                                                                      |
| --------- | ------- | -------------------------------------------------------------------------- |
| plain DOM | —       | The control: no framework, hand-written render/keying/conditional logic    |
| React     | 19.3.1  | `createRoot` + `act`, `createElement` (no JSX intrinsic tag)               |
| Vue       | 3.5.47  | `createApp` + a render-function component (`h`), no SFC compiler           |
| Svelte    | 5.60.2  | A real compiled `.svelte` component, runes, `mount`/`tick`                 |
| Solid     | 1.9.20  | `render` + `solid-js/h` hyperscript (no JSX compiler), `Show keyed`        |
| Angular   | 22.2.3  | JIT (`@angular/compiler` at run time), zoneless, `CUSTOM_ELEMENTS_SCHEMA`  |
| Lit       | 3.3.3   | A real `LitElement` host, `lit/static-html.js` templates, `.prop`/`@event` |
| Preact    | 11.3.0  | `render` + `h` + hooks, `act` from `preact/test-utils` (no JSX compiler)   |

Angular is JIT-only on purpose: its AOT compiler (`@angular/compiler-cli`) requires a TypeScript
version this repository does not use, so the template compiler runs in the page instead of at build
time. That leaves AOT's build-time template type-checker unmeasured. The four `@angular/*` packages
are pinned to the exact version above, so that they move together.

Engines for the real-browser leg: chromium, webkit and firefox, the same three
`playwright.config.ts` covers.

## The two legs

| Leg                | Command                                    | Coverage                                                          |
| ------------------ | ------------------------------------------ | ----------------------------------------------------------------- |
| happy-dom (vitest) | `pnpm test` here                           | 16 of the 18 fixture cases × 8 hosts                              |
| real browser       | `pnpm check:framework-interop-conformance` | the 18 fixture cases and 42 component cases × 8 hosts × 3 engines |

Both legs run **the same file** — `src/spec/conformance-spec.ts`. Neither leg has assertions of its
own; `src/conformance.test.ts` and `src/browser/run-in-page.ts` are drivers. That is what makes this
one contract rather than two that happen to agree.

Two cases are real-browser only, for measured reasons:

- `scenario-3-pre-definition-property-replay`: it is about native upgrade, and ADR-0017 does not
  accept happy-dom as proof of upgrade timing and order. happy-dom 21 does upgrade elements, but
  departs from the specification, for example by calling `connectedCallback` twice when it upgrades
  an element on connect.
- `a11y-real-enter-key-activates-the-control` — a synthetic `KeyboardEvent` does not drive a native
  button's default activation identically across engines, so the press has to come from outside the
  page. The harness and the page hand off through `window.__conformance.keyboardRequests`.

`pnpm check:framework-interop-conformance --browser chromium` runs one engine.

## The component cases

The 18 cases above use a fixture element and measure the hosts. `src/components/` measures every shipped
component: one case for each `sb-*` element of `@statebloom/ui` and `@statebloom/view`, in each host. The
elements of a compound (accordion, radio group, select, toggle group) are one case. The case

1. mounts the component with first options, through the host's property syntax, and with the
   children the host owns, if it has any;
2. focuses a control and changes something as a user would, then renders the host again with equal, newly
   built input, and expects the same element, the same focus and the user's change;
3. sets other options, and expects them to show with focus where it was;
4. adds and removes host-owned children, and expects the others to stay the same nodes;
5. acts as a user behind every event the component declares, and expects the host's own event syntax to
   hear each exactly once; a function the component takes that has no event is checked through that
   function;
6. unmounts, with nothing written to the console at any point.

`component-cases.ts` has one entry per component, `component-spec.ts` runs the steps, and `hosts/` has one
generic component per framework that renders an entry in that framework's syntax. `coverage.json` lists
the components, the parts of the compounds and the declared events. `pnpm check:component-elements`
compares that list with the shipped elements, so a new element or event without a case fails there.

These cases need a real browser: happy-dom has no popovers or form internals.

### What a host has to know

- **Preact and `value`.** Preact compares a `value` prop with the DOM property on every render and
  writes it when they differ, as it does for an input. `value` on `sb-accordion`, `sb-radio-group`,
  `sb-select` and `sb-toggle-group` is therefore always the host's: keep it in state from `change`, or omit the
  prop to leave the choice to the element. The other hosts write a property only when the host's own
  value changed. The four entries declare this (`overwrites`), and their cases expect it.
- **`sb-dialog`** clears its own `open` when the user closes it. Clear yours on `dialog-close`: a host
  that still holds `true` does not write it again, and the dialog stays closed the next time.
- **Solid** writes any prop on a hyphenated tag as a DOM property. Write an attribute as `attr:name`.

## Supported input channels, per host

This is the finding with the most consequence for adopters, and it holds in the five frameworks that read an `on*` name as an event (Angular refuses it):
**an `on*`-named callback property is never delivered as a property.** Four hosts intercept the
name as an event registration, each deriving its own event name from it; Angular refuses the
binding outright:

| Host    | `label` (attribute-backed)   | `config` (rich object)       | `onCountChange` (callback)                                                      |
| ------- | ---------------------------- | ---------------------------- | ------------------------------------------------------------------------------- |
| React   | prop → DOM property          | prop → DOM property, by ref  | **intercepted** → `addEventListener('CountChange')`; use a `ref`                |
| Vue     | prop → DOM property          | `.config` → DOM property     | `.onCountChange` → DOM property (plain form → `'count-change'`)                 |
| Svelte  | attribute binding → property | attribute binding → property | **intercepted** → `addEventListener('CountChange')`; use `bind:this`            |
| Solid   | prop → DOM property          | prop → DOM property, by ref  | **intercepted** → `addEventListener('countchange')`; `prop:onCountChange` works |
| Angular | `[label]` → DOM property     | `[config]` → DOM property    | `[onCountChange]` **rejected** (NG0306); use a `#ref` view query                |

Solid lowercases, which makes `countchange` a third derivation, and its `prop:` namespace is, like
Vue's `.` modifier, a declarative way to the property. Under `solid-js/h` it takes an accessor
(`'prop:onCountChange': () => fn`), because `h` calls any function-valued prop not named `on…`.
The lowercasing applies to every property of several words: `initialValues` reaches the element as
`prop:initialValues`. A Svelte spread on a `<svelte:element>` lowercases too, so there such a property needs an
attachment that assigns it.
Angular's NG0306 is the loudest outcome in the matrix, but its message proposes
`(CountChange)=...`, which subscribes to the React/Svelte derivation and loses the callback
silently. Solid and Angular both write a DOM property before the tag is defined too, so neither
loses a rich object to the attribute channel the way the other three hosts do.

**Angular's compiler requirement is an adopter obligation:** every component whose template names a
StateBloom tag needs `schemas: [CUSTOM_ELEMENTS_SCHEMA]`. Measured without it (JIT, dev mode): a
not-yet-defined tag logs NG0304 ("not a known element") and NG0303 for each property binding on it;
an already-defined tag stays quiet, because the run-time check consults the live registry. The
Angular host carries the schema and nothing here works around its absence.

StateBloom's authoring contract names `onSearchChange`-style callback-props as _the_ component-API
convention (`guides/runtime-authoring-contract.md` §2), so this collision sits
on the path every adopter walks. `src/hosts/property-channel.ts` carries the measurements and the
one shared escape hatch.

### A dev-mode warning names the interception

In development builds, `defineView` reports the collision the table above describes instead of
leaving it silent. When a listener for a name a host derives from a declared callback-property
(`CountChange`, `count-change` or `countchange` from `onCountChange`) is attached to the element and
the property is still at its declared default a microtask later, it warns once per definition,
naming the element, the property, the derived name and the host's fix:

```
[StateBloom dev] <sb-interop-fixture-3651-react>: a "CountChange" event listener was attached, but
the callback property `onCountChange` is still at its declared default — a host framework
intercepted the `onCountChange` prop as an event registration (React 19 and Svelte 5 derive
"CountChange" from it), so the callback will never fire. React: assign it through a ref — …
```

`callback-prop-interception-diagnostic-3651` drives the positive arm through each host's own
`onCountChange` binding, not through a hand-written `addEventListener`, because the instrumentation's
real risk is missing a host's registration path and reading as "no collisions found". Both legs run
it on every host: React and Svelte warn for `CountChange`, Vue for `count-change`, Solid for
`countchange`, Angular's `(CountChange)` (the binding its own NG0306 message proposes) for
`CountChange`, and the plain-DOM control's hand-written `addEventListener('CountChange')` for
`CountChange` (Svelte's probe also reports `count-change`, because it always registers its
`oncount-change` attribute too). The same case asserts the correctly wired mount stays silent, on
the same definition, before the collision runs. With the diagnostic switched off the case fails.
Solid is why the diagnostic knows a third derivation: with only the first two, Solid's row fails.

What stays silent: a callback-property nobody wired and nobody listened for, a property written in
the same synchronous patch as the listener, and a listener for a name the element declares in
`events` (the paired channel working as designed). One blind spot: a listener registered before the
tag is defined lands on the pre-upgrade `HTMLElement` and is not seen. The diagnostic adds no export
and folds out of production builds; `@statebloom/view`'s
`define-view-callback-collision-check.prod-bundle.node.test.ts` asserts its text is absent from an
esbuild production bundle.

### A callback nested inside a rich object prop survives every host

The table above is about the prop's name. A callback that is not a top-level prop at all (one field
inside an object the host passes as a single property) is delivered untouched:

| Host      | `config.onValueChange`                                    |
| --------- | --------------------------------------------------------- |
| plain DOM | delivered; same object reference, same function reference |
| React     | delivered; same object reference, same function reference |
| Vue       | delivered; same object reference, same function reference |
| Svelte    | delivered; same object reference, same function reference |
| Solid     | delivered; same object reference, same function reference |
| Angular   | delivered; same object reference, same function reference |

Measured by `nested-callback-in-a-rich-object-prop-3650`, which both legs run for every host. The
two adjacent facts (an `on*` prop is intercepted, an object prop travels by reference) do not by
themselves prove that a function survives the object channel; this case measures it directly.

**This decides how much of StateBloom is exposed to the interception.** No element in
`packages/view/custom-elements.json` or `packages/ui/custom-elements.json` exposes a top-level `on*`
field: an element reports with events. Functions reach an element inside its options, such as the
`cell` of a column of `sb-table`, which is the shape this case measures as safe. The `on*` names in the
packages are options of functions such as `openDialog()`, which no host can intercept.

The case asserts reference identity, not just callability: Svelte's deep `$state` proxies nested
objects, and a proxy forwards `get`, so "a function is there" and "it is the function the host
passed" are different claims. It also carries a vacuity arm: the same mount with no nested callback
must deliver `undefined`. Shallow-copying the object in a host fails the identity check, and
removing the callback fails the delivery check.

### Lit and Preact

**Lit** has no interception: `.onCountChange=${fn}` is a property binding, so the callback arrives as
a property with no element reference, and `.config=${value}` writes a DOM property before and after
the tag is defined. Its `@name=${fn}` event binding registers the verbatim name, so all four declared
shapes (`count-change`, `CountChange`, `countchange`, `overlay:close`) are reachable with one
spelling. The interception diagnostic is driven through `@CountChange`, the nearest real equivalent,
as for Angular's `(CountChange)`.

**Preact** behaves like React for properties (a prop is a DOM property once the name exists on the
upgraded instance, an attribute before; `on*` props are event registrations, so the host delivers the
callback through a `ref`). It differs in the name it derives: `onCountChange` registers `countchange`
(lowercased, Solid's derivation), while `oncount-change`, `oncountchange` and `onoverlay:close`
register the verbatim remainder.

## Which declared event name each host can subscribe to

The table above is the problem; this one is the way out. A callback-prop that crosses a host
boundary ships a declared `CustomEvent` (the `events` channel) alongside it, which leaves one
question: **which event name can each host reach using only its own declarative syntax**, with no
element reference? Measured across all four name shapes, on every host, by both legs:

| Emitted name    | plain DOM | React 19          | Vue 3                              | Svelte 5             | Solid 1.9                                         | Angular 22           |
| --------------- | --------- | ----------------- | ---------------------------------- | -------------------- | ------------------------------------------------- | -------------------- |
| `count-change`  | ✅        | `oncount-change`  | `@count-change`, `on:count-change` | `oncount-change`     | `on:count-change`, `oncount-change`               | `(count-change)`     |
| `CountChange`   | ✅        | `onCountChange`   | `on:CountChange` only              | `onCountChange`      | `on:CountChange` only                             | `(CountChange)`      |
| `countchange`   | ✅        | `oncountchange`   | `@countchange`                     | `oncountchange`      | `oncountchange`, and `onCountChange` (lowercased) | `(countchange)`      |
| `overlay:close` | ✅        | `onoverlay:close` | `on:overlay:close`                 | ❌ cannot be written | `on:overlay:close`                                | ❌ cannot be written |

The derivation rules behind it: **React and Svelte** strip `on` and subscribe to the verbatim
remainder, case preserved. **Vue** has two forms that derive different names from the same string:
`onXxx` hyphenates (`onCountChange` → `count-change`) while `on:xxx` takes the rest verbatim.
**Solid** has the same two-form split with a different first rule: `onXxx` lowercases
(`onCountChange` → `countchange`), `on:xxx` is verbatim. **Angular**'s `(name)` is verbatim, except
that a colon is its global-target separator, so `(overlay:close)` is rejected by the template
compiler ("Unexpected global target 'overlay'").

Three findings with consequences beyond the table:

- **Kebab-case is the recommended canonical shape**: the only one reachable from every host. But
  there is no universal _spelling_: React and Svelte write `oncount-change`, Vue `@count-change`,
  Solid `on:count-change`, Angular `(count-change)`. A convention can standardise the name, never
  the binding.
- **`overlay:close` is unreachable from Svelte and from Angular**, because a colon is Svelte's
  directive separator and Angular's global-target separator; both fail at compile time rather than
  silently. This is why `DialogElement` emits `dialog-close`.
- **Vue's `oncount-change` is the worst outcome in the matrix.** `isOn` requires a non-lowercase
  third character, so Vue does not recognise it as a listener at all: it emits no warning and writes
  the handler's own source text into the DOM as an attribute. It is also the exact spelling a React
  or Svelte adopter would carry over.

`src/hosts/property-channel.ts` carries the full reasoning; every cell above is pinned by the
`event-name-shapes-3647` case, so the table cannot drift from what the suite asserts.

### A real, shipped element's event, end to end

The two sections above measure name shapes against a synthetic fixture. This one measures the
consequence on a real, published element: `@statebloom/view/overlays`' `DialogElement`, mounted
through each host, driven through its real close interaction (`open` set, its own rendered close
button clicked), with no `host.emit` and no synthetic detail echo.

| Host      | `ondialog-close`/`h(): onDialogClose` receives |
| --------- | ---------------------------------------------- |
| plain DOM | `dialog-close`                                 |
| React     | `dialog-close`                                 |
| Vue       | `dialog-close`                                 |
| Svelte    | `dialog-close`                                 |
| Solid     | `dialog-close` (`on:dialog-close`)             |
| Angular   | `dialog-close` (`(dialog-close)`)              |

`real-primitive-dialog-close-3650` carries this case; `SvelteEventProbe.svelte`'s
`ondialog-close` attribute is the one addition it needs beyond what `event-name-shapes-3647`
wires, since Svelte's declarative event attributes are compiled literals, not a parameterisable
list.

Two more channel facts the matrix pins:

- **Before the tag is defined**, React, Vue and Svelte fall back to the attribute channel, so a rich
  object would be stringified to `[object Object]` and lost. Assigning through the host's element
  reference plants an own data property instead, which is what `defineView`'s pre-upgrade replay path
  consumes. Vue's `.prop` modifier is the one _declarative_ form among those three that works
  pre-upgrade. Solid and Angular need no workaround: both write a DOM property even to an undefined
  tag (measured in happy-dom; scenario 3 itself is real-browser only).
- **Svelte's deep `$state` proxies nested objects**, so a rich input routed through it arrives as a
  proxy rather than the object the host passed. `$state.raw` is the right tool for an input the host
  replaces wholesale; the Svelte host uses it, and Vue's `shallowRef` is the same choice.

## Intentional limits

- **A framework's conditional block re-creates the element.** `{#if}` / `v-if` / a React
  conditional / Solid's `<Show>` / Angular's `@if` returns a _new_ instance with fresh state on
  reinsertion, which scenario 7 asserts. The
  documented reconnect contract (same node re-inserted, `state()` not re-run, projected content kept
  with no re-capture, terminal disposer not re-armed) is reachable only by moving the node itself.
- **A changed identity key is replacement, not state loss** (scenario 8). The distinction is asserted
  in both directions so neither can be mistaken for the other. Angular has no keyed block: its host
  uses a one-item `@for` tracked by a field (`track item.key`). Tracking the bare key by identity
  makes Angular's dev build warn NG0956 on exactly this replacement, which scenario 9's
  clean-console rule fails on.
- **Projection is one-time in the light DOM.** Author-provided children are moved into the rendered region
  on first connect and never re-captured; a host that re-renders _into_ that region is outside the
  contract, and development says so (SB313). An element with the `shadow` option leaves them to the host.
- **No adapter, no wrapper.** Nothing here ships a framework binding layer. Where a framework needs
  an escape hatch, the escape hatch is three lines of adopter code and is documented above. One
  framework does impose a compiler requirement (Angular's `CUSTOM_ELEMENTS_SCHEMA`), and it is
  documented as an adopter obligation above rather than worked around.
- **Solid never re-runs a component.** Its "host render", like Svelte's, is an effect over the
  host-owned state the element depends on, and that is what scenarios 4 and 10 bound. Solid is also
  the one framework host that measures one template evaluation per click, like the plain-DOM
  control: it propagates the write-back synchronously inside the click, so it coalesces.

## Layout

```
src/fixture/interop-fixture.ts    the one StateBloom element every host embeds
src/spec/conformance-spec.ts      the shared specification: 18 fixture cases
src/spec/types.ts                 the host-adapter contract
src/spec/runner.ts                what counts as a pass, defined once
src/hosts/*                       the eight hosts
src/components/*                  one case per shipped component, and the hosts that render them
src/conformance.test.ts           happy-dom driver
src/live-children.test.ts         changing children, with and without a shadow root, in real browsers
src/browser/run-in-page.ts        real-browser driver
```
