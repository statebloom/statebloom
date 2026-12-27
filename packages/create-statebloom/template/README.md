# StateBloom app

A minimal [StateBloom](https://github.com/statebloom/statebloom) app: no virtual DOM, no framework
— two idioms to learn, `defineView` for components and `createLocalStore` for local-first,
signals-reactive data. This scaffold puts both to work in a few files.

## Run it

```bash
npm install
npm run dev
```

This README writes `npm`; with pnpm, Yarn or Bun use that tool's own commands (`pnpm install`,
`pnpm dev`, and so on). The scaffold printed the right ones for the tool you created it with. The
project needs Node.js `^22.18 || ^24 || >=26` and a browser at the StateBloom support floor (Baseline
widely available; see `@statebloom/view`'s README).

Use Yarn with `nodeLinker: node-modules` and leave Yarn's Plug'n'Play default off: the lint step's `sgconfig.yml` and the editor's TypeScript setup read `node_modules` directly.

With pnpm, `pnpm-workspace.yaml` also sets a release-age cooldown: `minimumReleaseAge: 10080` stops
an install from picking a version published less than 7 days ago, and strict mode fails the install
instead of quietly allowing it. It exempts the `@statebloom/*` packages, so a project can install
a StateBloom release the day it is published; every other dependency keeps the cooldown. npm, Yarn
and Bun do not read this file.

Open the printed local URL — you'll see a click counter (`src/hello-counter.ts`), a small todo
readout (`src/todo-store.ts`) and an inline rename control (`src/rename-title.ts`), all mounted by
`src/app.ts` and all live/interactive.

The same three concepts below do all the work, in this order.

## 1. `signal(0)` — a reactive cell

`src/hello-counter.ts` starts with `signal(0)`: a push-pull reactive cell. Reading it inside a
template subscribes that template to it; calling `.set(...)` (or `count.set(count() + 1)`, as
below) schedules a re-render of anything that read it. No virtual DOM diff — the signal graph
tracks exactly what depends on what.

```ts
state: () => ({ count: signal(0) }),
```

## 2. `` html`...` `` — the templating primitive

The tagged-template primitive. It's `lit-html` under the hood, but that's an implementation
detail — `@statebloom/view` re-exports `html` (along with `svg`/`render`/`nothing`) so a consumer
never imports `lit-html` directly, and the dependency stays swappable behind the package boundary.

```ts
template: ({ count }) => html`
  <button type="button" @click=${() => count.set(count() + 1)}>count is ${count()}</button>
`,
```

## 3. `defineView({ tag, state, template })` — the component factory

One call generates the custom-element class, its render effect, and its external "props" input
channel — collapsing what would otherwise be a three-piece split (element class + controller +
configuration setter) into one:

```ts
export const HelloCounter = defineView({
  tag: HELLO_COUNTER_TAG,
  state: () => ({ count: signal(0) }),
  template: ({ count }) => html`
    <button type="button" @click=${() => count.set(count() + 1)}>count is ${count()}</button>
  `,
});
```

Keep each `defineView` call at the top level of its module, as `const X = defineView({ tag: … })`.
Importing the module registers the `<sb-hello-counter>` element, once: a second `defineView` call
for the same tag builds a different class and is a registration collision (SB102). `src/app.ts`
imports `./hello-counter`, then `<sb-hello-counter></sb-hello-counter>` in `index.html` works like
any other HTML element. A top-level call also keeps the class's type: `HelloCounter` is the real
generated class, so `ElementOf<typeof HelloCounter>` carries the props and events you declare (see
"Declaring your elements" below), which a function typed as returning `CustomElementConstructor`
would lose. And it is what lets `@statebloom/vite-hmr` hot-reload the module on its own (see "Hot
reloading" below). See `src/hello-counter.ts` for the full file and `src/hello-counter.test.ts` for
the behavior it's tested against.

> **Forgot to register a component?** A component registers only when a module that calls
> `defineView` is imported, so a missing import (or a typo'd tag) doesn't error — the `<sb-…>`
> element just renders as an empty box. To make
> that mistake discoverable, `src/app.ts` installs a **dev-only** check that prints one console
> warning per unregistered `sb-*` element it finds in the DOM: _"&lt;sb-todo-view&gt; is in
> the DOM but no custom element is registered for it — did you forget to call its defineX()/pass a
> tag?"_. It's gated behind `import.meta.env.DEV` (`installUnregisteredElementCheck()` from
> `@statebloom/view`), so it tree-shakes out of your production build.

## The `createLocalStore` round-trip

`src/todo-store.ts` shows StateBloom's other half: an in-memory, append-only intent log with no
sync/Postgres/worker required — "time-travel your todo app in ~20 lines". `signalFactory` is a
required option: passing `@statebloom/view`'s `signal` makes every projection signals-reactive, so a
`computed` over `store.project(id)` re-runs on every `update`, with no manual subscription wiring.
(`plainSignalFactory` from `@statebloom/local-first` is for a store read only through `subscribe()`.)

```ts
const store = createLocalStore<Todo>({ signalFactory: signal });
const todo = asEntityId('todo-write-docs');

store.update(todo, { title: 'Write the docs', done: false }); // create (one line, auto id/ts)
store.update(todo, { title: 'Write the docs', done: true }); // mark done (latest intent wins)

const title = computed(() => store.project(todo)?.value.title ?? '(none)');
const done = computed(() => store.project(todo)?.value.done ?? false);
```

`src/app.ts` wires this into a second `defineView` component, `<sb-todo-view>`, whose
`state()` factory is `() => createTodoStore()` and whose `template()` reads `title()`/`done()` —
the same subscribe-on-read behavior as the counter's `count()` above, just sourced from a store
round-trip instead of a bare signal. See `src/todo-store.test.ts` for the behavior it's tested
against, including time-travel (`store.projectionAt(todo, step)`) over the same intent log and a
conflict: `store.resolve` answers the writes as a server would, and the refused write is listed by
`listConflicts(store.log)`. `src/app.test.ts` checks that `<sb-todo-view>` renders the store. The
[Local-first data guide](https://docs.statebloom.dev/local-first-data/) walks through these files
and says where a server plugs in.

## Keyboard, focus and an accessibility test

`src/rename-title.ts` is a component built to be used without a mouse. Tab to **Rename** and press
Enter: the title becomes a labelled field and focus moves into it. Enter saves, Escape cancels, and
either way focus goes back to **Rename** instead of falling to the top of the page. The saved title
is also announced to screen readers through `announce()`, the shared live region from
`@statebloom/view`. It uses native elements (`<button>`, `<form>`, `<label>`) and no ARIA, because
the native elements already have the roles and keyboard behavior it needs.

`src/rename-title.a11y.test.ts` tests it the way a keyboard user uses it, with
`@testing-library/user-event` (`user.tab()`, `user.keyboard('{Enter}')`), asserts where focus is
after every step, and runs an `axe-core` scan of both states. Give any component that handles keys,
moves focus, sets ARIA, shows or hides content, or announces its own `<name>.a11y.test.ts` like
this one. happy-dom has no layout, so color contrast, reflow and target size still need a browser.
The StateBloom docs page "Accessible components" covers each rule and when a test is required.

## No-build CDN snippet

This scaffold's default path (`npm install && npm run dev`) runs through Vite. StateBloom's custom
elements need none of that to work — `no-build.html`, next to this README, is a single
hand-authored HTML file with no TypeScript and no build step: an [import
map](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap)
pointing `@statebloom/view/view` at `https://esm.sh/@statebloom/view@0.1.0/view?dev`, and an inline `<script
type="module">` registering the same click counter as
`src/hello-counter.ts` above, verbatim in behavior.

To try it, serve the file with any plain static file server — for example:

```bash
npx serve .
```

then open the printed URL's `/no-build.html`. Do **not** use `npm run dev` for this file: Vite's
dev server applies its own module-resolution/transform pipeline, which is exactly the kind of
build-time processing this file exists to demonstrate the absence of.

**Verification method and CDN blocker.** `no-build.html` is verified
against the real built `@statebloom/view` output (never a hand-copied fixture) via a local static
server: `packages/view/dist/` is built and served locally, a Playwright-driven headless
browser loads a copy of this file with its import map pointed at that local server, and asserts
the counter both renders its initial count and increments on click (`pnpm run check:create-statebloom-nobuild`, which runs
`scripts/create-statebloom-nobuild-check.mjs`, in the StateBloom repository). What this verification
does not and cannot cover: whether `https://esm.sh/@statebloom/view@0.1.0/view?dev` itself resolves —
that URL only exists once `@statebloom/view` is published to a public registry esm.sh can fetch
from. Live CDN resolution of the shipped snippet is blocked on that publish step.

**Remove `?dev` for production.** The `?dev` in the esm.sh URL asks for the
[development build](https://esm.sh/#development-build), so StateBloom's diagnostics run on this
page. Without it esm.sh serves a production build, with `process.env.NODE_ENV` replaced by
`"production"` and the diagnostics off. A copy of `dist` you host yourself, loaded without a bundler,
is not replaced and runs in the development posture.

**Prototyping only.** The CDN form is for prototyping. The page runs whatever esm.sh serves for
those URLs, esm.sh resolves the transitive imports at request time, and the import map has no
`integrity` check. A production page installs the packages and bundles or self-hosts them.

## Hot reloading (dev) — what is and isn't state-preserving

`npm run dev` enables **state-preserving hot module replacement** for `defineView` components by
default (the `statebloomDefineViewHmr()` plugin, wired into `vite.config.ts` from the versioned
`@statebloom/vite-hmr` package — see that package's own README for the implementation and the install
path for adding it to an existing, non-scaffolded Vite app). Edit a component and save, and it
updates **in place** — the counter keeps its count, no full page reload, no lost app state. This is
dev-only: `npm run build` (production) includes none of the HMR machinery.

How it reaches the page: a module that calls `defineView(` at top level accepts its own updates.
Every component in the scaffold is a top-level `const X = defineView({ tag: … })`, so each module
accepts itself and a new component needs no registration or accept-list edit beyond being imported.
A `defineView` call inside a function (a factory such as `defineX(tag)`) gets no accept: its
updates then need an importer that accepts them and re-calls the factory, or they fall back to a
full reload. This exact scaffold
is checked in a browser by StateBloom's release smoke test (`scripts/create-statebloom-smoke.mjs` in
the StateBloom repository): with the dev server running in headless Chromium, the counter is clicked
to 2, `src/hello-counter.ts`'s template text is edited on disk, and the test requires a Vite `update`
(no `full-reload`, no page load), the edited text on screen with the count still 2, and the next click
counting on from it. The other bullets below (state derivation, props, the full-reload fallbacks)
are covered by `@statebloom/view`'s and `@statebloom/vite-hmr`'s own tests; that browser check does
not cover them.

Because a defined custom-element constructor can't be replaced, HMR swaps the _implementation behind
the stable element_ rather than re-registering the tag. That makes the state-preservation contract
precise:

**Preserved in place** (the edit hot-swaps, state kept):

- The `template` — markup, `@event=` handlers, styles, interpolated values.
- The `state()` derivation logic and the controllers it attaches (old ones are torn down, fresh ones
  bound — no leaks). Every state signal whose **name is unchanged** keeps its live value.
- Prop / attribute (`props`) and rich property (`properties`) **values** on each live element.

**Not preserved — falls back to a full page reload:**

- Changing a component's declared **`props` or `properties` keys** (adding, removing, or renaming an
  input). A live element's property accessors and observed attributes are fixed when it was created,
  so they can't change in place — the plugin does a clean full reload instead.
- Editing a component module that also **exports state created at module scope**, such as
  `export const count = signal(0)`. The edit would give the component a new signal while other modules
  keep the old one. Put shared state in its own module (as `src/todo-store.ts` does) to keep the
  component's edits hot. Exported tag constants and the component itself do not cause a reload.

**Reset (but the rest of the component is preserved):**

- Adding, removing, or renaming a **`state` field**: unchanged fields keep their values; the
  added/removed field takes its fresh initial value. (This mirrors React Fast Refresh's behavior when
  a component's state shape changes.)

Editing a component while it is disconnected from the page, or changing `schedule`/`devtools` options,
also falls back to a reload. A runtime error in an edited component recovers to a full reload rather
than leaving the page in a broken state.

## Check the whole project: `npm run verify`

`npm run verify` runs `statebloom-verify` from `@statebloom/testing`. It checks the project in this
order and stops at the first step that finds a problem: `tsc`, template diagnostics
(`lit-analyzer`), lint (`oxlint` and the StateBloom ast-grep rules), a boot of `index.html` in
happy-dom, then accessibility (an axe scan of the booted page and every `*.a11y.test.ts`). The boot
fails on an error thrown while the app starts, on `console.error`, on any coded diagnostic such as
`[SB203]`, and on a custom element in the page that nothing registered. Each problem is printed with
its fix; a coded one also carries the rewrite `npx --no statebloom-help <code>` prints. The report ends
with what it could not check, such as colour contrast, which needs a layout engine. That list always
includes accessibility checks to do by hand, each with how: keyboard operation, focus order, content
that opens on interaction, other routes and views, and the wording of alt text and accessible names.
An `ok` does not cover them.

`npm run verify -- --browser` adds a last step that loads the dev server in Chromium through
Playwright, with the same console checks and an axe scan that includes contrast. Install it first:
`npm install -D @playwright/test` and `npx --no playwright install chromium`.

## Editor setup and template diagnostics

TypeScript checks your `.ts` code but never looks inside an `` html`...` `` template, so a typo'd
attribute, a misspelled event or a wrong-typed binding in markup compiles without complaint. This
scaffold adds template diagnostics for that gap:
[`lit-analyzer`](https://github.com/runem/lit-analyzer) for the command line and CI, and
`ts-lit-plugin` for your editor. Both read one configuration, the `ts-lit-plugin` entry in
`tsconfig.json`, so the editor and CI report the same findings.

**CI and the command line.** `npm run lint` runs `oxlint`, then `lit-analyzer src`, then
`ast-grep scan src`, and exits non-zero on any template error or StateBloom lint error.

**The StateBloom lint rules.** The last step runs the [ast-grep](https://ast-grep.github.io/) rules
from `statebloom-lint-preset` (`sgconfig.yml` points at them; the `@ast-grep/cli` dev dependency
provides the binary). They catch mistakes that otherwise show only in the browser, or not at all:

- `${count}` instead of `${count()}` in a template (SB201, error),
- a React-style `key=` instead of `keyedRepeat` (SB202, error),
- a `setInterval` that polls a signal instead of an `effect()` (SB204, warning),
- a hand-built dialog, menu, popover or tooltip instead of the library one (SB403, warning),
- `as any` on data read from a store (SB501, error),
- an exported `mount*` function that composes no `MountHost`, in a file that imports `MountHost` or
  `ReactiveController` from `@statebloom/view` (SB106, error); other files are not checked,
- a bare `customElements.define('x-tag', …)` instead of `defineElement` (error),
- a `@click` on an element a keyboard cannot reach: not a `<button>`, `<a href>` or other native control,
  and with no `role`, `tabindex` or key handler in the tag (warning),
- a value in an `on*` attribute such as `onclick=${save}`, where `@click` was meant (SB210, error),
- markup bound to `.innerHTML`, `srcdoc` or the like without `trustedHtml()` (SB211, error),
- a bound `<script>` address without `trustedUrl()` (SB212, error),
- an import of lit-html's `unsafeHTML`, `unsafeSVG`, `unsafeMathML` or `unsafeStatic` (SB213, error).

Each message names the fix and links the StateBloom docs page that explains it. An error fails
the scan; a warning is advice. To keep a line a rule flags on purpose, put
`// ast-grep-ignore: <rule-id>` on the line above it. With pnpm, `pnpm-workspace.yaml` allows
`@ast-grep/cli`'s install script, which pnpm 11 otherwise refuses.

**VS Code.** Open the project and accept the prompt to use the workspace TypeScript version (or run
_TypeScript: Select TypeScript Version_ → _Use Workspace Version_). `.vscode/settings.json` points VS
Code at `node_modules/typescript`, and the plugin loads into that TypeScript server only. Template
errors then appear inline as you type, marked `lit-plugin(<rule>)`.

**Other editors.** Any editor that runs the project's own TypeScript server (`node_modules/typescript`)
loads the plugin from `tsconfig.json` with no further setup. JetBrains IDEs also complete
StateBloom's own elements from the `web-types.json` the packages ship.

**Why TypeScript 6.** This scaffold pins `typescript` to `^6` and does not use 7. The TypeScript 7 package has no
classic compiler API and no `tsserver`, and both tools need them: `lit-analyzer` loads `typescript`
when it starts, and `ts-lit-plugin` runs inside the TypeScript server. Move to 7 once both support it.

### What each layer catches

| Layer                                                    | Catches                                                                                                                                                                                                                                      | Does not catch                                                                                       |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| TypeScript (`npm run typecheck`)                         | Your `.ts` code, including `defineView`'s `props`, `properties`, `events` and `state()` types, and `host.emit()` details checked against the declared event                                                                                  | Anything inside an `` html`...` `` template                                                          |
| Template diagnostics (`npm run lint`, the editor plugin) | Inside templates: unknown tags (a typo, or an element nothing declares), a tag whose declaring module the template's file does not import, unknown attributes, properties and events, and values bound to a property of an incompatible type | Values that only exist at runtime; the `detail` type of a custom event (only its name is checked)    |
| Runtime checks (in the browser)                          | `defineView` definition errors (two inputs sharing a name or attribute), attribute values that cannot be parsed, `host.emit()` of an undeclared event, and — dev only — a `<sb-…>` element in the page that nothing registered               | Mistakes on code paths that never run                                                                |
| StateBloom lint rules (`npm run lint`, ast-grep)         | The mistakes listed above, before the code runs                                                                                                                                                                                              | A signal the rule cannot trace to its `signal()`/`computed()` declaration; anything that needs types |

The runtime checks throw during development; in a production build the attribute and `emit` checks
log a warning instead and keep the page running.

### Declaring your elements

A `defineView` element has no class the tools can see, so each one needs one declaration on
`HTMLElementTagNameMap` — otherwise a template that uses it reports an unknown tag.
`src/hello-counter.ts`, `src/rename-title.ts` and `src/app.ts` each carry one for their element. Put the declaration in the
module that calls `defineView`: a template using the tag then has to import that module, which is
what lets `no-missing-import` catch a template whose element is never registered on its code path.

An element with no inputs or events maps to `HTMLElement`. One with `props`, `properties` or
`events` maps to the type `defineView` generates, `ElementOf<typeof View>`: it carries the declared
inputs as typed properties and types each declared event's `detail` in `addEventListener`. Name it
with an interface when the element has events, so it can carry one `@fires` tag per event for the
template tools:

```ts
import { defineView, eventType, html, type ElementOf } from '@statebloom/view';

const ColorField = defineView({
  tag: 'my-color-field',
  props: { value: '' },
  events: { 'value-change': eventType<{ value: string }>() },
  state: () => ({}),
  template: (_state, { value }) => html`<label>Color <input .value=${value()} /></label>`,
});

/**
 * @fires {CustomEvent<{ value: string }>} value-change - The user committed a new value.
 */
export interface ColorFieldElement extends ElementOf<typeof ColorField> {}

declare global {
  interface HTMLElementTagNameMap {
    'my-color-field': ColorFieldElement;
  }
}
```

A parent template binding `.value=${…}` is then type-checked against `string`, and
`@value-change=${…}` is accepted while `@value-chnage=${…}` is reported. The members come from the
definition, so there is no second copy of them to keep in step; only the `@fires` tags are written by
hand, so update them when you change the element's events.

Two caveats. The declaration records one tag: if you change the `tag` in the `defineView` call,
change the key here to match. Elements from `@statebloom/view` and
`@statebloom/ui` already declare their default `sb-*` tags (`sb-input`, `sb-select`, …), so they need
nothing from you; if you register them under another prefix (`configureTagPrefix`) or tag, declare
those tags yourself.

## Where to next

- `src/hello-counter.ts` / `src/hello-counter.test.ts` — the counter and its test.
- `src/todo-store.ts` / `src/todo-store.test.ts` — the store and its test.
- `src/app.test.ts` — checks that `<sb-todo-view>` in `src/app.ts` renders the store.
- `src/rename-title.ts` / `src/rename-title.a11y.test.ts` — the keyboard-and-focus example and its
  accessibility test.
- `src/app.ts` — mounts all three into `index.html` and adds the skip link that moves focus to
  `<main id="main-content" tabindex="-1">`.
- `no-build.html` — the no-build CDN snippet described above.
