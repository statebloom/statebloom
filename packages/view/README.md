# @statebloom/view

<!-- generated:definition -->

StateBloom helps you build interfaces using web standards. Ready-made components can be used alone or inside React, Vue, and other frameworks. It is made for applications that run in the browser behind a login, such as dashboards, admin consoles and internal tools.

<!-- /generated:definition -->

`@statebloom/view` is its signals and custom-element renderer, the package that draws StateBloom
views.

Per [ADR-0006](../../adrs/0006-reactive-controller-protocol-scoped-registry.md), it has two
independent halves that compose but do not depend on each other beyond the shared signal core:

- **Reactivity core** (`signals.ts`): push-pull fine-grained signals/computed/effect, the
  lazy/glitch-free "reactively" (Solid/TC39-Signals-style) marking algorithm, with no virtual DOM and
  no diff pass.
- **Owned renderer** (`virtual-list.ts`, `define-view.ts`, `define-element.ts`, the controller
  primitives): a recycled, keyed, virtualized row pool for large lists, plus the low-ceremony
  `defineView` authoring factory and the Reactive Controller protocol behavior attaches to. lit-html
  sits on top of the signal core for templating as an implementation detail. It is not a public
  dependency surface (`html`/`svg`/`render`/`nothing`/`ifDefined`/`live`/`keyedRepeat`/`ref`/`createRef` are
  re-exported so consumers never import lit-html directly; see "Curated template directives" below).

## Entry points

An application imports from the root, `@statebloom/view`, and that is enough to write components. Each of
the other entries is one advanced subject that you add when you need it. Every entry is public API. An
export is on one entry only; the names that `/signals` and `/announcer` share with the root are the
exception. `npx --no statebloom-help <export>` prints the entry of a name, and the
[API reference](https://docs.statebloom.dev/api/view/) marks each export as core or advanced.

| Entry point                                | For                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@statebloom/view`                         | **The core.** Components (`defineView`), signals (`signal`, `computed`, `effect`, `batch`, `untrack`, `onCleanup`, `readonly`, `fromObject`), templates (`html`, `svg`, `render`, `nothing`, `ifDefined`, `live`, `keyedRepeat`, `createRef`, `ref`, `cx`, `styleProperties`, `safeUrl`, `trustedHtml`, `trustedUrl`), registration (`defineElement`, `tag`, `setTagPrefix`), icons, `visuallyHiddenClass`, `resolveTextDirection`, and what the page around them needs: `announce`, `skipLink`, `onRenderError`, `installUnregisteredElementCheck`. No third-party package but lit-html. |
| `@statebloom/view/primitives`              | The headless elements that are part of the page: accordion, radio group, toggle group and split pane (`defineAccordion`, `defineRadioGroup`, `defineToggleGroup`, `defineResizable`), and `CompoundHostElement` with `CustomStates` to build one of your own.                                                                                                                                                                                                                                                                                                                             |
| `@statebloom/view/overlays`                | The overlay shells (behavior-owning, but styled with Tailwind utilities, see the `@source` note below): modal `DialogElement`, `PopoverElement`, `TooltipElement`, `MenuElement`, `ToasterElement` + the `toast` bus, `ComboboxElement`, `CommandElement`, `ContextMenuElement`, `MenubarElement`, and the `Select` family. Positioning stays behind `AnchorController`.                                                                                                                                                                                                                  |
| `@statebloom/view/forms`                   | The form primitives: `field`/`fieldA11y`, `fieldArray`, `formErrorSummary`, the `FormAssociatedElement` draft→commit base with per-field Zod-issue surfacing, `formValue()`, which makes a `defineView` element a form control, and `formControl()`, which gives a class the members of one. The schema-driven `DeclarativeFormElement` lives in `@statebloom/ui/forms` because it composes `@statebloom/ui` primitives, and this package never depends on that one. Message text comes from `/messages`.                                                                                 |
| `@statebloom/view/virtual-list`            | `createVirtualList`, the `<sb-virtual-list>` element over it (`defineVirtualList`, `virtualList()`), and `bindProjection`, which feeds either from a live query, with `coalesce` and the `ProjectionDelta` type.                                                                                                                                                                                                                                                                                                                                                                          |
| `@statebloom/view/table`                   | `createTable`, the `<sb-table>` element over it (`defineTable`, `table()`) and `applyTableQuery`, with their types.                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `@statebloom/view/reorder-list`            | The `<sb-reorder-list>` element (`defineReorderList`, `reorderList()`): your own `<ul>` or `<ol>`, with items the user can drag, or move by a menu and by the keyboard. Loads `@floating-ui/dom`.                                                                                                                                                                                                                                                                                                                                                                                         |
| `@statebloom/view/growing-rows`            | `enableGrowingRows`, for lists and tables whose rows are as high as their text; see [Rows that grow with their text](#rows-that-grow-with-their-text).                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@statebloom/view/reorderable-rows`        | `enableReorderableRows`, for lists and tables whose rows the user drags, or moves by a menu and by the keyboard; see [Rows the user can move](#rows-the-user-can-move). Loads `@floating-ui/dom`.                                                                                                                                                                                                                                                                                                                                                                                         |
| `@statebloom/view/async`                   | Work that finishes later: `createAsyncResource`, `createAbortHandle`, `createLazyComponent`, `createDebouncedCallback` and `createFrameWriter`.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `@statebloom/view/shortcuts`               | Keyboard shortcuts of an application: `bindShortcuts`, and `shortcutText` and `shortcutAria` for the text to show. [Keyboard shortcuts](https://docs.statebloom.dev/shortcuts/) has the rules.                                                                                                                                                                                                                                                                                                                                                                                            |
| `@statebloom/view/context`                 | The Context Protocol pair: `createContext`, `ContextProvider`, `ContextConsumer`, `ContextRequestEvent` and `consume`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@statebloom/view/shadow`                  | `shadowRoot`, for the `shadow` option of `defineView`: a component with a shadow root, live slots and styles of its own.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `@statebloom/view/controllers`             | The Reactive Controller protocol (`ReactiveController`, `ReactiveControllerHost`), `MountHost` to attach a controller to an element `defineView` did not make, with the `MountHostFlushLoopError` it throws on an update loop, and `RovingTabindexController`.                                                                                                                                                                                                                                                                                                                            |
| `@statebloom/view/anchor`                  | `AnchorController` and its engine, options and `Placement` types, for anchored positioning. Loads `@floating-ui/dom`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `@statebloom/view/announcer`               | The whole announcer module: the `announce` of the root, `mountAnnouncer`, `unmountAnnouncer`, which resets it between tests, and the timing constants.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@statebloom/view/messages`                | The message catalog: `MessageCatalog` types every text the elements show or announce, `provideMessages` and `messageLocale` translate it, `messageSource` serves an element of your own.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `@statebloom/view/signals`                 | The whole reactivity core without the renderer: the signal functions of the root, `unowned`, the inspection functions and `keyedMap`.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `@statebloom/view/element`                 | `declareElement`, `declaredElement` and `elementFactory`: what the elements of `@statebloom/ui` are made with. One declaration gives an element its attributes, properties, option types, factory and manifest entry. For an element written by hand: `upgradeProperties`, `setDefaultDisplay`, `getTagPrefix`, `DEFAULT_TAG_PREFIX`, `iconClass` and the `MOTION_*` timing tokens. An application component uses `defineView`.                                                                                                                                                           |
| `@statebloom/view/latency-budget`          | The `measureBudget`/`assertWithinBudget` gate and `observeInputLatency`, without signals or the renderer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `@statebloom/view/content-security-policy` | `PAGE_POLICY`, `STORE_WORKER_POLICY` and `policyHeader()`: the Content-Security-Policy this package is tested under, as data. It imports nothing, so a Vite config or a server can load it in Node.                                                                                                                                                                                                                                                                                                                                                                                       |
| `@statebloom/view/dev`                     | Development tools: the render profiler, the inspection of `defineView` instances and hot reload. `@statebloom/devtools` and `@statebloom/vite-plugin` use it.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `@statebloom/view/pre-upgrade`             | `preUpgradeCss(prefix)`, for a build script; see [Before the elements are defined](#before-the-elements-are-defined).                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

A page without a bundler (an import map, a CDN) fetches the whole module graph of an entry, whichever
names it uses. Only `/anchor`, `/overlays`, `/reorder-list` and `/reorderable-rows` reach `@floating-ui/dom`; `src/subpath-graph.node.test.ts`
checks that for every entry. The `MOTION_*` timing tokens are on `/element`.

The surface classes of `/overlays` are Tailwind utilities inside this package's `dist`, so a Tailwind v4
host needs `@source '../node_modules/@statebloom/view/dist';` in its CSS entry, relative to that file. They
start with `sb:`, which `@statebloom/ui/variants.css` declares; without that package, write
`@custom-variant sb (:where(&));` in the entry.

`PopoverElement` and `ContextMenuElement` have `show()` and `close()`, to open and dismiss them from
code. `ContextMenuElement`'s `show(point)` takes viewport coordinates; without one it opens at its
trigger. Whichever control called, focus returns to
the element's trigger. After Escape in the content of a `PopoverElement`, the trigger says collapsed at once;
the focus returns and the content closes two frames later, so a test waits for that.

This package has no separate API-inventory doc: the files that `exports` in `package.json` points at are
the inventory, `src/index.ts` for the core, and each says in its header what belongs in it.
The other two generic-core packages sit alongside this one:
[`@statebloom/store`](../store) (the data-layer core) and [`@statebloom/boundaries`](../boundaries) (the boundary
contract types both `@statebloom/store` and this package type-check against without depending on each other).

### Importing without a DOM (SSR, Node tests)

Every entry point imports in Node. A component module that calls `defineView({ tag, … })` at module
scope also imports there, during server rendering or from a test in Vitest's default `node`
environment: without a DOM (`HTMLElement` undefined), `defineView` still validates the definition but
registers nothing and returns an inert class, and `defineElement` does nothing. Constructing that
class throws `defineView("<tag>"): no DOM …`, naming the tag. Create the element in the browser, or
run the test in a DOM environment (happy-dom, jsdom).

## The 3-dependency external contract

- **lit-html**: the templating primitive `defineView` and `createVirtualList` render through
  (`define-view.ts`, `virtual-list.ts`). Re-exported (`html`/`svg`/`render`/`nothing`/`ifDefined`/`live`, plus
  the curated directives `keyedRepeat`/`ref`/`createRef`; see "Curated template directives" below) so a
  consumer never takes a direct dependency on lit-html itself, and it stays swappable, in principle,
  behind this package's boundary.
- **@floating-ui/dom**: collision-aware anchored positioning (flip/shift/size/scroll-reposition),
  referenced from exactly one file, `anchor-controller.ts`. Every floating primitive
  (popover/tooltip/menu/combobox) built on `AnchorController` never imports floating-ui directly.

`@statebloom/boundaries`'s boundary types (`ProjectionDelta`, `ProjectionSource`) are consumed as **type-only**
imports, but the published `.d.ts` files import them, so `@statebloom/boundaries` is a regular `dependency` (a
consumer's compiler resolves it from its own `node_modules`; without it `ProjectionSource` silently becomes `any`
under `skipLibCheck`). Nothing from it ships in this package's runtime output. `/virtual-list` re-exports
`ProjectionDelta` as a type, so typing a delta for `VirtualList.apply` or `DeltaSink.apply`
needs no direct dependency on `@statebloom/boundaries`.

`@statebloom/core` is a `dependency` for the same reason and in the same way: `AsyncResource.status` has its
type `AsyncState`, which `/async` re-exports. No entry point loads its code. In development, flush tracing
reaches it through `@statebloom/observe`.

### TypeScript settings

Every entry point type-checks with TypeScript's default `"skipLibCheck": false`.
`src/lib-check.node.test.ts` type-checks a consumer that imports all of them with that setting.

## Supported environments

Every published StateBloom package declares `"engines": { "node": "^22.18 || ^24 || >=26" }`:
the Node.js versions for building, testing and server-side imports (see "Importing without a DOM"
above). The packages use ES2024 built-ins such as `Promise.withResolvers` without a polyfill.

In the browser StateBloom targets **Baseline Widely available**: features that have worked in
current Chrome/Edge, Firefox and Safari for 30 months. A newer, Baseline Newly available feature
ships only behind a capability check, with a dated fallback. The full rule and its ledger are in
ADR-0011 (`adrs/0011-baseline-support-floor.md`).

## Content Security Policy

`@statebloom/view/content-security-policy` exports the policy that every page the browser tests of
`view`, `ui` and `store` serve runs under, in Chromium, Firefox and WebKit:

```ts
import { PAGE_POLICY, policyHeader } from '@statebloom/view/content-security-policy';

// The value of the header, with an API on another origin.
const value = policyHeader({
  ...PAGE_POLICY,
  'connect-src': ["'self'", 'https://api.example.com'],
});
```

This package needs these parts of it:

- `script-src 'self'` for your bundle. No template needs `'unsafe-eval'` or an inline script.
- `trusted-types lit-html`, where the policy has `require-trusted-types-for 'script'`. lit-html creates
  a policy with that name when it loads. If the name is missing, the module that imports it does not
  load. A policy your application creates needs its name in the list too.
- `style-src` for the stylesheets you load, and nothing for this package. No element writes a `style`
  attribute: inline styles (overlay height caps, grid cells, anchored positions) go through the CSSOM
  (`element.style.setProperty`), which `style-src 'self'` allows, and the package injects no `<style>`
  element. Your own templates keep that by using `styleProperties` (see "Curated template directives"
  below) instead of a `style` attribute. The styles of a component with a shadow root are adopted
  stylesheets, which the policy allows too.

The module is in this package because this package decides which Trusted Types policy a page needs, and
an application has it installed already. `STORE_WORKER_POLICY` is for the worker of a
`@statebloom/store` store, whose response needs a policy of its own: see that package's README.
`@statebloom/devtools` injects a `<style>` that needs the page's nonce (see its README). The
[security page](https://docs.statebloom.dev/security/#policy) lists each directive with the package
that needs it.

## Before the elements are defined

`@statebloom/view/pre-upgrade.css` is an optional stylesheet for the time before your module has
registered the elements, and for a page whose scripts fail. It hides the popup content you wrote in
`sb-menu`, `sb-menubar`, `sb-context-menu`, `sb-popover`, `sb-tooltip` and `sb-select`, except in a menu
or popover with a `popover` attribute, which the browser hides and opens itself. It shows the content
again if the element is still not defined after ten seconds, and keeps room for `sb-combobox`. No
rule applies to a defined element or with JavaScript off. With another tag prefix, write your own
file at build time with `preUpgradeCss(prefix)` from `@statebloom/view/pre-upgrade`. The sheet of
`@statebloom/ui` includes these rules; see that package's README.

## Public API surface story

StateBloom's authoring surface is exactly **two idioms**:

1. **`defineView`** (`src/define-view.ts`): the low-ceremony factory for components. One call
   generates the custom-element class, its render effect, and its `props` external-input channel,
   replacing a three-unit split (element class + `mount*` controller + `el.options` setter
   handshake) with one call.
2. **The `ReactiveController` protocol** (ADR-0006): the unit of composable _behavior_. A controller
   implements the `hostConnected`/`hostDisconnected`/`hostUpdate`/`hostUpdated` lifecycle edges against
   a `ReactiveControllerHost` (`MountHost` for a headless, non-element mount), using Lit's exact member
   names for structural interop. The protocol is on `@statebloom/view/controllers`. `RovingTabindexController`
   (same entry) and `AnchorController` (`/anchor`) are the shipped catalog.

**`mount*(container, …) => Dispose` is not part of the public authoring surface.** It is an internal
adapter pattern: a five-line façade that creates a `MountHost`, attaches the relevant controllers, and
returns a teardown. It is documented only in the eject-path/migration material (ADR-0006's "Worked
examples" section) and is not presented to a new adopter as something to reach for. A new consumer
of this package should use `defineView` for components and `ReactiveController` for behavior.

### `defineView`'s arguments

`state` and `template` take their arguments in different orders:

- `state(inputs, host)` runs once per element, on its first connect. `inputs` holds the `props` and
  `properties` accessors; `host` is the element (`DefineViewHost`).
- `template(state, inputs)` runs on every render. `state` is the object `state()` returned; `inputs`
  is the same accessor object `state()` received.

With `formAssociated: formValue({ default: '' })`, where `formValue` comes from
`@statebloom/view/forms`, the element is a form control and `host.field` holds its value:
[A field of your own](https://docs.statebloom.dev/forms/#own-field).

With `shadow: shadowRoot({ styles })`, where `shadowRoot` comes from `@statebloom/view/shadow`, the
element renders into an open shadow root. Its children stay where the page put them, named slots show
them, and a framework can add, move and remove them at any time. Without the option the element renders
into its light DOM and takes the children once; a development build reports a host that changes them
afterwards (SB313). [Shadow root and slots](https://docs.statebloom.dev/shadow-root/) covers styles, form
fields, labels and ARIA references.

With `fallback: (error, inputs) => …`, the element shows that while its `template()` or `state()` throws, and
nothing without it. The error stays in the element either way: the write that caused the render returns, the
error is in the console (SB107), and `onRenderError(handler)` gives it to the application's error reporting
([When a component cannot render](https://docs.statebloom.dev/defining-components/#errors)).

A template that reads only inputs names the first parameter anyway: `template: (_state, { label }) => …`.

`tag` is typed `` `${string}-${string}` ``, as is `defineElement`'s first parameter, because a
custom-element name needs a dash: `defineView({ tag: 'counter', … })` is a type error. A tag held in
a `string` variable is rejected too; give the variable that type, or build the tag with `tag()`,
which returns it.

## Curated template directives

`html`/`svg`/`render`/`nothing`/`ifDefined` cover the templating basics. Four more ordinary-authoring
needs are covered here: identity-keyed lists, stable DOM references, inline styles a strict CSP
allows, and `defineView.template`'s return type. **Do not import `lit-html` or
`lit-html/directives/*` directly**: every curated helper below is exported from this
package's root entry (`@statebloom/view`), as `html`/`ifDefined` are, so lit-html stays an
implementation detail that your code never takes as a dependency.

- **`keyedRepeat(items, keyFn, itemTemplate)`**: identity-keyed list rendering. React-style
  `key="..."` attributes are inert in lit-html; only a real keyed reconciler reorders/reuses DOM by
  identity. This is not a raw re-export of lit-html's own `repeat()`: a raw re-export would silently
  break the auto-batching guarantee for every `@event=` handler inside a repeated item (lit-html's
  `repeat()` invokes its per-item template callback lazily, during its own commit, strictly after this
  package's batching walk has already run over the outer template). `keyedRepeat` wraps each item's
  freshly-built template through the same walk before handing it to lit-html's real `repeat()`, so a
  `@click=` handler on a row runs inside `batch()` like any other handler in this package. Item
  templates are evaluated while `template()` runs, so an item template that throws is an error of
  `template()`, which the element contains:

  ```ts
  import { html, keyedRepeat } from '@statebloom/view';

  template: ({ rows }) => html`
    <ul>
      ${keyedRepeat(
        rows(),
        (row) => row.id,
        (row) => html`<li @click=${() => selectRow(row.id)}>${row.label}</li>`
      )}
    </ul>
  `;
  ```

  `keyedRepeat` has no "keyless" overload (unlike lit-html's `repeat`, which falls back to positional
  diffing when `keyFn` is omitted). An author who wants plain positional list rendering has
  ``items.map(item => html`...`)``, which `render()`'s own top-level batching walk covers with no
  directive needed.

  Beyond `keyedRepeat`, `render()` also walks what a lit directive gets and what it returns
  (``cache(html`...`)``, `guard`, `until`, ...), so a nested template's `@event=` handlers are
  batched too, and so is a handler that a directive returns. `when` and `choose` call their callbacks
  while `template()` runs, so the walk sees their templates. The items of a collection (an array, a
  `Set`, the generators of lit-html's `map` and `join`) are walked as well. A directive that commits
  templates itself is out of reach: lit-html's `repeat` and `asyncAppend`. Use `keyedRepeat` for
  repeats.

  A signal read inside any directive callback, eager or lazy, is a dependency of the view, with or
  without a `schedule` that defers the commit. `guard` runs its callback only when its dependency
  values change, so a signal read only inside it re-renders the view once, keeps the guarded
  output and stops being a dependency: list such a signal's value in the dependency array instead.

- **`ref(refOrCallback)` / `createRef<T>()`**: a stable DOM reference for routine cases (an
  autofocus-on-mount input, an anchor element handed to a controller) without re-running a selector
  query on every read:

  ```ts
  import { createRef, html, ref } from '@statebloom/view';

  const inputRef = createRef<HTMLInputElement>();
  template: () => html`<input ${ref(inputRef)} />`;
  // e.g. in a ReactiveController's hostUpdated: inputRef.value?.focus();
  ```

  Straight re-export of lit-html's own `ref`/`createRef`: an `ElementPart` directive that only calls a
  callback / sets `.value` on commit/disconnect, with no nested template construction to wrap, so it
  carries none of `repeat()`'s batching hazard.

- **`live(value)`**: bind a property/attribute by comparing against the _live_ DOM value rather than
  lit-html's last-committed one (`<input type="checkbox" .checked=${live(isOn())}>`,
  `<select .value=${live(choice())}>`). Required for browser-mutable controls: the user's edit moves
  the DOM away from the committed value, so a plain binding whose value did not change writes nothing
  and a refused write never snaps the control back. Straight re-export of lit-html's own
  `live`: a property/attribute-position directive with no nested template to wrap.

- **`styleProperties(properties)`**: inline styles that work under a strict Content Security
  Policy. Bind it in element position with CSS property names as `setProperty` takes them
  (kebab-case or `--custom-property`):

  ```ts
  import { html, styleProperties } from '@statebloom/view';

  template: () =>
    html`<div
      class="absolute"
      ${styleProperties({ 'inset-inline-start': `${percent()}%` })}
    ></div>`;
  ```

  It writes each property with `element.style.setProperty` while lit-html commits the template, so
  a new element is never painted without its styles. A property whose value becomes `undefined`, or
  that a later map leaves out, is removed; properties it never set are left alone. Do not bind a
  `style` attribute instead (``style=${`left: ${percent}%`}`` or a static `style="…"`): a page served
  with `style-src 'self'` blocks it and the element renders unstyled. lit-html's `styleMap` is not
  curated for the same reason: its first render writes a `style` attribute.

- **`safeUrl(url)`**: a check for a link whose URL comes from data. It returns the URL unchanged, or
  `undefined` when following it could run script (`javascript:`, `vbscript:` or `data:`):

  ```ts
  import { html, ifDefined, safeUrl } from '@statebloom/view';

  template: () => html`<a href=${ifDefined(safeUrl(website()))}>Website</a>`;
  ```

  `render()` refuses a `javascript:` or `vbscript:` URL on its own (next entry). `safeUrl` leaves the
  link out without an error, and refuses `data:` too.

- **`trustedHtml(value)` / `trustedUrl(value)`**: allow a value that `render()` refuses because it
  would run as script. `render()` refuses a `javascript:` or `vbscript:` URL in a link, form target or
  frame, every value of an `on*` attribute, every value of `srcdoc`, `.innerHTML` and `.outerHTML`, and
  every value in the address of a `<script>`.
  Development builds throw SB209. Production builds write nothing that runs:

  ```ts
  import { html, trustedHtml } from '@statebloom/view';

  template: () => html`<div .innerHTML=${trustedHtml(sanitize(article().body))}></div>`;
  ```

  Neither function checks the value, so pass only what your application wrote or sanitized. There is
  none for an `on*` attribute: bind the function with `@click=${handler}`. See the
  [security model](https://docs.statebloom.dev/security/#refused) for the full list and for what
  `render()` does not see.

- **`classMap` is not curated.** Dynamic classes compose a plain string with the `cx` helper
  (`forms/field.ts`, `forms/field-array.ts`, `forms/form-error-summary.ts`, `overlays/combobox.ts`,
  `icon.ts`; an app can use its own `cn` (`clsx` + `twMerge`)), bound with an ordinary
  `class=${cx(...)}` attribute interpolation. A second way to do the same thing does not belong in a
  minimal helper set. See `template-directives.ts`'s header for the inventory and
  [DESIGN.md](./DESIGN.md) for the reasoning.

**`defineView.template` returns `Renderable`, not only `TemplateResult`.** A component's template may
return `nothing`, `undefined` (render an empty root, e.g. a conditionally-hidden component), a bare
`Node`, a primitive, or an array/fragment of templates, in addition to an ordinary `` html`...` `` result:
the same set `inputs.content` and rich `properties` accept in a child binding. A template returning `undefined` clears whatever was previously rendered; it is not mistaken for "no template computed
yet", so no stale DOM stays on screen (see `define-view.ts`'s `hasLatestTemplate` field).

## Validated, configurable attribute-backed inputs

A `props` entry is a per-key union: a bare default (`{ count: 0 }`, shorthand for
`{ count: { default: 0 } }`) or a richer `ViewPropDeclaration` for an input that needs custom
conversion, validation, a non-default attribute name, or opt-in property→attribute reflection. Mix
both freely in one `props` object:

```ts
import { defineView, enumProp, html, type ViewPropDeclaration } from '@statebloom/view';

defineView({
  tag: 'volume-control',
  props: {
    label: 'Volume', // bare default — shorthand for `{ default: 'Volume' }`
    // A validated number: the built-in numeric parse rejects a non-finite result (instead of
    // producing NaN) and reads `volume=""` as absent, and `validate` adds a range check on top.
    volume: {
      default: 50,
      validate: (v) => v >= 0 && v <= 100,
    } satisfies ViewPropDeclaration<number>,
    // A strictly-typed enum, inferred as a literal union (not `string`) — no `any`/`as` needed.
    status: enumProp(['active', 'inactive'] as const, 'active'),
    // A custom attribute name + opt-in reflection (a property write also updates the DOM attribute).
    limit: {
      default: 10,
      attribute: 'max-limit',
      reflect: true,
    } satisfies ViewPropDeclaration<number>,
  },
  state: () => ({}),
  template: (_state, { label, volume, status, limit }) =>
    html`<span>${label()}: ${volume()} (${status()}, limit ${limit()})</span>`,
});
```

**Malformed-attribute policy:** A `parse` throw or a `validate` rejection throws
`InvalidAttributeValueError` (naming the tag, attribute, prop key, and raw value) in dev/test
(fail-loud), and falls back to the declared `default` with a `console.warn` in production (fail-soft),
never `NaN` and never a crashed production render. Attribute removal always restores `default`
directly, unvalidated. (A reflected boolean's own `false` property write is the one exception: the attribute
removal it performs does not reset the prop, so `{ default: true, reflect: true }` can be set to `false`.) Every field beyond `default` (`attribute`, `parse`, `validate`, `reflect`,
`stringify`) is optional: a declaration with none of them set behaves identically to the bare default
it wraps.

The `attribute` field a declared input surfaces (its resolved attribute name, whether it reflects, and
whether it is governed by `parse`/`validate`/both) is described by the dev-only `InputDescriptor`
metadata the instrumentation seam exposes via `describeInputs()` on the exported
`DefineViewInstrumentationTarget`; its entries are the exported `InputDescriptor` type.

## Declared events and CSS state hooks

`props`/`properties` declare what goes into a component. Two further optional channels declare what
comes out of it: the custom events it dispatches, and the `:state()` names a consumer may style it
by. Both are opt-in: a definition declaring neither allocates nothing extra and never attaches an
`ElementInternals` handle.

```ts
import { defineView, eventType, html } from '@statebloom/view';

defineView({
  tag: 'volume-control',
  // Each name becomes emittable as `host.emit(name, detail)`, with the detail checked against the
  // declaration. `eventType()` declares a detail-less event; `eventType<T>()` one that carries `T`.
  events: {
    'volume-change': eventType<{ volume: number }>(),
    'volume-reset': eventType({ cancelable: true }),
  },
  // Each name becomes writable as `host.cssStates.set(name, present)` and stylable by a consumer as
  // `volume-control:state(muted)`. The value is the state's INITIAL presence.
  cssStates: { muted: false },
  state: (_inputs, host) => {
    // `host.ariaDefaults` owns the element's single ElementInternals handle and `host.cssStates`
    // shares it. Never `new AriaDefaults(host)` — see the one-handle note below.
    host.ariaDefaults.set('role', 'group');
    return {
      change: (volume: number): void => {
        host.cssStates.set('muted', volume === 0);
        host.emit('volume-change', { volume });
      },
      // `emit` returns dispatchEvent's verdict — `false` when a listener cancelled the event.
      reset: (): void => {
        if (host.emit('volume-reset')) host.cssStates.set('muted', false);
      },
    };
  },
  template: (state) => html`<button @click=${() => state.change(0)}>mute</button>`,
});
```

**The declarations are load-bearing.** `host.emit` is the only way to dispatch a
declared event and `host.cssStates` the only writer of a declared state, so the declared list cannot
drift from what the component actually does. Emitting an undeclared name is a type error; a JS caller
reaching the same path gets a throw in dev/test and a `console.warn` without a dispatch in production,
the same fail-loud-dev/fail-soft-prod split `InvalidAttributeValueError` applies to a
malformed attribute.

**The returned class is typed from the declarations.** `defineView` returns a
`DefinedViewClass`: an instance carries each `props`/`properties` entry as a typed property, and
`addEventListener` types a declared event's `detail`. Name the instance type with
`ElementOf<typeof VolumeControl>` instead of hand-writing an interface that mirrors the definition.
`statebloom-template-check` finds the call by itself. For `createElement('volume-control')` and
`querySelector('volume-control')` to return the element's type, map the tag to it on `HTMLElementTagNameMap`.

**Event defaults are `bubbles: true, composed: true, cancelable: false`**, overridable per
declaration. The first two deliberately differ from the DOM's own `false`: a declared event exists to be
heard by an ancestor (and, when the consumer places the element inside their own shadow root, from
outside it), which is what makes it the component's outward contract rather than an internal
notification; `dialog.ts`'s `dialog-close` dispatches the same way. Select, radio group,
toggle group, toggle and combobox fire the browser's `input` and `change` instead:
read `value`, `values` or `pressed` from `event.target`. As on a native control, their `change` is not
`composed`.
`cancelable` stays `false` because a cancelable event is
a promise that the component will actually check `emit`'s return value. Event names are whatever the
component chooses: no prefix is enforced, and a declared name may deliberately match a native DOM
event (a component re-dispatching `change` on commit is a legitimate shape).

**CSS states ride `ElementInternals.states`, never a `data-*` attribute**: the channel page script
cannot forge, which `custom-states.ts` also gives the hand-written owned elements, reached here through
that same class rather than a second implementation. They are presence-only, because a `CSSStateSet` is a
`Set<string>`: declare the "true" side of a pair (`open`, never `closed`) and let the base rule style
the absent case. A name that is not a CSS `<custom-ident>` throws at definition time, since no
`:state()` selector could ever match it.

**One `ElementInternals` handle per element, owned by `host.ariaDefaults`.** `attachInternals()` may
be called at most once per element and throws on the second call, so `defineView`'s element follows
`CompoundHostElement`'s ownership split: `host.ariaDefaults` (an `AriaDefaults`) owns the
handle and `host.cssStates` borrows it. A `state()` factory that needs default role/ARIA semantics
must therefore use `host.ariaDefaults.set('role', 'listbox')`, **never `new AriaDefaults(host)`**,
which would attach a second handle and throw in every environment that implements the method (every
real browser, and jsdom; happy-dom implements none, which is why
`define-view-internals.test.ts` runs under jsdom). Both writers are lazy: an element that touches
neither attaches nothing, and a `cssStates` declaration whose states all start absent costs nothing
until one is set.

`host.ariaDefaults` lists what it wrote in a `data-aria-defaults` attribute on the element. A copy made
with `cloneNode(true)` or from `innerHTML` reads there which values are the element's own, updates those
and leaves yours alone. Do not write the attribute yourself.

**Not covered: component-level CSS custom properties.** There is no `cssProperties` channel. No such
surface exists in this package or `@statebloom/ui`, and a declaration channel for a surface that does
not exist would freeze dead public API. These declarations are not emitted into
`custom-elements.json` or the generated `.d.ts`.

### Built-in elements: events, states and hooks

The elements this package registers (`defineSelect()`, `defineAccordion()` and the rest) are
described the same way. The table is generated from their sources
(`node scripts/check-generated.mjs --write`), and `custom-elements.json` carries the same
`:state()` names (`cssStates`) and events. `cssProperties` there lists the theme tokens
(`var(--sb-surface)`) an element's module reads: inputs from your theme, which the element does not
declare. `data-*` lists every `data-` attribute the element's module writes or selects on. The
tags, `:state()` names, events and `data-*` names in the table follow the stability rule in
`@statebloom/ui`'s "Styling hooks" section.

<!-- generated:view-element-hooks -->

| Tag                    | `:state()`                                              | Events                                                                                                                  | `data-*`                                                                                                                                                                                      | Custom properties read                                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sb-accordion`         | none                                                    | `open-change`                                                                                                           | `data-accordion` `data-accordion-item` `data-accordion-trigger` `data-accordion-panel`                                                                                                        | none                                                                                                                                                                                                                                       |
| `sb-accordion-item`    | `:state(open)`                                          | none                                                                                                                    | `data-accordion` `data-accordion-item` `data-accordion-trigger` `data-accordion-panel`                                                                                                        | none                                                                                                                                                                                                                                       |
| `sb-accordion-panel`   | `:state(open)`                                          | none                                                                                                                    | `data-accordion` `data-accordion-item` `data-accordion-trigger` `data-accordion-panel`                                                                                                        | none                                                                                                                                                                                                                                       |
| `sb-accordion-trigger` | `:state(open)` `:state(disabled)`                       | none                                                                                                                    | `data-accordion` `data-accordion-item` `data-accordion-trigger` `data-accordion-panel`                                                                                                        | none                                                                                                                                                                                                                                       |
| `sb-combobox`          | none                                                    | `input` `change`                                                                                                        | `data-combobox-input` `data-combobox-listbox` `data-highlighted` `data-index` `data-combobox-toggle` `data-combobox-status` `data-state` `data-disabled` `data-selected` `data-combobox-more` | `--sb-control-md` `--sb-target-min`                                                                                                                                                                                                        |
| `sb-command`           | none                                                    | `query-change` `item-activate`                                                                                          | `data-index` `data-command-more` `data-disabled` `data-highlighted`                                                                                                                           | `--sb-border` `--sb-surface-muted` `--sb-control-md` `--sb-target-min` `--sb-border-control` `--sb-surface` `--sb-app-fg` `--sb-focus-ring` `--sb-text-soft` `--sb-text-muted` `--sb-accent-soft` `--sb-accent-soft-text` `--sb-radius-sm` |
| `sb-context-menu`      | none                                                    | none                                                                                                                    | `data-context-menu-trigger` `data-context-menu-content` `data-context-menu-item` `data-context-menu-state`                                                                                    | none                                                                                                                                                                                                                                       |
| `sb-dialog`            | none                                                    | `dialog-close`                                                                                                          | `data-dialog-surface` `data-overlay-footer` `data-dialog-stacked` `data-dialog-content` `data-dialog-close` `data-overlay-description`                                                        | `--sb-focus-ring-width` `--sb-border` `--sb-surface` `--sb-dialog-padding` `--spacing` `--sb-app-fg` `--sb-text-muted` `--sb-target-min` `--sb-surface-muted`                                                                              |
| `sb-menu`              | none                                                    | none                                                                                                                    | `data-menu-trigger` `data-menu-content` `data-menu-item`                                                                                                                                      | none                                                                                                                                                                                                                                       |
| `sb-menubar`           | none                                                    | none                                                                                                                    | `data-menubar-item` `data-menu-content` `data-menu-item` `data-highlighted`                                                                                                                   | none                                                                                                                                                                                                                                       |
| `sb-popover`           | none                                                    | none                                                                                                                    | `data-popover-trigger` `data-popover-content` `data-state`                                                                                                                                    | none                                                                                                                                                                                                                                       |
| `sb-radio`             | `:state(checked)` `:state(disabled)`                    | none                                                                                                                    | `data-radio`                                                                                                                                                                                  | none                                                                                                                                                                                                                                       |
| `sb-radio-group`       | none                                                    | `input` `change`                                                                                                        | `data-radio`                                                                                                                                                                                  | none                                                                                                                                                                                                                                       |
| `sb-reorder-list`      | none                                                    | `item-move`                                                                                                             | `data-reorder-list-handle` `data-reorder-list-item`                                                                                                                                           | `--sb-control-sm` `--sb-target-min` `--spacing`                                                                                                                                                                                            |
| `sb-resizable`         | `:state(collapsed)` `:state(horizontal)`                | `size-change`                                                                                                           | `data-resizable-pane` `data-resizable-handle` `data-resizable-step` `data-orientation` `data-disabled` `data-dragging`                                                                        | `--sb-target-min`                                                                                                                                                                                                                          |
| `sb-select`            | none                                                    | `input` `change`                                                                                                        | `data-select-trigger` `data-select-content` `data-select-item` `data-highlighted`                                                                                                             | none                                                                                                                                                                                                                                       |
| `sb-select-content`    | `:state(open)`                                          | none                                                                                                                    | `data-select-trigger` `data-select-content` `data-select-item` `data-highlighted`                                                                                                             | none                                                                                                                                                                                                                                       |
| `sb-select-item`       | `:state(selected)` `:state(disabled)`                   | none                                                                                                                    | `data-select-trigger` `data-select-content` `data-select-item` `data-highlighted`                                                                                                             | none                                                                                                                                                                                                                                       |
| `sb-select-trigger`    | `:state(open)` `:state(disabled)` `:state(placeholder)` | none                                                                                                                    | `data-select-trigger` `data-select-content` `data-select-item` `data-highlighted`                                                                                                             | none                                                                                                                                                                                                                                       |
| `sb-table`             | none                                                    | `row-activate` `cursor-change` `selection-change` `edit-commit` `item-move` `window-change` `row-preview` `sort-change` | none                                                                                                                                                                                          | none                                                                                                                                                                                                                                       |
| `sb-toaster`           | none                                                    | none                                                                                                                    | `data-toast-id` `data-toast-persistent` `data-toast-type`                                                                                                                                     | `--sb-target-min`                                                                                                                                                                                                                          |
| `sb-toggle`            | `:state(on)` `:state(disabled)`                         | `input` `change`                                                                                                        | `data-toggle-item`                                                                                                                                                                            | none                                                                                                                                                                                                                                       |
| `sb-toggle-group`      | none                                                    | `input` `change`                                                                                                        | `data-toggle-item`                                                                                                                                                                            | none                                                                                                                                                                                                                                       |
| `sb-tooltip`           | none                                                    | none                                                                                                                    | `data-tooltip-trigger` `data-tooltip-content`                                                                                                                                                 | none                                                                                                                                                                                                                                       |
| `sb-virtual-list`      | none                                                    | `row-activate` `cursor-change` `selection-change` `edit-commit` `item-move` `window-change` `row-preview`               | none                                                                                                                                                                                          | none                                                                                                                                                                                                                                       |

<!-- /generated:view-element-hooks -->

`sb-menu`, `sb-menubar` and `sb-context-menu` share the code that opens their popups, so the table
leaves out what it writes: `data-state="open"` or `"closed"` on every popup, on the
`[data-menu-trigger]`, on a `[data-context-menu-trigger]`, on a menubar item that owns a menu and on an item that owns a submenu, which
also has `data-submenu`. Style these and not the `aria-expanded` and `aria-haspopup` beside them.

`sb-resizable` also marks the step buttons it generates with `data-resizable-generated`, so it labels
those and leaves an authored button's own label alone. It is the element's to write: do not set it on
your buttons.

### Popovers and menus without scripts

Give the popup the browser's own `popover` attribute and its button `popovertarget`, and it opens and closes
before your module has loaded and when it never does:

```html
<sb-menu>
  <button type="button" data-menu-trigger popovertarget="plan-menu">Plan</button>
  <div id="plan-menu" data-menu-content popover>
    <a href="/plans/42/settings" data-menu-item>Settings</a>
    <button type="button" data-menu-item>Duplicate</button>
  </div>
</sb-menu>
```

`sb-popover`, each item of the row of an `sb-menubar`, and an `sb-context-menu` whose trigger is a button take
the same two attributes. Write an item that goes to a page as a link, which works without scripts too. The
browser puts such a popup in the middle of the window; a `margin` you set moves it. Once the element is defined it takes over: it sets `popover="manual"`,
places the popup, and keeps one open that the user had opened. The menus take `popovertarget` off the button,
so that one press acts once. Give every trigger that is a `<button>` a `type="button"`, or it submits the form around it.

Without `popover` the content shows on the page until the element is defined.

### Context menu triggers

`sb-context-menu` makes its `[data-context-menu-trigger]` focusable. A plain trigger (a `<div>` or
`<span>` with no `role` and no control inside) also becomes a `role="button"` that announces its menu.
Any other trigger, such as a `<tr>`, an `<li>` or a card with links or buttons in it, keeps its role,
so its contents stay available to assistive technology. A right-click, a long press, a click, Enter,
Space, Shift+F10 and the ContextMenu key open the menu on both kinds.

A trigger that is itself a link (`<a href>`, or `role="link"`) stays a link: a click and Enter follow
it, and Space keeps its native behavior. A right-click, a long press, Shift+F10, the ContextMenu key
and `show()` open its menu. A click on a control or a `<label>` inside any trigger acts on that control
only.

Nothing announces the menu of a trigger that keeps its role, and nothing on screen shows it. Give such
a trigger a visible menu button that calls `show()`:

```html
<sb-context-menu id="report-menu">
  <div data-context-menu-trigger role="group" aria-label="Quarterly report">
    <a href="/reports/q3">Quarterly report</a>
    <button type="button" id="report-actions" aria-haspopup="menu">Actions</button>
  </div>
  <div data-context-menu-content>
    <a href="/reports/q3/history" data-context-menu-item>History</a>
    <button type="button" data-context-menu-item>Rename</button>
  </div>
</sb-context-menu>
<script type="module">
  const menu = document.getElementById('report-menu');
  document.getElementById('report-actions').addEventListener('click', () => menu.show());
</script>
```

A `<div>` that keeps its lack of a role is an unnamed Tab stop, so give it a role and a name, as
`role="group"` and `aria-label` do here. A role you set always wins. Set one also when the trigger holds
a control the element cannot see, inside a shadow root. To style an open trigger, select
`data-context-menu-state="open"`: `aria-expanded` is present only when the role allows it. The element
leaves `data-state` to you.

### Toggle groups

`sb-toggle-group` is a toolbar: it takes `role="toolbar"` and `aria-orientation` from its
`orientation` attribute (`horizontal` by default), has one Tab stop, and its arrow keys move focus
between the toggles. Give it a name with `aria-label` or `aria-labelledby`. A `role` you set wins.
Set `role="group"` on a toggle group inside another toolbar; it then gets no `aria-orientation`.

```html
<sb-toggle-group aria-label="Text style" multiple>
  <sb-toggle value="bold">Bold</sb-toggle>
  <sb-toggle value="italic">Italic</sb-toggle>
</sb-toggle-group>
```

A toggle, alone or in a group, also takes a checkbox or radio of your own, which works and is submitted without
scripts:

```html
<sb-toggle-group aria-label="Text style">
  <sb-toggle>
    <label><input type="checkbox" name="style" value="bold" checked /> Bold</label>
  </sb-toggle>
  <sb-toggle>
    <label><input type="checkbox" name="style" value="italic" /> Italic</label>
  </sb-toggle>
</sb-toggle-group>
```

The control then owns its value, keys and submission. `<sb-toggle>` has no role or Tab stop and shows
`:state(on)` and `:state(disabled)`. `value`, `values`, `pressed` and `disabled` read and write the controls, and
checkboxes make the group `multiple`. Write `value`, `checked` and `disabled` on the control: on the tag they have no
effect, and development builds say so. The group's default role is `group` around checkboxes and `radiogroup` around
radios. `input` and `change` come from the control, so read `event.currentTarget.values` in a listener on the
group. After a script sets `checked` on a control itself, the state follows at the next `change`.

Name the separator with `aria-label` or `aria-labelledby` on `<sb-resizable>`. A handle with no name
of its own takes the element's and follows later changes, such as a locale switch. Development builds
warn about an unnamed separator, as about every control without a name (SB405).

A pane that scrolls (`overflow: auto` or `scroll`) is a Tab stop while its content does not fit, so the
arrow keys can scroll it, and takes `role="group"` when it has no role. Set `role="group"` and an
`aria-label` on such a pane yourself to name the stop. A `tabindex` you set is left alone.

### Submenus

`sb-menu`, `sb-context-menu` and `sb-menubar` share one submenu contract, to any depth: an item owns
the popup that is its next element sibling. Use `data-context-menu-item` and
`data-context-menu-content` in a context menu, and `data-menu-item` and `data-menu-content` in the
other two. A `data-menubar-item` owns its dropdown the same way.

```html
<button type="button" data-menu-item>Share</button>
<div data-menu-content><button type="button" data-menu-item>Email</button></div>
```

You can wrap an item and its popup in one element for layout, such as a `<div>`, or an `<li>` when the
popup around it is a `<ul>`. The wrapper gets `role="none"` unless it has a role.

ArrowRight, Enter, Space or a click open a submenu; ArrowLeft and Escape step out one level, Escape at
the top closes and returns focus, and Tab closes every level. Focus that moves to something outside the
element closes every level too, and stays where it went. Under right-to-left the two arrows and
the side the submenu opens on swap. Moving the pointer moves the highlight and never opens a submenu; a
pointer that rests while the menu opens or scrolls under it leaves the highlight alone. A
disabled owner can be highlighted and never opens.

In `sb-menubar`, a click on an item of the row opens its menu, and a second click closes it and leaves the
focus on the item. While a menu is open, moving the pointer to another item of the row opens that one's
menu; the click that follows leaves it open.

An item of a submenu, or of a menu in the menubar, is highlighted as soon as it opens and gets the focus
200 ms later (400 ms when another menu of the menubar was open), so that VoiceOver reads it in full. A key pressed before that acts on the highlighted item.
A test that reads `document.activeElement` has to wait for it.

Do not put an `<sb-menu>` inside a popup of another menu, including a submenu popup: that is not
supported. Use a submenu. Development builds warn about it (SB404).

## Icons: directional entries under right-to-left

`icon(name)` throws in development for a name that is not registered. An element with a glyph of its
own for that case draws `iconWithFallback(name, fallback, options)`, from `@statebloom/view/element`.
`fallback` is a catalog value like the ones below.

`registerIcons` takes a host's catalog once at boot. Each value is a bare `svg` fragment or
`{ fragment, directional: true }`. Mark an entry directional when the glyph points along the inline
axis _and_ its horizontal mirror is exactly the glyph a right-to-left reader expects, such as a
symmetric back/forward arrow or a drill-in chevron:

```ts
registerIcons({
  Download: svg`<path d="…" />`,
  ArrowLeft: { fragment: svg`<path d="m12 19-7-7 7-7" /><path d="M19 12H5" />`, directional: true },
});
```

`icon('ArrowLeft')` then carries `data-icon-directional` on its `<svg>` and mirrors with CSS under
`dir="rtl"`, so it follows `<html dir>`, any RTL ancestor, a nested `dir="ltr"` island and a live `dir`
change with no call-site code and no re-render. A bare-fragment entry renders unmirrored. The
mirror is the Tailwind utility `[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:-scale-x-100`, marked `sb:`: a Tailwind host `@source`s this package as
for every other runtime utility (`@source '../node_modules/@statebloom/view/dist';`, relative to your CSS
entry; Tailwind v4 does not scan `node_modules`), and `@statebloom/ui/styles.css` already carries it. `@statebloom/ui`'s
date-picker relies on `ArrowLeft`/`ArrowRight` being registered directional. Why CSS rather than paired
glyphs, which glyphs qualify, and the limits (`dir="auto"` and the CSS `direction` property are not
seen) are in `guides/design-system-authoring.md` §5j, "Directional icons".

## Lazy loading and code-splitting

`createLazyComponent` (`src/lazy-component.ts`) is a tested runtime helper rather than a scaffold
utility or a docs recipe. Deduplication under concurrency, retry after failure, and abort on teardown
are testable behavior, the same category as `createAsyncResource`/`createDebouncedCallback`, so it
lives and is tested here. See [DESIGN.md](./DESIGN.md), `lazy-component.ts`, for the full reasoning, including
why this is a _deduplicated_ `load()` rather than `createAsyncResource`'s cancel-and-restart `run()`:
two overlapping callers must share one result (and one underlying registration), and the second
never silently aborts the first.

`loader` is author-supplied and does both the dynamic import and the explicit registration, following
the "explicit register over module side effect" convention of the devtools demo's `hello-counter.ts`
component:

```ts
import { createRef, defineView, html, nothing, ref } from '@statebloom/view';
import { createLazyComponent } from '@statebloom/view/async';

// A module-scope singleton: every consumer that might trigger this load (multiple mounted host
// elements, a hover-prefetch AND a click) shares ONE `LazyComponent`, so the underlying chunk is
// imported and registered exactly once no matter how many callers race it.
const lazyWidget = createLazyComponent(async () => {
  const { defineBigWidget } = await import('./big-widget.js');
  return defineBigWidget(); // registers via defineElement/defineView, returns the class
});

defineView({
  tag: 'widget-host',
  state: () => {
    const region = createRef<HTMLDivElement>();
    const load = () => {
      // A click during a load, such as the prefetch below, joins it.
      lazyWidget.load().then(
        () => region.value?.focus(),
        () => {} // the template shows the error
      );
    };
    return { load, region };
  },
  template: ({ load, region }) => {
    if (lazyWidget.data() !== undefined)
      return html`<div tabindex="-1" ${ref(region)}><big-widget-tag></big-widget-tag></div>`;
    const loading = lazyWidget.loading();
    const failed = !loading && lazyWidget.error() !== undefined;
    // One button in every state before the widget: replacing or disabling it would drop focus.
    return html`
      ${loading ? html`<p role="status" aria-live="polite">Loading…</p>` : nothing}
      ${failed ? html`<p role="alert">Couldn't load the widget.</p>` : nothing}
      <button type="button" aria-disabled=${loading ? 'true' : 'false'} @click=${load}>Load</button>
    `;
  },
});

// Safe, fire-and-forget prefetch: a hover/route-transition trigger that never produces an
// unhandled rejection even if the import fails; `error`/a later `load()` still observe the failure.
element.addEventListener('pointerenter', () => lazyWidget.preload(), { once: true });
```

- **Exactly once under concurrency; pending/success/failure/collision all observable.** `load()`
  returns the same promise to every caller while an attempt is in flight, and the cached value
  once it succeeds; `loading`/`data`/`error` are ordinary read-only signals a `defineView` template
  reads reactively. A real `defineElement`/`defineView` registration collision reaches `error`
  through the same path as an ordinary import failure: `loader` is awaited inside one try/catch,
  so a synchronous collision throw becomes a rejected promise with no special-case code in this
  primitive.
- **Safe prefetch.** `preload()` triggers the same deduplicated attempt but swallows its own
  rejection; the shared `error` signal and any later `load()` caller still see the failure.
- **Composes with `createAsyncResource`, explicit registration, and HMR.** It is built on the same
  `createAbortHandle` primitive `createAsyncResource` uses, alongside it rather than through it (see
  [DESIGN.md](./DESIGN.md)); it composes with the devtools demo's `hello-counter.ts` explicit-registration convention by
  construction (that is what `loader` calls); and it composes with `defineView`'s state-preserving HMR:
  a hot-swapped implementation stays behind the same stable class `createLazyComponent` already
  cached, so the cache never needs to know a hot swap happened. See `lazy-component.test.ts`'s
  "composition with defineView + state-preserving HMR" suite.
- **Accessible pending/error states**, demonstrated in `examples/lazy-loading-demo`: a `role=
  "status"`/`aria-live="polite"` pending announcement, a `role="alert"` error announcement with a retry
  action, and focus moved to the newly-loaded region once it is available.
- **Tests** for concurrent loads, retry after failure, duplicate registration, aborted consumers and
  HMR dev mode are all in `lazy-component.test.ts`. Real Vite HMR (module re-execution driven by
  `import.meta.hot`) cannot run inside Vitest (`packages/vite-plugin`'s own suite documents the
  same constraint), so the HMR case drives `define-view-hmr.ts`'s own dev seam
  (`applyDefineViewHmrUpdate`) directly, the same call the Vite plugin's injected accept-handler makes
  in a real dev session.
- **Interaction-triggered demo**: `examples/lazy-loading-demo` has multiple mounted host elements,
  each with a "Load" button, sharing one module-scope `LazyComponent`, which shows the
  interaction-triggered load is deduplicated across independently-mounted consumers, not just
  concurrent calls on one.

## Context: "Where's context?"

The first question a React developer asks. Passing dependencies in from the composition root reaches app
authors but not a mid-tree component, so without a context primitive, deep-tree concerns (theme,
density, i18n namespace, form scope) have to be prop-threaded. The answer is an implementation of the
[Web Components CG Context Protocol](https://github.com/webcomponents-cg/community-protocols/blob/main/proposals/context.md)
(the `context-request` event, as implemented by `@lit/context`), **not** a `@lit/context`
dependency. Because the wire protocol (event name + own-property `context`/`callback`/`subscribe`
shape) matches exactly, a StateBloom provider can serve a Lit consumer and vice versa, with no shared
dependency (the same structural-interop approach ADR-0006 takes for reactive controllers).

| React                      | StateBloom                                                 | Notes                                                                               |
| -------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `createContext<T>()`       | `createContext<T>(Symbol('theme'))`                        | Brands a unique key with the value type; the key is any value with stable identity. |
| `<Ctx.Provider value={v}>` | `new ContextProvider(host, getEl, ctx, v)`                 | A reactive controller. `v` may be a plain value **or** a `Signal<T>` (reactive).    |
| `useContext(Ctx)`          | `consume(host, getEl, ctx)`                                | Returns `ReadonlySignal<T \| undefined>`; read it in a template for reactive reads. |
| (imperative read)          | `new ContextConsumer(host, getEl, ctx, cb, { subscribe })` | The lower-level controller `consume()` is sugar over — callback instead of signal.  |

Key points:

- **The `getElement` accessor** (the second argument) is injected rather than assumed: a headless
  `MountHost` is not itself a DOM node, whereas a `defineView` element _is_ its own host. From a
  `defineView` component, `state(props, host)` receives the element, so `getElement` is `() => host`;
  from a `mount*` controller, pass the container already in scope. (Same idiom as
  `RovingTabindexController`.)
- **Nearest-provider-wins**: the request bubbles until a matching provider answers and calls
  `stopPropagation()`.
- **Late providers**: a consumer whose request no provider answered (its provider's element was not
  defined yet, or the provider was attached later) is answered once a matching provider around it
  connects. A provider announces itself with the protocol's `context-provider` event, which
  `@lit/context`'s `ContextRoot` also listens for. A consumer that disconnects first stops waiting.
  The waiting consumers of one document share a single `context-provider` listener, added with the
  first and removed with the last, so a part that never gets a provider (a standalone `sb-toggle`)
  costs a set entry and no listener.
- **No state shared between trees**: the provider lives on the DOM tree, so two application roots on one
  page resolve their own providers independently even when they share a context key.
- **Signals compose**: provide a `Signal<T>` and every subscribed consumer is re-notified on change,
  with no subscription protocol of its own; `consume()` surfaces that as a signal a template reads
  directly, `undefined` while no provider answers, also after a move away from one. Exports: `createContext`, `ContextProvider`, `ContextConsumer`, `consume`,
  `ContextRequestEvent` (see `src/context.ts`). The public docs site's "Where's context?" page has the
  worked React→StateBloom walkthrough.

## Authoring contract: scheduling and events

Two pieces of authoring know-how live in their own doc, because both the two-clock model and the
events recipe are dense enough to need a page of their own:
[`guides/runtime-authoring-contract.md`](../../guides/runtime-authoring-contract.md)
is the canonical, single source of truth for exact scheduling behavior; this README does not restate the specifics so
the two cannot drift apart. It covers:

- **The two-clock model**: signals flush synchronously (`signals.ts`); the render frame itself
  (`hostUpdate` → render → `hostUpdated`) is driven by an `UpdateScheduler`, synchronous by default
  and pluggable via an options field on **both** `MountHost` and `defineView` (`defineView`'s
  `schedule` option; see the authoring-contract doc for exactly what is and is not interposed on each
  host), plus a worked write→effect→requestUpdate→frame→`hostUpdated` example covering when a read
  immediately after a write does (and does not) see the new frame, and what `updateComplete` is for.
- **Events**: elements report with events, factories take callbacks. Value controls fire the
  browser's `input` and `change`; other events are `CustomEvent`s, typed with the
  `HTMLElementEventMap`/`GlobalEventHandlersEventMap` augmentation recipe.

## Latency budgets

`latency-budget.ts` is a timing gate that your application calls: `measureBudget`,
`measureBudgetAsync` or `assertWithinBudget`, with a name and a limit in milliseconds that you
choose. Development defaults to `strict` mode (an overrun throws `LatencyBudgetError`); production
defaults to `lenient` (an overrun is reported and the result is still returned). CI tests the gate
with a fake clock, in `packages/view/src/latency-budget.test.ts`. No check measures a real
interaction yet.

The mode applies to the gates your application calls. The library has one gate of its own,
`grid-key-handler` (16 ms), around the key presses a `createVirtualList` or `createTable` grid
handles. It times the synchronous key handler, including your `onRowActivate`, `onCursorChange`,
`onSelectionChange` and `onPreview` callbacks, and stops before the browser paints. For input to
paint, use `observeInputLatency`, below. The library's gate never throws in any mode, because its
time includes your callbacks. A development build reports its first overrun on each list as an
`SB601` `console.warn`; a production build reports nothing.

`observeInputLatency(options?)` from the same subpath measures what an fps counter hides: the time from
an input event's timestamp to just after the next paint (default events `keydown` and `pointerdown`).
Its `stats()` return the last sample, the count, the average and maximum, and how many went over
`options.budgetMs`; with a budget, each sample is also reported to `options.onReport` as a
`BudgetReport` named `input-to-paint:<type>` without ever throwing. Nothing listens until it is
called, and `stop()` removes the listeners. The `@statebloom/devtools` render HUD shows these numbers
next to the signal propagation cost.

The default is chosen once, when the module loads, from `process.env.NODE_ENV` as your bundler
replaces it (Vite's production build, webpack's `optimization.nodeEnv`, esbuild's `define`):
`'production'` gives `lenient`. A page that loads a self-hosted copy of `dist` through an import map,
with no bundler, gets no replacement and has no `process` global, so it runs in the development
(`strict`) posture. A CDN build is different: [esm.sh](https://esm.sh/#development-build) replaces it
with `'production'`, so the page is `lenient` and the development checks are off unless each URL asks
for the development build with `?dev`. Under
Node, `NODE_ENV=test` defaults to `lenient` unless `PERF_STRICT=1`, because parallel test runs make
wall-clock measurements noisy. `setBudgetMode()` at bootstrap overrides all of these.

## Named nodes and dev-mode diagnostics

Every reactive node (`signal`, `computed`, `effect`) and every `MountHost` accepts an optional
`name`: `signal(0, { name: 'taskCount' })`, `effect(fn, { name: 'syncTitle' })`, `new MountHost(render,
schedule, { name: 'projectBoard' })`. Without it, error messages name no node; the option is not a
required idiom.

**Name your hot-path nodes.** Anonymous nodes are fine for one-off bindings, but a node that
participates in a cycle, a flush-loop cap, or a batched notification failure is far easier to
diagnose by name than by stack trace alone:

- `ReactiveCycleError` (an effect writing to a signal it reads, a computed reading itself
  mid-recompute, or a graph that never settles) names the offending node when it has one: `effect
  "syncTitle" wrote to a signal it reads, during its own run` instead of the generic unnamed
  wording. The non-settling case (effects that keep queuing each other for 10,000 flush waves, e.g.
  two effects that write each other's source) lists the queued effects' names. The queued effects
  stay queued, so **every later write re-enters the cycle and throws again until the cycle is
  broken.**
- The aggregated notification `AggregateError` ("N effects threw during signal notification") lists
  the names of the effects that threw, when any are set.
- `MountHostFlushLoopError` (the re-entrant flush cap) names the attached controllers' classes; a
  named host also identifies _which_ `MountHost` instance looped, useful when many hosts exist across
  an app. It is exported from `/controllers`, and `defineView`'s `DefineViewFlushLoopError` from the
  root entry, so `instanceof` works without a deep import.
- In development builds, a signal converted to a string (`${count}` in an `html` template, or
  `String(count)`) throws `BareSignalReadError` during the element's render, naming the signal
  when it has a debug name and pointing at `${count()}`. Browsers report it as an uncaught error
  from that render, and the test helpers (`mountElement`, `render`) rethrow it; a later render's
  throw surfaces at the `.set()` that triggered it (possibly inside an `AggregateError` when
  several effects fail). Production cost is one `!== undefined` check per signal creation.

`getNodeName(handle)` (from `signals.ts`) takes the `Signal`/`Computed` accessor or the `Dispose`
returned by `effect()` and returns the name given via `options.name`, or `undefined`. `MountHost`
exposes the same idea as a `.name` getter.

In development builds the graph itself is inspectable too, for the `@statebloom/devtools` signal-graph
panel: `inspectNode(handle)` returns a snapshot with the node's `sources` (what it read), `dependents`
(what reads it) and `lastChange` (value and `Date.now()` time), each neighbour a `NodeRef` whose
`inspect()` takes the same snapshot of it; `getNamedNodes()` lists the live nodes that were given a
name; `subscribeNodeChanges(listener)` fires after each recorded change. Inspecting a computed never
recomputes it, and a `readonly()` view resolves to the signal it wraps. All three are inert in a
production build (`inspectNode` returns `undefined`): the registry lives in
`signal-graph-inspect.ts`, behind the same `process.env.NODE_ENV` branch as the bare-read guard, so
production keeps only one `!== undefined` check per node creation and nothing on a read or a write.

Also dev-only, `getPropagationStats()` reports the signal runtime's cost per turn: `last`, `worst` and
`total` each carry `computeds` (computed evaluations), `effects` (effect runs), `flushes` and `ms` (time
inside the runtime: an effect flush, or a computed evaluated outside one, a nested computed counted
once). A turn is the synchronous run between the first signal activity and the next microtask
checkpoint, so read it after `await Promise.resolve()`. `subscribePropagationStats(listener)` fires as
each turn closes and `resetPropagationStats()` clears the record. In a production build the meter
(`signal-propagation-meter.ts`) is folded away behind the same branch: `getPropagationStats()` returns
`undefined` and the cost is one `!== undefined` check per computed creation and per flush.

`installDefineViewProfiler()` (and `installRuntimeProfiler()`, which also installs the `MountHost`
profiler) gives every `defineView` element constructed afterwards a `DefineViewInstrumentationTarget`
for the devtools render HUD and inspector. The target and the inspection code behind it are
development-only too: a production bundle contains none of it, `installDefineViewProfiler()` has no
effect there, and the cost is one `undefined` check per constructed element.

Each `RenderStat` has `lastCauses`, why the host rendered last: `signal` with the name, or with the place
where an unnamed signal was created, `input` for a prop or property, `context` for a `consume()`d value,
`request` for `requestUpdate()`, and `connect`. A batch gives one cause for each signal in it that the
template reads. A computed is not a cause; the signal behind it is.

`devSnapshot({ signal? })` returns the render stats, the signal graph and the intent logs of the devtools as one
object that is safe to serialise, for an agent or a script
([shape](https://docs.statebloom.dev/agent-tools/#snapshot)).

`subscribeRenderStats` and `subscribeInspectable` call their listeners once per microtask turn with
the state at the end of it, so mounting N views is a single notification. A `MountHost` without a
`name` gets a row named `unnamed-host-N`; that row is removed when the host disconnects. A named
host's row stays, since the name is shared across instances.

In development, a render scheduled from inside an `@statebloom/observe` `traced()` op records a
`view:flush` span and a `view:commit` span in that op's trace. The span code loads with a dynamic
import when a render host module (`defineView`'s element or `MountHost`) is first evaluated, and
records from the moment that import settles: after the importing modules have run, and after a
network fetch when the dev server serves it as its own file. A render scheduled before then still
renders, but its two spans are lost. A production bundle contains no span code and no
`@statebloom/observe`. A page that loads a self-hosted copy of `dist` through an import map has no
`process` global, so it records no spans and never loads `@statebloom/observe` or
`@statebloom/core`: its import map needs no entry for either unless the page imports them itself.
esm.sh serves a production build by default, which records none either; add `?dev` to its URLs for a
development build.

**Cost:** a named node retains one extra string reference, which is negligible but real, and it ships
in production too (there is no build-time name-stripping step). If the retained string becomes a
measurable concern for a specific hot path, do not name that node, or strip it at the call site; this
package does not erase names as a bundler transform.

## Duplicate runtime copies

The runtime is a singleton: the signal graph, `registerIcons` catalog, tag prefix and latency-budget mode are
module-level state, so two installed copies are two separate frameworks (a signal from your copy is not tracked
by an effect from another). `@statebloom/ui`, `@statebloom/router` and `@statebloom/devtools` therefore declare
`@statebloom/view` as a **peer dependency** (`^0.1.0`): install it once in your app and the package manager
reports a version outside the range at install time instead of nesting a second copy. In development, loading a
second copy logs one `console.warn` naming both versions; production bundles contain no warning code. See
[Duplicate runtime copies](https://docs.statebloom.dev/diagnostics/#duplicate-runtime-copies).

## Size budget

Every entry point carries a byte budget, minified + gzip level 9, recorded per `exports` subpath in
`size-budget.json`; the root's is <!-- generated:view-entry-budget -->20,550<!-- /generated:view-entry-budget --> bytes. `@statebloom/ui`'s
`size-budget.json` does the same for its root entry, for `/button`, for `/input`, the no-build island's graph, and for `styles.css`, and
`@statebloom/store`'s for two single exports of its root entry, `createSyncedStore` and
`createLocalStore` (keys such as `.#createSyncedStore`), each measured as an import of only that name.
`pnpm check:size-budget` measures each: esbuild bundles the built file the `exports` map names for the
browser as one ES module with nothing external (`lit-html` and `@floating-ui/dom` are
counted when the entry reaches them), minified, with `import.meta.env.DEV` false, and the size is that
output gzipped at level 9. The check fails when a size is over its budget, and when a budget is more
than 10% above its size, so a shrink gets recorded: lower that entry's budget to the value the message
suggests (the size plus 5%, rounded up to 50 bytes). `pnpm check:create-statebloom-nobuild` loads the built root entry in a real browser and
fails when its module graph reaches any external package other than `lit-html` (so
`@floating-ui/dom` stays out), and the `src/*.prod-bundle.node.test.ts` files fail when a dev-only diagnostic reaches a production bundle.

Numbers from a packaging measurement:

- The `virtual-list` module tree-shakes to **~42 KB** on its own under `moduleResolution: "bundler"`;
  a consumer that only needs `@statebloom/view/signals` or `@statebloom/view/latency-budget` does not
  pay for it.
- The package's `exports` map + `sideEffects: false` add nothing to a host bundle: the measured host
  bundle stayed at exactly 1,353,533 bytes, same content hash, with and without them.

Release and compatibility rules:
[ADR-0040, the StateBloom changelog and breaking-change policy](../../adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md).

## `@statebloom/testing`

Testing utilities for StateBloom adopters are provided by the sibling package `@statebloom/testing`.

Its `@statebloom/testing/setup` subpath provides opt-in, idempotent DOM test environment polyfills
(`ResizeObserver`, `isContentEditable`, `HTMLDialogElement.showModal`/`close`) suitable for Vitest
and Jest environments (such as happy-dom or jsdom) where native implementations may be missing.

## Unproven surface: no application consumer

The overlay primitives below have unit and a11y tests and a section in the component gallery
(`examples/gallery`, checked by `pnpm check:gallery`), but no application in this repository uses
them: their API has been shaped only by a test and a gallery section, and no real view
mounts and unmounts them. A primitive in this state can hide teardown defects that a gallery cannot
show (for example shared attribute ownership, or a leaked listener per instance), which a real
consumer would surface.

- `@statebloom/view/overlays::context-menu`
- `@statebloom/view/overlays::menubar`
- `@statebloom/view/overlays::select`

`@statebloom/view/reorder-list` and `@statebloom/view/reorderable-rows` are in the same state.

Scope note: this list covers `@statebloom/view/overlays` only. The exports of the other entries
(signals, `defineView`, the controller protocol, `createVirtualList`, `createTable`) are not
listed, because "no direct application caller" carries no information about a reactivity or
rendering primitive; it is proven by what is built on top of it.

## Why `keyedMap` is here

`keyedMap`, an export of `@statebloom/view/signals`, has no caller in this repository outside its own
tests, and no application is known to use it, so count it as unproven. It stays because it is hard to
write correctly: it keeps one signal and one owner scope per key while a list changes, so a change to
one row re-runs only that row's effects and a removed row's cleanups run. Solid 2.0 ships the same
idea as `mapArray`. Its unit and property tests (`keyed-map.test.ts`, `keyed-map.property.test.ts`)
are the evidence behind it.

## Grids as elements

`<sb-virtual-list>` and `<sb-table>` are `createVirtualList` and `createTable` for a page or framework
that has no container to hand over. The tag is the container: give it a height and register it. Text and
numbers are attributes; rows, columns and functions are properties.

```html
<sb-table caption="Tasks" row-height="calc(1lh + 0.75rem)" multiselectable></sb-table>
```

```js
import { applyTableQuery, defineTable } from '@statebloom/view/table';

defineTable(); // registers <sb-table>

const table = document.querySelector('sb-table');
table.columns = [
  {
    cell: (row) => row.title,
    header: 'Task',
    key: 'title',
    sortable: true,
    value: (row) => row.title,
  },
];
table.rowId = (row) => row.id;
table.rows = tasks;
table.addEventListener('sort-change', () => {
  const query = { columnFilters: {}, globalFilter: '', sort: table.sort };
  table.rows = applyTableQuery(tasks, query, table.columns);
});
```

In a lit template, `virtualList()` and `table()` take the same options and a callback for each event:

```ts
table({
  caption: 'Tasks',
  columns,
  onSortChange: load,
  rowHeight: 'calc(1lh + 0.75rem)',
  rowId,
  rows: rows(),
});
```

In a framework, write the tag and bind the lists as properties. In React 19:
`<sb-table caption="Tasks" row-height="2.25rem" columns={columns} rows={tasks} rowId={rowId} />`.

`caption` (`label` on `sb-virtual-list`), `row-height`, `columns`, `rows` and `rowId` are required; until
they are there the element shows nothing. Writes in one task show together, and `updateComplete` resolves
after them. `selectIndex()` and the other methods show them first.

| Option                            | Meaning                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `rows`                            | The rows in order. `null` holds the place of a row that is not loaded. The same array again is taken as unchanged.          |
| `start`, `count`                  | For a window of a larger result: the rank of the first row, and the length of the result. Answer `window-change` with them. |
| `rowHeight`                       | A number of pixels, a CSS length that follows the font, or `auto` for rows that grow; see [below](#row-height).             |
| `rowId`                           | The cursor, selection, open editor and focus follow the id through edits, sorts and filters.                                |
| `multiselectable`                 | Lets the user select several rows. Without it only the cursor row is marked.                                                |
| `selectionColumn`, `rowLabel`     | A first column of checkboxes, and the name of each row's box; see [below](#checkboxes-for-selecting-rows).                  |
| `reorderColumn`, `commitMove`     | A column of handles by which the user moves a row, and what stores the move; see [below](#rows-the-user-can-move).          |
| `selection`                       | The selected ids, or `{ except, pending }` for all but those; see [below](#storing-a-selection) for rows not loaded yet.    |
| `sort`, `filters`, `globalFilter` | `sb-table` only: what the headers show. The element does not sort or filter `rows`.                                         |

`selection` and `sort` follow the user, and are current when their event fires. A write always applies and
fires no event, so write them only to change them: a new array with the ids from before the user's choice
undoes that choice. Cells render again when `columns` is a new array; keep the array when nothing in it
changed. Adding, removing or renaming a column, and changing the keymap, builds the grid anew with its
cursor, selection and scroll position. Focus in a cell returns to the same control of that
row and column, or to the grid when it is gone. Taking a required option away removes the grid with its
cursor and scroll position.

When new data puts the rows in view in another order, they slide to their places (200 ms). The first rows after
a change of `sort` jump, and so does every row with `prefers-reduced-motion: reduce`.

A cell returns a string, a number, a DOM node or a lit template. Return the same node for the same row
each time, or its state is lost when the cell renders again.

The events bubble:

| Event              | Detail                                 |
| ------------------ | -------------------------------------- |
| `row-activate`     | `{ rank, row }`                        |
| `cursor-change`    | `{ rank, row }`                        |
| `selection-change` | `{ ranks, rows, ids, all, pending }`   |
| `edit-commit`      | `{ columnKey, rank, row, value }`      |
| `item-move`        | `{ id, previousId, nextId, from, to }` |
| `window-change`    | `{ start, end }`                       |
| `row-preview`      | `{ rank, row, open }`                  |
| `sort-change`      | `{ columnKey, direction }`             |

`focus()`, `selectIndex(rank)`, `beginEdit(columnKey?)` and `closePreview()` are methods. In TypeScript,
name the row type where you hold the element: `VirtualListElement<Task>`, `TableElement<Task>`.

An element that leaves the document stops its observers and listeners, and comes back with its state when
it is inserted again.

## Grid selection by row identity

Pass `multiselectable: true` to let the user select several rows. With `rowId` set, `createVirtualList`'s multi-selection is a set of row **ids**. A selected
row stays selected (as itself) while it is out of view, through any insert, delete or re-rank, and
leaves the selection only when a delta delivers the whole result without it.
Without `rowId` the selection is a set of ranks: it does not follow a row, and a rank leaves it when the
result no longer reaches that far.

`onSelectionChange(ranks, rows, ids, all, pending)` and the `selection-change` event report the rows the
list knows one by one, and the selected ranks it has no row for as ranges. So Shift + End over a million
rows costs the rows that are loaded.

| Field     | With `rowId`                                                                               | Without `rowId`                                                 |
| --------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `ids`     | The ids of the selected rows that are known, also of those out of view                     | `undefined`                                                     |
| `ranks`   | The ranks of `ids`, in the same order; an id whose position is not known comes after them  | The ranks of `rows`                                             |
| `rows`    | The selected rows in the current window; never `null`                                      | The same                                                        |
| `pending` | The selected ranks whose row was not loaded yet, as `{ start, end }` ranges without `end`  | Every selected rank with no row in the window, in the same form |
| `all`     | `{ except, pending }` after a select-all, else `undefined`: the rows that are not selected | `undefined`                                                     |

To count the selection, add the lengths of the ranges to `ids.length` (to `ranks.length` without
`rowId`). After a select-all, count the rows in `all` that way and subtract them from the length of the
result. To act on the selection, look the ranges up in your own data, in the order the grid shows, or send `ids`,
`pending` and `all` to the server that has it:

```ts
import type { SelectionChangeDetail } from '@statebloom/view/virtual-list';

/** Rows by id, and by rank for those that are not loaded. */
type Rows = Pick<SelectionChangeDetail, 'ids' | 'pending'>;

const count = ({ ids, pending }: Rows): number =>
  pending.reduce((sum, { end, start }) => sum + end - start, ids.length);

const idsOf = ({ ids, pending }: Rows, result: readonly string[]): Set<string> =>
  new Set([...ids, ...pending.flatMap(({ end, start }) => result.slice(start, end))]);

/** How many rows are selected in a result of `total` rows. */
export function countSelected({ all, ...rows }: SelectionChangeDetail, total: number): number {
  return all ? total - count({ ids: all.except, pending: all.pending }) : count(rows);
}

/** The ids of the selected rows. `result` has the id of every row, in the order of the grid. */
export function selectedIds(
  { all, ...rows }: SelectionChangeDetail,
  result: readonly string[]
): string[] {
  if (!all) return [...idsOf(rows, result)];
  const deselected = idsOf({ ids: all.except, pending: all.pending }, result);
  return result.filter((id) => !deselected.has(id));
}
```

The report comes when the user changes the selection, and when a delta moves, removes or loads a selected
row. A loaded row moves from `pending` to `ids`, `ranks` and `rows`. Until then a range stands for its
ranks: when rows are inserted above it, it does not move with the rows it covered. Without `rowId` a delta
that loads rows or moves the window is not reported, and only a result that got too short for a selected
rank is; `ranks` and `pending` are then split as they were at the last report.

`selectAll()` is a flag plus the rows deselected since: every row of the result is selected,
including rows that join it later, and its cost does not grow with the result. While it holds,
`onSelectionChange` reports the selection as that flag: its fourth argument `all` is
`{ except, pending }`, the rows deselected since the select-all. `all.except` has their ids, and
`all.pending` the ranks of those deselected before they were loaded, as ranges. When such a row loads, its
rank leaves `all.pending`, its id joins `all.except`, and the change is reported; no rank is in both.
`ranks`/`rows`/`ids` cover only the current window's selected rows. The `pending` beside them always means
selected rows, and is empty here because `all` covers them. A host that acts on the selection resolves
"every row of the result except these" against its own data. A window that moves over other rows is not
reported. Without `rowId` there is no flag in the report: a select-all is `ranks` and `pending`, as any
range, and a deselected rank is in neither.

The getter `selectedRanks` builds an array of every selected rank, loaded or not, each time it is read: a
million entries after a select-all of a million rows. To follow a selection, use the report.

### Storing a selection

The `selection` property of `sb-virtual-list` and `sb-table`, and `setSelection()` of a list, take what the
report has as `all ?? ids`. After a select-all that is the whole selection, so it can be stored and written
back, as long as the rows have the same order: `all.pending` holds ranks. Write it once the element has its
rows or its `count`, since a rank past the end is dropped.

A list of ids has no place for the selected rows that were not loaded yet. To keep them, store the ids that
`selectedIds` above gives for the event, and write those. They also stay right when the order changes.

## Checkboxes for selecting rows

Without a keyboard, a press selects one row and opens it. `selectionColumn` puts a column of checkboxes
before the others, so that several rows can be selected by touch, or with a mouse alone:

```html
<sb-table
  caption="Tasks"
  row-height="calc(1lh + 0.75rem)"
  multiselectable
  selection-column
></sb-table>
```

```js
table.rowLabel = (row) => row.title;
```

`createVirtualList` and `createTable` take both as options. The column is always the first, and it needs
`multiselectable`. Without that there is no column.

- The selection stays when the cursor moves or a row opens, as with the keymap's `keepSelection`. The
  cursor row is not selected until its box is ticked.
- The box in the header selects every row of the result, also those that are not loaded, or clears the
  selection when every row is selected. It is checked after a select-all with no row deselected since, or
  when every row is loaded and selected. For any other selection it is mixed.
- `rowLabel` returns what the user calls a row. The box is then named "Select Draft report", so a screen
  reader or voice control user can tell the boxes apart. Without it a box is named by the number of its
  row. The messages `selectRow` and `selectAll` of the group `grid` hold the text.
- The boxes are not Tab stops. Space toggles the cursor row as before, and Arrow Up from the first row
  goes to the box in the header.
- The whole cell is the label of its box, at least 24 px wide and as high as the row. Give rows a height
  of 24 px or more. The column is 2.5rem wide; `gridTemplateColumns` and `--sb-virtual-list-columns` leave it out.
  Its cells have the class `.sb-selection`.

Development builds report a missing `multiselectable` or `rowLabel`
([SB409](https://docs.statebloom.dev/diagnostics/#selection-column-setup)).

## Grid row activation by pointer type

A press selects a `createVirtualList` or `createTable` row and fires `onRowActivate` (and `onCursorChange`)
on `pointerup`, never on `pointerdown`. A mouse press, or a pointer event with no `pointerType`,
must be released over the row it went down on (the same `rowId`, when you give one): releasing
anywhere else does nothing. A touch or pen tap counts only when the contact moved at most 10 CSS px,
the list did not scroll and no `pointercancel` arrived, so scrolling the list by touch never opens
the row the finger started on. A non-primary touch is not a tap and cancels a pending one.

A `click` with `detail` 0, which `row.click()` and some assistive technology send with no pointer
events, acts on its row as a tap does: it selects and activates the row, and a second one on the
active cell of an editable column edits it. It does not move focus. A mouse or touch press has a
`detail` above 0, so it acts only once. A script that dispatches pointer events and then calls
`click()` acts twice.

A press, tap or click on a control in a cell runs only that control: it does not select or activate the row.
A control here is a link, button, field, `<label>`, `<summary>`, media element with `controls`,
element with a `tabindex` or a widget `role` (such as `button`, `checkbox` or `switch`), including
one in a custom element's open shadow root. Give a custom clickable element one of these.

## Grid keyboard

`createVirtualList` and `createTable` are one Tab stop. They keep focus on the grid container and name
the focused row or cell with `aria-activedescendant`. Arrow Left/Right reach every cell of the row;
selection is always of whole rows. The keys that extend, toggle or clear a selection work with
`multiselectable`; see [the keymap](#grid-keymap) for a grid without it.

| Key                              | Action                                                                                                                            |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Arrow Up/Down, Page Up/Down      | Move the cursor and select that row; a multi-selection collapses.                                                                 |
| Home, End                        | On the row, move to the first or last row, the same way. On a cell, move to the first or last cell of the row.                    |
| Shift + any of the keys above    | Extend the selection from the anchor to where the cursor moves; Home and End go to the first and last row.                        |
| Ctrl/Cmd + Arrow Up/Down         | Move the cursor and leave the selection as it is.                                                                                 |
| Ctrl/Cmd + Home, End             | Move to the first or last row (on a cell, to the first or last cell of the grid) and leave the selection as it is.                |
| Space, Ctrl/Cmd + Space          | Toggle the cursor row in or out of the selection.                                                                                 |
| Shift + Space                    | Select the rows from the anchor to the cursor.                                                                                    |
| Ctrl/Cmd + A, Escape             | Select every row; clear the selection.                                                                                            |
| Arrow Left/Right                 | Move from the row to its first cell, and from cell to cell; back from the first cell to the row. Swapped in a right-to-left page. |
| Enter                            | Go to the active cell's first control, else edit the cell, else (and on the row itself) fire `onRowActivate`.                     |
| F2                               | Edit the active cell, else go to its first control; on the row itself, edit the first editable column.                            |
| Tab (in a cell's control)        | Move to the next control of that cell, then out of the grid.                                                                      |
| Escape, F2 (in a cell's control) | Return to the grid, on that cell.                                                                                                 |
| Arrow Up on the first row        | Move to the header row, when it has a sortable header or a checkbox (see below).                                                  |

In a row that is higher than the grid, Page Down and Page Up first scroll through that row, a little less than a
grid at a time, and move the cursor when its end or its start is in view. Page Up comes to such a row at its
end.

To select rows that are not next to each other, select one, move with Ctrl/Cmd + Arrow, and press
Space on each further row. While nothing is selected the cursor row counts as selected, so the first
Ctrl/Cmd + Arrow writes that row into the selection rather than dropping it.

A double-click on an editable cell opens its editor, as F2 does: the first click has moved the
cursor to the row, and the double-click makes the cell the active one and edits it. A touch or pen
tap on an editable cell makes it the active cell (and still selects and activates the row); a second
tap on that active cell edits it, without firing `onRowActivate` again. A click or tap with Ctrl, Cmd or
Shift held, and one on the open editor, is not an edit gesture.

Ctrl/Cmd + click toggles a row without opening it. While nothing is explicitly selected, the cursor
row counts as selected, so the first Ctrl/Cmd + click keeps it selected next to the clicked row, as
Ctrl/Cmd + Arrow does.

While a cell is active, `aria-activedescendant` names that cell, which carries an id and the
`data-active-cell` attribute, and Up/Down keep the same column. Style `[data-active-cell]`, or a
sighted keyboard user cannot see which cell is active. `beginEdit(columnKey)` on the handle opens a
given column's editor.

The keyboard passes over a column you hide with CSS (`display: none` or `visibility: hidden` on its
`.cell`, below a breakpoint for example), in the rows and in the header row, and `beginEdit` does not
open an editor in it. When the column that has focus becomes hidden, focus moves to the nearest shown
column, or to the row when none is left; an open editor commits its value. Hide the header cell and
the body cells of a column together: both carry the class `.cell` and the column's key.

A control that a `VirtualListColumn.cell` renders (a button, link or field, or a custom element with a `tabindex`
or an open shadow root that holds one) is not a Tab stop of its own: the grid sets `tabindex="-1"` on
it and restores its own `tabindex` while focus is in that cell. Enter or F2 goes to the first control.
Keys then belong to the control, except Escape and F2, which come back to the grid. An Escape that the
control calls `preventDefault()` on, or that closes an open popover, does not leave the cell. A click
on a control reaches only the control. A control you render with `tabindex="-1"` yourself is left out, so
give the keyboard another way to do what it does.

Row elements are reused as the list scrolls and changes. A focused control stays with its row: when
the row scrolls out of the rendered range, or a delta moves it to another rank or removes it, focus
goes back to the grid first, so the next key cannot act on another row. A field's `blur` and
`change` handlers run before the row changes, and text it did not commit is lost. The same happens when
the row re-renders without the focused control, or disables it. A delta that only edits the row leaves
focus where it is. Pass `rowId`: without it, the list can tell that rows shifted only when the same row
objects come back at other ranks.

A grid whose headers can be operated is still one Tab stop. Those are the sortable headers of
`createTable` and the box in the header of the [selection column](#checkboxes-for-selecting-rows), in
lists too. Arrow Up from the first row moves to the header row, and `aria-activedescendant` names
the focused header cell or box; the cell carries `data-active-cell`. From an active cell it goes to that
column's header when that can be operated, otherwise to the header last used. Arrow Left/Right move to
the previous or next such header, and Home/End to the first or last. Each sortable header has the
accessible description "Activate to sort", so a screen reader says it can be activated;
the `sort` message replaces the text. Enter or Space sorts the focused header
(`aria-sort` and `onSortChange` update, and the header stays focused) or toggles the box, and Arrow Down
returns to the cursor row without changing the selection. Arrow Up in the header row, and the other keys the grid
maps (Page Up/Down, F2, Ctrl/Cmd + A), do nothing there. A click on a header also sorts it. Focus
leaving the grid, or a press on a row, puts focus back on the rows. In a grid with no header to
operate, Arrow Up on the first row stays there.

The grid leaves other keys alone. A key from a focused element inside a row (a field, button or
link in a cell, or a control with a `role` or `tabindex` such as `sb-toggle`) belongs to that
element, as does a key an earlier handler already called `preventDefault()` on. Alt chords and every
Ctrl/Cmd chord other than the ones in the tables (Ctrl+PageUp/PageDown, Ctrl/Cmd+Enter, Cmd+Arrow
Left/Right, any chord with Shift) go to the browser and the system. Focus entering the grid sets
`aria-activedescendant` to the cursor row and announces it. The inline editor is labelled with its
column's `header`, else its `key`. Enter and Escape in the editor return focus to the grid; Tab or a
click on another control commits the edit and leaves focus where it went.

## Grid keymap

The `keymap` option of `createVirtualList` and `createTable` changes the keys above. Without it they
are as listed. This keymap previews the cursor row on Space, as a peek does, and moves selection to
`x` and Shift + Space:

```ts
import { createVirtualList } from '@statebloom/view/virtual-list';

const list = createVirtualList<Task>({
  columns,
  container,
  multiselectable: true,
  rowHeight: 'calc(1lh + 0.75rem)',
  rowId: (row) => row.id,
  onSelectionChange: (_ranks, _rows, ids = [], all, pending) =>
    showBulkActions({ all, ids, pending }),
  keymap: {
    preview: {
      key: 'Space',
      onPreview: (_rank, row, open) => (open ? showPreview(row) : hidePreview()),
    },
    toggleSelection: ['x', 'Shift+Space'],
    keepSelection: true,
  },
});
```

- **`preview`**: a tap of `key` opens the preview and the next tap closes it. Holding the key (400 ms,
  or until it auto-repeats) shows the preview until release, and the grid losing focus ends the hold.
  `onPreview(rank, row, open)` is called with `open` true when the preview opens and each time it
  should show something else: the cursor moved, or a delta changed the row, delivered it, or put
  another row under the cursor. `row` is null while the row is not loaded. It is called with `open`
  false when the preview closes. When your UI closes the preview itself (Escape, a close button),
  call `list.closePreview()`, so the next tap opens it again. The preview must not take focus from the
  grid: a hold would end at once.
- **`toggleSelection`**: the keys that toggle the cursor row, in place of Space. Ctrl/Cmd + Space
  still toggles it, and Shift + Space still selects a range unless you name it here.
- **`keepSelection`**: when true, moving the cursor by key, press or `selectIndex` leaves the
  selection alone, and the cursor row is not selected until it is toggled. Shift + a move key still
  replaces the selection with a range, and Escape clears it.

A key is named by its `KeyboardEvent.key` (`Space` for the space bar) with an optional `Shift+`
prefix; letter case is ignored, and Ctrl, Cmd and Alt chords cannot be named.

Without `multiselectable`, with or without a keymap, the grid sets no `aria-multiselectable` and leaves Space,
Escape, Ctrl/Cmd + A, Ctrl/Cmd + Space, Ctrl/Cmd + Arrow, Shift + a move key and Ctrl/Cmd/Shift +
click alone. `aria-selected` then marks the cursor row, as in any single-select grid. With a keymap the
grid also ignores keys from any other element inside the container, such as a search field beside the
rows, and keys pressed during IME composition.

## A list the user can reorder

`<sb-reorder-list>` goes around your own `<ul>` or `<ol>` and gives each item a button, its handle, with a menu to
move it up, down, to the top and to the bottom. <kbd>Alt</kbd> with <kbd>↑</kbd> or <kbd>↓</kbd> on the handle does it
without the menu. It is on an entry of its own, so an application that does not import it loads nothing of it.

```html
<sb-reorder-list>
  <ul aria-label="Tasks">
    <li data-reorder-list-item="t1">Write the text</li>
    <li data-reorder-list-item="t2">Draw the pictures</li>
  </ul>
</sb-reorder-list>
```

```js
import { defineReorderList } from '@statebloom/view/reorder-list';

defineReorderList(); // registers <sb-reorder-list>

document.querySelector('sb-reorder-list').addEventListener('item-move', (event) => {
  const { id, previousId, nextId, from, to } = event.detail;
  // Change your data and show the list in its new order.
});
```

The element reports a move and changes no order itself. `previousId` and `nextId` are the items the moved one
comes between, `null` at an end. Cancel the event to refuse the move. The property `commit`,
`(move) => Promise<void> | void`, stores it. When it throws or rejects, the element forgets the move, announces
that it failed and, once the page does not show the move any more, slides the item back and tints it. It moves no node, so your code puts the saved order back and shows the error, in `commit`:

```js
list.commit = async (move) => {
  try {
    await save(move);
  } catch (error) {
    renderSavedOrder(); // from your stored data, not from a copy taken before this move
    showError(error); // why, for example with `toast.error()`
    throw error; // tells the element
  }
};
```

`itemLabel` is a function
that names an item where its text is too long. Without JavaScript the list is a plain list with no handles. A handle
that you write yourself needs `hidden` for that, which the element takes off. The
[component page](https://docs.statebloom.dev/components/reorder-list/) has the rest, and
[Recipes](https://docs.statebloom.dev/recipes/#order-that-the-user-sets) says how to store the order.

In a template, key the items by their id, so that the nodes move with them:

```ts
import { html, keyedRepeat } from '@statebloom/view';
import { reorderList } from '@statebloom/view/reorder-list';

reorderList(
  { onItemMove: ({ id, to }) => moveTask(id, to) },
  html`<ul aria-label="Tasks">
    ${keyedRepeat(
      tasks(),
      (task) => task.id,
      (task) => html`<li data-reorder-list-item=${task.id}>${task.title}</li>`
    )}
  </ul>`
);
```

## Combobox and command

```ts
import { defineCombobox, defineCommand } from '@statebloom/view/overlays';

defineCombobox(); // registers <sb-combobox>
defineCommand(); // registers <sb-command>
```

```html
<sb-combobox label="City" name="city" required></sb-combobox>
<sb-command label="Commands" placeholder="Type a command"></sb-command>
```

```ts
document.querySelector('sb-combobox')!.options = [
  { label: 'Bergen', value: 'bgo' },
  { label: 'Oslo', value: 'osl' },
];
const palette = document.querySelector('sb-command')!;
palette.items = [{ id: 'new', label: 'New project', shortcut: 'Ctrl+N' }];
palette.addEventListener('item-activate', (event) => run(event.detail.item.id));
```

| Element       | Attributes                                                                                                                                             | Properties only       | Events                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- | ----------------------------------------------------------------------------- |
| `sb-combobox` | `label`, `hide-label`, `labelledby`, `describedby`, `name`, `value`, `required`, `disabled`, `placeholder`, `empty-label`, `root-class` (on the field) | **`options`**         | `input`, `change`                                                             |
| `sb-command`  | **`label`**, `placeholder`, `empty-label`                                                                                                              | **`items`**, `filter` | `query-change`, detail `{ query }`; `item-activate`, detail `{ item, index }` |

A bold option is required: the element renders nothing until it has it. Both also take `test-id` and
`messages`. The combobox submits the `value` of the chosen option under `name`, never the text in the
field, and has the members of a native form control. `input` and `change` fire when the user chooses
another option.

In a lit template use `combobox()` and `command()`, with a callback for each event:
`command({ items, label: 'Commands', onItemActivate: ({ item }) => run(item.id) })`. An element of your own
that shows the list as its content calls `mountCommand(host, options)`, which renders without a tag
around the list and returns `configure()` and `focus()`.

In a framework, write the tag, bind the list as a property and listen for the event. In React 19:
`<sb-combobox label="City" options={cities} defaultValue={user.city} onchange={save} />`. The "Coming
from" pages of the docs have the other frameworks, `defaultValue` against `value`, and
`defer-hydration` for pages rendered on a server.

## Overlay

`<sb-dialog>` is a modal dialog, or a drawer at an edge. Write the tag with its heading, set `body` and
open it:

```html
<sb-dialog heading="Delete the project?" alert></sb-dialog>
```

```ts
import { defineDialog } from '@statebloom/view/overlays';

defineDialog(); // registers <sb-dialog>

const confirm = document.querySelector('sb-dialog')!;
confirm.body = 'This removes its tasks too.';
confirm.open = true;
confirm.addEventListener('dialog-close', discardDraft);
```

The dialog shows once `open` is set and it has a `heading` and a `body`. Closing it from code, with
`open = false`, fires nothing. When the user closes it, `beforeClose` runs, `open` becomes false and
`dialog-close` fires. `openDialog()` and `openDrawer()` of `@statebloom/ui` create an overlay and remove it
again. In a framework, bind `open` and set it to false on `dialog-close`:
`<sb-dialog heading="Filters" body="…" open={filtering} ondialog-close={close} />` in React 19.

A centred dialog fades in from a slightly smaller size and fades out the same way, without the change of size under
`prefers-reduced-motion: reduce`. It has closed before it fades out, so the page has its focus and input back at
once. To see the fade, close it with `open = false` and leave the element in the page: one you remove is gone at
once. With a `beforeClose` of your own the dialog plays neither, and stays open until your function settles.

With `swipeable` a finger can swipe a drawer out through its edge, on a touch screen. It closes as it does for
Escape, but without `beforeClose`, since it is off the screen by then. Not while it is `persistent`. Under
`prefers-reduced-motion: reduce` the drawer does not follow the finger, and the swipe closes it as Escape does. Set it
before the dialog opens. The panel is then `[data-dialog-surface]` in the `<dialog>`, and takes the `root-class`.

## Combobox, select and command keyboard

A click or tap on a combobox's field, or on its label, opens the list. The button at the end of the
field opens and closes it and leaves focus in the field; it is named with `label` and is not a Tab
stop. Until the user edits the text, the list shows every option. Opening it then highlights the
selected option, or nothing when that option is not among the 100 rendered ones.

`ComboboxElement`, `CommandElement` and the `Select` family keep focus on one element (the input, or
the select trigger) and name the highlighted option with `aria-activedescendant`. Tab never walks the
options: the command palette's result buttons carry `tabindex="-1"` and stay clickable.

| Widget   | Key              | Action                                                                                                       |
| -------- | ---------------- | ------------------------------------------------------------------------------------------------------------ |
| Combobox | Arrow Up/Down    | Move the highlight; opens the list when it is closed.                                                        |
| Combobox | Enter, Escape    | Select the highlighted option; close the list.                                                               |
| Combobox | Alt + Arrow Up   | Select the highlighted option and close the list. Opens a closed list.                                       |
| Combobox | Alt + Arrow Down | Open a closed list.                                                                                          |
| Combobox | Home, End        | Left to the text field: they move the caret, because the list is open whenever the user is typing.           |
| Select   | Arrow Up/Down    | Open the list, then move the highlight.                                                                      |
| Select   | Page Up/Down     | Move the highlight ten items, stopping at the first or last item.                                            |
| Select   | Home, End        | Highlight the first or last item.                                                                            |
| Select   | Enter, Space     | Open the list, then select the highlighted option. Space is a search character while type-ahead is active.   |
| Select   | Tab              | Select the highlighted option, close the list and let focus move on, as a native `<select>` does on Windows. |
| Select   | Alt + Arrow Up   | Select the highlighted option and close the list; focus stays on the trigger. Opens a closed list.           |
| Select   | Alt + Arrow Down | Open a closed list.                                                                                          |
| Select   | Escape           | Close the list and keep the current value.                                                                   |
| Command  | Arrow Up/Down    | Move the highlighted result.                                                                                 |
| Command  | Enter            | Run the highlighted result.                                                                                  |

`<sb-select-trigger>` shows the selected label in the place of the text you wrote in it and leaves that
text alone, so its `textContent` is the placeholder whatever is selected. Read `value` of the
`<sb-select>`.

A `multiple` select keeps the list open on Enter and Space, and Tab and Alt + Arrow Up only close it:
leaving the control never adds or removes a value.

A disabled option can be highlighted by these keys, and by type-ahead while the list is open, but
cannot be selected: Enter and Space leave the list open, and Tab and Alt + Arrow Up close it.
Type-ahead on a closed single select, which selects, matches enabled options only.

The command palette's highlighted result button carries `data-highlighted`, and a disabled one
`data-disabled`. A `RovingTabindexController` marks its active item with `data-highlighted`, for
every role. Style either with `[data-highlighted]`; the attributes are absent otherwise.

Alt, Ctrl and Cmd chords not listed here (Alt or Cmd + Arrow Left goes back in the browser's history)
are left to the browser and the system. The same holds for the arrow-key widgets: the accordion,
radio group, toggle group, resizable, menus, menubar and `RovingTabindexController`.

A `RovingTabindexController` listbox has type-ahead: a typed character moves to the next item whose
label (`aria-label`, else its text) starts with it, characters typed within 700 ms of each other
form a prefix, and a repeated character cycles through the matches. Space is part of the prefix
while such a search is running and activates the item otherwise. Keys from a text field or another
control inside the listbox, and keys an earlier handler called `preventDefault()` on, are left
alone. Toolbars, tab lists and the other roles have no type-ahead.

The combobox and the command palette each have a visually hidden `role="status"` region that speaks
the match count, and the combobox's listbox is named by its `label`. Both wait 400 ms after the last
keystroke (the combobox also after its list opens) before they speak, so typing a word is one
announcement. The `results` message of either changes the wording. A combobox says
"No matches" (the `empty` message, or its `empty-label`) for zero results.

Both render at most 100 matches, then one "N more" line that is not an option (the `more` message has
the wording). Typing narrows the list; the arrow keys and Enter stay within the rendered options, and
the announced count and `aria-rowcount` are the full match count. A capped combobox sets
`aria-setsize` and `aria-posinset` on its options. The matches for a query are computed once and
reused until the query, the options array or, for the command palette, the `filter` function changes,
so a custom `filter` must be a pure function of `items` and `query`. Options and rows share one
delegated click handler each, keyed by a `data-index` attribute.

## Name every control

A development build warns once about each element of `@statebloom/view` and `@statebloom/ui` that is
interactive, or a composite widget, and has no accessible name (SB405), and says how to name that
element. It looks after the task in which the element arrived, so a name added in the same task or by
a framework's effect counts, and it looks at a hidden or `inert` element when that is shown.
Production builds contain none of it.

A `<label>` around a form control or `<label for>` that points at it names it, as do `aria-label` and
`aria-labelledby`. Buttons, toggles, radios and tabs are named by their text, an image's `alt` or an
icon's `<title>`. The text of `<sb-select-trigger>` is its placeholder or value and does not name it.

## Name every virtual list

A `role="grid"` needs an accessible name. Pass `label` to `createVirtualList`, or set `aria-label` or
`aria-labelledby` on the container; `createTable` takes `caption`. `label` is read once, so on a
locale switch set `aria-label` on the container again. `<sb-virtual-list>` and `<sb-table>` follow the
`label` or `caption` as you change it.

## Row height

Every row of a grid, and its header, has the height `rowHeight` gives: a number of CSS pixels, or a CSS
length as text.

```html
<sb-table caption="Tasks" row-height="calc(1lh + 0.75rem)"></sb-table>
```

- **Choose a length for rows of text**, which is most grids. `1lh` is one line of the grid's own text, so
  `calc(1lh + 0.75rem)` is a line with 0.75rem for the space above and below it. The rows grow with the
  root font size, the font size and line height of the grid, a web font that loads, and the text spacing
  a reader sets (WCAG 1.4.12), so no line is cut in its height. A length in `rem` alone, such as
  `2.25rem`, follows the root font size but not the line height.
- **Choose a number when the content has a size in pixels**, such as a thumbnail or a chart of 48 px.
  Text in such a row is cut when the reader makes it larger than the row. A number has nothing to
  measure.

The list writes the length on the header row, measures it, and rounds it up to a whole pixel. So `lh` and
`em` refer to the font of the grid. If your styles give the cells a larger font than the grid, set that
font on the grid instead. Leave the cells' vertical padding out of the line: with the height above it can
be up to 0.375rem on each side.

When the measured height changes, the rows are laid out again in place: the same row stays at the top,
and focus, an open editor and the selection stay. The same holds when you write another `rowHeight`, or
call `setRowHeight()` on the handle of `createVirtualList` or on the `list` of `createTable`. If the rows
get lower at the end of the list, the last row stays at the bottom edge instead. A grid that is hidden
gets its height when it is shown.

A percentage, a keyword other than `auto` and a misspelled unit have no height to measure, and a height has to be
above zero, as a number too. With any of these the rows are
`calc(1lh + 0.75rem)` high, and development builds say so once
([SB410](https://docs.statebloom.dev/diagnostics/#row-height-length)).

Size the grid in the same units, so that it shows as many rows with larger text:
`height: calc(11 * (1lh + 0.75rem))` is the header and ten rows. `viewportHeight` is a number of pixels
for an environment without layout; leave it out in a page.

### A grid that is low for its header

The header stays in view while the rows scroll below it. When it would take more than half of the grid's
height, in a low grid, with labels that wrap or at 200% text size, it scrolls away above the first row
instead, so that every row can come wholly into view. It stays in view again once the grid is high enough. Arrow
Up from the first row brings a header that can be operated back into view, and Page Up on the first row any
header.

## Rows that grow with their text

With the heights above, text that does not fit its column ends in an ellipsis, and a user cannot see the
rest in the grid. With `rowHeight: 'auto'` the text of cells and headers wraps, and each row is as high as its
content:

```html
<sb-table caption="Notes" row-height="auto"></sb-table>
```

```js
import { enableGrowingRows } from '@statebloom/view/growing-rows';
import { defineTable } from '@statebloom/view/table';

enableGrowingRows(); // before the first such grid is created
defineTable();
```

`createVirtualList` and `createTable` take `rowHeight: 'auto'` too, with a `rowId`.

**Choose it where the full text matters**: notes, messages, addresses, titles that differ only at the end.
It shows all text at 200% text size and with a reader's own text spacing. Keep one height where rows are
scanned or compared, or where the ellipsis hides nothing the user needs.

What it costs:

- A layout each time new rows come into view, since each row is measured when it is rendered.
- 8 bytes of memory per row of the result, and a map entry for each row that has been shown.
- About 2 kB of code (gzip), which a page loads only when it imports `/growing-rows`.
- The scrollbar is an estimate. A row that has not been shown counts with the average height of those that
  have, so the thumb can move a little when a scroll has stopped.

What it does:

- Rows in view stay where they are while others are measured. That is also so when rows come or go above
  them, unless the grid is at its first row. After a sort the grid stays at the same rank.
- The heights belong to the rows by `rowId`. When the width of a column or the font changes, they are
  dropped and the rows in view are measured again.
- Content that arrives late or changes, and an open editor, change the height of their row.
- Page Down and Page Up move by the rows that fit. In a row higher than the grid they scroll through it first.

A row is at least one line and 24 px high. Give the cells vertical padding in your own styles. The header
wraps as well, so keep its labels short: one that takes more than half of the grid
[scrolls away with the rows](#a-grid-that-is-low-for-its-header). A row higher
than the grid is shown from its start and [read with Page Down](#grid-keyboard); the arrow keys go to the next
row and not through it.

The rows need a `rowId`, and there can be at most 1,000,000. Without one of these, or without
`enableGrowingRows()`, the rows are `calc(1lh + 0.75rem)` high, and development builds say so once
([SB411](https://docs.statebloom.dev/diagnostics/#row-growth-setup)). Once a grid had too many rows it keeps
that height until its `rowHeight` changes.

## Rows the user can move

With `reorderColumn` a table or a virtual list has a column of handles. The user drags a row by its handle, or opens a
menu there that moves it up, down, to the top or to the bottom. <kbd>Alt</kbd> with <kbd>↑</kbd> or <kbd>↓</kbd> moves
the cursor row.

```html
<sb-table caption="Tasks" row-height="calc(1lh + 0.75rem)" reorder-column></sb-table>
```

```js
import { enableReorderableRows } from '@statebloom/view/reorderable-rows';
import { defineTable } from '@statebloom/view/table';

enableReorderableRows(); // before the first such grid is created
defineTable();

const table = document.querySelector('sb-table');
table.rowLabel = (task) => task.title; // names the handles
table.addEventListener('item-move', ({ detail }) => {
  table.rows = inNewOrder(table.rows, detail);
});
table.commitMove = (move) => save(move); // throw or reject, and the row goes back
```

The event and `commitMove` work as `item-move` and `commit` of
[`<sb-reorder-list>`](#a-list-the-user-can-reorder): the grid changes no order, and a dropped row stays where it was
dropped until you show the new one. `createTable` and `createVirtualList` take one callback, `onItemMove(move)`. Return
`false`, throw or reject there to refuse the move.

- **Store the move by its ids.** `from` and `to` count the rows that the grid shows, which a filter makes fewer.
- **A neighbour can be `undefined`.** With a window of a larger result (`start`, `count`) it means that there is a
  row whose data is not loaded, as at the end after "Move to bottom". `null` means that there is none. One of the two is
  always an id or `null`, which is enough to find the other one where the order is stored.
- **A sorted table has no order of the user's.** While `sort` is set the handles are dimmed, and using one says "Clear
  the sort to move rows". A column that shows the order itself should not be `sortable`.
- **The handles are at the edge where they are easiest to use:** first for a mouse, last on a touch screen, and there
  they stay in view when the grid scrolls sideways. The column is in that place in the document too, so the keyboard
  and a screen reader meet it where it is seen. `columns` and `gridTemplateColumns` leave it out.

A drag moves one row, also when several are selected. A row that is not loaded has no handle. The focus stays on the
grid, and the cursor goes along with its row. The grid needs a `rowId`. Without one, or without
`enableReorderableRows()`, it has no handles, and development builds say so once
([SB416](https://docs.statebloom.dev/diagnostics/#reorder-column-setup)).

## Grids of any length

A grid has no limit on its rows. No browser lays out an element of more than some million pixels, so the
rows of a grid that are together higher than 4,000,000 px (125,000 rows of 32 px) scroll in a range of that
height:

- The wheel, a trackpad, a finger and the keys move the rows as in a short grid, up to the first and the
  last row.
- The scrollbar maps its whole length onto all rows. With 5,000,000 rows one pixel of it is some thousand
  rows.
- The `scrollTop` of the grid is then not the distance to the first row. To go to a row, call
  `selectIndex(rank)`; for the rows in view, read `window-change` (`onWindowChange`).

For a result of that length, load the rows as they are needed: pass `count` and `start`, and answer
`window-change`.

Find in page (Ctrl+F or Cmd+F) finds only the rows that are rendered: those in view and a few beyond. That
is so in a grid of any length. Give the user a search field that filters the rows.

## Grid column layout needs no stylesheet

`createVirtualList` (and so `createTable`) lays out its own columns with inline styles: the header
and every data row is a CSS grid whose tracks are the container's `--sb-virtual-list-columns` custom property
(`createTable`'s `gridTemplateColumns` sets it), or equal-width columns when it is unset, and each
row clips to its `rowHeight`.

Columns share the width of the grid, so they get narrower with it. To give them a minimum width, set
`gridTemplateColumns` (on a `createVirtualList` container, `--sb-virtual-list-columns`) with `minmax()` or a fixed
length:

```ts
table.gridTemplateColumns = 'minmax(12rem, 2fr) minmax(8rem, 1fr) 6rem';
```

When the columns together are wider than the grid, it scrolls sideways, the header with the rows, and
the keys bring the active cell or header into view. Name one width for each column, and none that
depends on content, such as `auto` or `max-content`: each row is its own CSS grid, so such columns do
not line up.

In rows of one height every header and body cell is one line: text that does not fit its column ends in an ellipsis. What
the ellipsis hides stays in the cell for a screen reader but cannot be seen. To let users read it in the
grid, set `rowHeight: 'auto'`: the text then wraps and [the rows grow](#rows-that-grow-with-their-text). With
one height for all rows, give the full value somewhere else, such as the detail `onRowActivate` opens or the
keymap's row preview. An element you render inside a cell that lays out its own text
(a block with several lines, say) gets no ellipsis and is clipped.

Give the grid a height. Without one every row renders. Give it a width as well when it has many columns:
one that is as wide as its columns renders all of them. A grid with more than 4,000 cells rendered is
slow, and development builds warn about it once
([SB408](https://docs.statebloom.dev/diagnostics/#too-many-cells)).

These styles are written through the CSSOM, so they apply under a strict `style-src` CSP.
Everything else is theme: style it under the container's `[data-virtual-list]` attribute (gaps, padding,
borders, the sticky header's background, `[data-selected]`/`[data-cursor]` rows). Inline styles win
over a stylesheet, so the layout properties themselves are not a theming hook.

### Columns out of view

When the columns together are wider than the grid, a row renders only the cells in view and two more on
each side. The header renders every cell. Always rendered are the [pinned columns](#pinned-columns), the active
cell, a cell with focus or an open editor in it, so nothing typed there is lost, and the checkbox column. A grid whose columns fit renders all
of them, and so does one whose [rows grow](#rows-that-grow-with-their-text): there the height of a row would
change while the user scrolls sideways.

A cell's place among its siblings then does not tell its column. In your own code and tests, find it by
`aria-colindex` or by the class with the column's key, and expect that a cell out of view is not there.
Find in page does not find it either. Hide a column in the header and in the rows with the same rule, since
the header says where each column is. To keep a column in view, [pin it](#pinned-columns): a cell that your CSS
pins with `position: sticky` leaves the page when its column scrolls out of view.

What a screen reader hears, as the code has it (no screen reader was tried with such a grid):

- **On a row**, which the arrow keys Up and Down reach, the name of the row is the text of its rendered
  cells: the pinned columns, the columns in view, up to two on each side, and the checkbox. It is not the whole
  row, and after a scroll sideways the first column is in it only when it is pinned. To name each row by what the
  user knows it by, return an `aria-label` from `rowAttrs`: `rowAttrs: (task) => ({ 'aria-label': task.title })`.
- **On a cell**, which Left and Right reach, nothing is missing. They go through every shown column, each cell
  is rendered before `aria-activedescendant` names it, and `aria-colindex` and `aria-colcount` count all
  columns.
- **In browse mode**, which reads the page without the keys of the grid, only the rendered cells are there,
  as only the rendered rows are.

### Pinned columns

In a grid that scrolls sideways, pin the column that names the row, so that the user knows which row the other
cells belong to:

```ts
table.columns = [
  { key: 'title', header: 'Task', cell: (task) => task.title, pinned: true },
  { key: 'owner', header: 'Owner', cell: (task) => task.owner },
  // more columns
];
```

A pinned column stays at the start edge, the left one or in right-to-left text the right one, in the header and
in every row. The other cells pass under it. The checkboxes of `selectionColumn` stay beside it.

- **Declare pinned columns first.** The order of `columns` is the one the eye, the keyboard and a screen reader
  follow, so the grid does not move a column. One that is declared after a column that is not pinned scrolls with
  the others, and development builds say so once
  ([SB413](https://docs.statebloom.dev/diagnostics/#pinned-column-order)).
- **They take at most half of the grid.** While they, with the checkboxes, are together wider than that, as on a
  phone or at 400% zoom, all of them scroll with the other columns. They are pinned again once there is room.
- **The keys keep the active cell clear of them.** So does the browser with a control that gets focus. A cell
  that is wider than the room beside them shows its start.

A pinned cell needs an opaque background to cover what passes under it. It is the token `--sb-surface`, or the
system color `Canvas` on a page without the tokens of `@statebloom/ui`. For rows with another background, set the
token on them, in each state that changes it:

```css
[data-virtual-list] [data-selected] {
  --sb-surface: var(--sb-accent-soft);
  background: var(--sb-surface);
}
```

A pinned cell also covers an `outline` of its row. Draw the mark of the cursor row above the cells instead:

```css
[data-virtual-list] [data-cursor]::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
  border: 2px solid var(--sb-focus-ring);
  pointer-events: none;
}
```

## Beyond `applyTableQuery`: composing a real row model

`applyTableQuery` (`src/table-query.ts`) is the opt-in, tree-shakable in-memory row model shipped
with `createTable`. It is **deliberately minimal**, and its doc comment states the ceiling
explicitly so a reader can tell a scope boundary from a missing feature: no column resize or
reorder, no grouping or aggregation, no cell selection or spanning, no server-side row-model contract.

**Compose, do not compete.** TanStack Table **v9** ships ten framework adapters, and one of them is
Lit: _"Lit Table supports Lit 3.1 and newer through a `TableController` reactive controller."_ A
`TableController` uses **the same integration idiom as this package**: StateBloom's own primitives
attach to a host through the `ReactiveController` protocol (ADR-0006). So an adopter who needs a
fuller row model does not have to leave Lit or StateBloom: the two occupy different layers and attach
the same way.

TanStack Table is a **row model**: it does not render headers, does not own `aria-sort`, and does not
integrate a virtualizer. StateBloom's table primitives sit above the row model.

### Which layer owns what

| Concern                                                                    | Owner                                                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------- |
| Grouping, aggregation, faceting, column/cell models, derived rows          | TanStack's `TableController` (`@tanstack/lit-table`)    |
| Server-side row model: pagination cursors, fetch/refetch, async            | TanStack's row model, or your own data layer            |
| The **final ordered row array** handed to the view                         | TanStack's row model                                    |
| Sortable `role="columnheader"` + `aria-sort`, reached by the grid's keys   | StateBloom `createTable` (`src/table.ts`)               |
| `data-filtered` header reflection, `caption` → grid accessible name        | StateBloom `createTable`                                |
| Virtualized `role="grid"`, roving keyboard nav, row selection, live region | StateBloom `createVirtualList` (via `TableHandle.list`) |
| Column alignment across header and body (`--sb-virtual-list-columns`)      | StateBloom `createTable`'s `gridTemplateColumns`        |

### How the two meet

`createTable` is headless in the strict sense: it **never sorts or filters the data**. It emits
`onSortChange(columnKey, direction)` and exposes the composed state as `TableHandle.query`; the consumer
resolves that state and feeds the resulting row order back through `TableHandle.apply()`. That single
seam is the whole composition:

1. StateBloom renders the header and owns the gesture. A header activation fires `onSortChange`.
2. Push that into the row model instead of into `applyTableQuery`. A `TableController` is a Lit
   reactive controller on the same host, so it re-derives its rows and requests an update the same
   way any StateBloom controller does.
3. Hand the row model's resulting rows back to `TableHandle.apply()`: the whole result, as one
   `reset`. `virtual-list` keeps them all and renders only the rows the viewport shows, overscan
   included, re-slicing as the user scrolls and as the container resizes. An in-memory host needs
   no `onWindowChange`; a host whose data lives elsewhere answers `onWindowChange` with that window
   instead. A list mounted at height 0 (a collapsed panel, an inactive tab) renders a fallback
   window of 20 rows plus overscan (never the whole result), and renders the real viewport slice once
   the container gains a height.
4. Keep `aria-sort` truthful by mirroring the row model's sort state through `TableHandle.setSort()`,
   which reflects the attribute **without** re-firing `onSortChange`, so the two directions do not loop.

`applyTableQuery` drops out of step 2. Nothing else in the composition changes, which is why keeping
it minimal costs an adopter nothing.

### Why a doc and not a gallery recipe

`@tanstack/lit-table` is **not** a dependency of this package, and this section is not an endorsement
to add one here. The adopter installs it in **their** project. A runnable recipe would add a
dependency on a library this package does not use (and newly published versions are held back by
this repo's pnpm release-age cooldown, `pnpm-workspace.yaml`); a doc cannot rot into a dependency.

## Translating built-in text

The text the elements show or announce themselves ("Close dialog", "No matches", "Row 3 of 120") is in
English until you translate it. `MessageCatalog` lists all of it by element, so `tsc` reports a message
that a translation lacks:

```ts
import { messageLocale, provideMessages, type MessageCatalog } from '@statebloom/view/messages';

// The groups of the elements this application uses. With `MessageCatalog` alone, all of them.
const de: Pick<MessageCatalog, 'combobox' | 'form' | 'dialog'> = {
  combobox: {
    empty: 'Keine Treffer',
    more: (count) => `${count} weitere`,
    results: (count) => (count === 1 ? '1 Ergebnis' : `${count} Ergebnisse`),
  },
  form: {
    invalid: (field, issue) => issue.message || (field === '' ? '' : `${field} ist ungültig.`),
    saveFailed: 'Die Änderungen wurden nicht gespeichert.',
    validationSummary: 'Prüfen Sie die markierten Felder.',
  },
  dialog: { close: 'Dialog schließen' },
};

// Once, when the application starts. `undefined` is English.
provideMessages((locale) => (locale.startsWith('de') ? de : undefined));

/** When the user chooses a language. */
export function changeLanguage(locale: string): void {
  document.documentElement.lang = locale;
  messageLocale.set(locale);
}
```

Mounted elements follow `messageLocale`. Until it is set, the provider receives the page's
`<html lang>`. The provider may read signals, so a translation can load later. A message with a value in
it is a function: your language decides the order of the words and the plural. For one element, set its
`messages` property: `overlay.messages = { close: 'Leave' }`. No translations ship with the package. A
page whose `<html lang>` is not English gets one warning in development (SB407) when an English text is
used. [Translating built-in text](https://docs.statebloom.dev/translation/) has the details.

An application ships the English of the elements it imports and no other. In a program that uses
`@statebloom/ui`, take the type from `@statebloom/ui/messages`, which has the groups of both packages.

## Toasts

`toast.success()`, `toast.error()` and `toast.critical()` (from `@statebloom/view/overlays`) raise a
notice that `<sb-toaster>` shows. Mount one `<sb-toaster>` per page.

- **Timing.** A success toast without an action closes after 5 seconds. Set the `duration` attribute or
  property of `<sb-toaster>` to change that for the page, in milliseconds (`duration="10000"`), or to
  `duration="off"` to keep such a toast until the user dismisses it. It can change at any time, so it
  can follow a user setting (WCAG 2.2.1). An `error` toast and a toast
  with an `action` stay until the user dismisses them. The `duration` option of a toast wins over all
  of this and applies to every kind; `persistent: true` (or `toast.critical()`) never has a timer.
  The timer pauses while the pointer or keyboard focus is on the toast, while a touch or pen is on it
  (and for 3 seconds after), and while the page is hidden; after a hide it goes on with the time left.
- **Queue.** One toast shows at a time and the next waits for it, except that one more shows beside a
  toast that has no timer. A toast without an action that says the same as one in the queue (equal
  type, message and options) joins it: it is announced and dismissed once, and `toast.retract()` takes
  the id of either. At most 20 toasts wait, `persistent` ones not counted; then the oldest is dropped.
- **Announcements.** Each toast is spoken once, when it becomes visible, through the live regions of
  `announce()`: an `error` toast assertively, a success politely, with an action's label after the
  message. The toast itself is `role="status"` with `aria-live="off"`; select one by
  `[data-toast-id][data-toast-type]`.
- **Motion.** A toast fades in from the edge the stack is at and out the same way, and the others slide to their
  new place. Under `prefers-reduced-motion: reduce` it only fades. A dismissed toast is gone for the
  queue, the keyboard and the pointer at once; its element fades out for 120ms more, `inert` and without
  `data-toast-id`. It keeps `data-toast-type`, for your styles.
- **Keyboard.** F6 moves focus to the newest toast, and F6 or Escape inside the stack moves it back to
  the element that had focus. Dismissing or actioning a toast that has focus moves focus to the next
  toast, then back to that element (the `main` landmark when it is gone). While a modal dialog is
  open the stack sits inside it, and focus stays in the dialog. Nothing on screen shows the F6 key, so
  list it where your application explains its keyboard shortcuts.
- **Focus not obscured (WCAG 2.4.11).** The stack is fixed to the top of the window. When it would
  hide more than half of the control that shows keyboard focus (`:focus-visible`), it moves to the
  bottom of the window, and stays there until the last toast is gone or it would hide the focused
  control there. In a window so short that it would hide the control at both edges, the stack is also
  limited to half the window's height and scrolls. Your page needs no scroll padding for toasts. A bar
  of your own fixed to the bottom of the window can be under the stack while it is there.

## Tags in JSX

React, Preact and Solid applications in TypeScript import the types of the tags, for their types only:

```ts
import type {} from '@statebloom/view/jsx/react'; // or jsx/preact, jsx/solid
```

The entries cover the default `sb-` tags of this package, with `@statebloom/ui/jsx/*` beside them for
the catalog. For a prefix of your own, see the "Coming from" page of your framework at
<https://docs.statebloom.dev/coming-from-react/>.

## If `sb-*` collides with something else on the page

Every element this package (and `@statebloom/ui`) registers shares one tag prefix, resolved through
`tag('localName')`, default `sb` (`sb-toaster`, `sb-select`, `sb-checkbox`, …). Nothing else on a
typical page uses `sb-*`, but if your page already has a same-named custom element (its own design
system, a vendored widget, another copy of this library at a different version) that is a **tag
collision**, and the fix is one call, made **before** anything in this package registers an element:

```ts
import { setTagPrefix } from '@statebloom/view';

setTagPrefix('my-prefix'); // before any defineX() call
```

With a prefix configured, every `defineX()` of this package and `@statebloom/ui` called with no
argument registers under it, resolved **when `defineX()` runs**: the single-tag factories
(`defineCombobox()` → `my-prefix-combobox`, `defineSlider()`, …) and the compound ones
(`defineSelect()`, `defineAccordion()`, `defineRadioGroup()`, `defineToggleGroup()` → every part under
`my-prefix-…`), plus the elements `openDialog()`, `openDrawer()` and the element factories render. An argument you pass (`defineCombobox('sb-combobox')`,
`defineSelect('sb')`) always wins. The exported `*_DEFAULT_TAG` constants (`COMBOBOX_DEFAULT_TAG`,
…) stay the literal `sb-*` names: they document the **default-prefix** tag and are not re-read when
a prefix is configured; use `tag('combobox')` when you need the live name. Likewise every element of
this package and `@statebloom/ui` declares its default `sb-*` tag on `HTMLElementTagNameMap`, so
`document.createElement('sb-select')` and `querySelector('sb-select')` return `SelectElement`; under
another prefix, declare your tags yourself.
`@statebloom/devtools` registers its inspector, render HUD and time-travel panel inside
`installStatebloomDevtools()` under the prefix in force **at that call**, so a static import followed
by `setTagPrefix()` is safe; importing the package registers nothing.

**What a collision looks like** if you do not do this (per `defineElement`'s default `onCollision`,
`define-element.ts`):

- **In dev and test, it throws.** A same-name collision between two different constructors is
  always a real bug, so the fail-loud default surfaces it immediately rather than letting one
  silently shadow the other.
- **In production, it warns and keeps the first registration**: `console.warn`, no thrown error,
  so a collision never crashes a production render. The second registration's constructor never
  backs that tag either way; the warning is easy to miss in a log.

`setTagPrefix` is process-/module-wide (there is no per-application-instance prefix; see
[DESIGN.md](./DESIGN.md), `define-element.ts`, for the multi-version reasoning), so call it once, early,
at your app's own bootstrap. Do not call it per component. Full mechanism and the collision-safety contract:
[Custom-element registration safety](https://docs.statebloom.dev/diagnostics/#custom-element-registration-safety)
and [ADR-0006 §2](../../adrs/0006-reactive-controller-protocol-scoped-registry.md).

## Using StateBloom with a coding agent

`@statebloom/view` is not published to any registry (the same "not yet published" caveat as the
site's Getting Started page), so none of this works from a registry install. Once it is installed,
the package carries an authoring guide for coding agents at
`node_modules/@statebloom/view/AGENT_GUIDE.md`. It matches the installed version and covers the
authoring rules TypeScript does not catch. Add this line to your own `AGENTS.md` or `CLAUDE.md`:

```text
Before writing StateBloom code, read node_modules/@statebloom/view/AGENT_GUIDE.md.
```

The package also ships a StateBloom skill in the [Agent Skills](https://agentskills.io/) format, at
`node_modules/@statebloom/view/skills/statebloom/SKILL.md`. It gives an agent a reading order, a
planning step, a table of what the framework already handles (need, guide, example, export) and a
closing checklist with one line per diagnostic. To install it, copy the `skills/statebloom`
directory into the skills directory your agent reads, for example `.agents/skills/statebloom`.

Projects created with `create-statebloom` already carry these rules in their root `AGENTS.md`, and
the skill at `.agents/skills/statebloom/SKILL.md`. For Claude Code they also carry a `CLAUDE.md` that
imports `AGENTS.md`, and a copy of the skill at `.claude/skills/statebloom/SKILL.md`.

### JSON output of `statebloom-help`

`npx --no -- statebloom-help --json <code|export>` and `--json --list` print one JSON document on stdout. The exit
status is the same as without `--json`: 0 for a match, 1 for none, 2 for a usage error.

- `match`: `exact` when a code or an export has that name, `removed` when a release removed or renamed it,
  `description` when exports only mention the word, `list` for `--list`, and `none`.
- `diagnostics`: `code`, `title`, `rewrite` and `url`.
- `exports`: `name`, `kind`, `importPath`, `signature`, `summary`, `docs` and, for a package with a core and
  advanced entries, `level`. A name on two entries has two records. A search of the descriptions gives at most
  five, and `omitted` says how many more there are.
- `removed`: for a removed name its `importPath`, the first `version` without it, the `migration` sentence of the
  changelog and the `replacement`, whose full record is in `exports`.
- `suggestions`: up to five close names when nothing matched.
- `query`: what was asked. `version`: `1`. It changes when a field is removed or changes its meaning.

Whether the guide changes what an agent writes is measured on demand, per rule, with and without
the guide in context, by the project's agent-guide evals.

## Maturity

Pre-publish. Package name `@statebloom/view`, version `0.1.0`, `private: true`: it is not published to
any registry. The package is covered by automated unit and a11y test
suites (`pnpm -C packages/view run test`), including a11y-specific
suites (`roving-tabindex-controller.a11y.test.ts`, `virtual-list.a11y.test.ts`), and latency-budget
contract tests, but there is no external adopter and the API has not been through a public
breaking-change cycle. The `sb` default tag prefix (`define-element.ts`'s `DEFAULT_TAG_PREFIX`)
and the demonstration `sb-hello-counter` element are the places the StateBloom brand appears in
_runtime behavior_.

## What this package does _not_ do

- No data layer, no store, no sync client, no intent machine: that is `@statebloom/store`.
- No boundary-contract type definitions of its own: it consumes `@statebloom/boundaries`'s (`ProjectionDelta`,
  `ProjectionSource`) as types only.
- No app-specific components, controllers, or business logic: the consuming application owns domain
  views and app components; this package only supplies the primitives they are built from.
- No shadow DOM / encapsulation by default (the v0.1 headless verdict, ADR-0006 §2). A component of your
  own can opt in with `/shadow`. One element of this package has a
  shadow root, `<sb-select-trigger>`, to show the selected label and leave your text alone; scoped registries are an explicit future opt-in tier that this package does not ship.
- No general-purpose data-grid row model: `applyTableQuery` is deliberately minimal and stops short
  of column resize/reorder, grouping/aggregation, cell selection/spanning, and any server-side
  row-model contract. Compose a row model instead; see "Beyond `applyTableQuery`" above.
