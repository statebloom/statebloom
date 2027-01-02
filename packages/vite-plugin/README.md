# @statebloom/vite-plugin

`@statebloom/vite-plugin` is the Vite plugin that hot-reloads StateBloom views without losing state. On request it
also [removes the whitespace between the parts of a table](#whitespace-in-tables) from your templates.

The Vite plugin behind state-preserving, custom-element-aware HMR for `defineView` components,
shipped as a versioned, installable package.
Editing a `defineView` component's template, event handlers, controllers, or state-derivation logic
updates it **in place** in the dev server — no full page reload, no lost app state. A change to its
declared `props` or `properties` names, a prop's default, attribute or reflect flag, its declared
`events` or their dispatch options, or its `cssStates` names falls back to a full reload, because
these are fixed when the element is defined. An error thrown while swapping also reloads, and so
does an edit to a module that [exports module-scope state](#components-that-export-module-scope-state).

`create-statebloom`'s scaffold wires this in by default; this README's "Installing in an existing Vite
app" section below is for adding it to a Vite project that wasn't scaffolded with `create-statebloom`.

## Why no `@statebloom/view` dependency

This package's own code never imports `@statebloom/view`. `import.meta.hot.accept` is per-module and
must live in the **consumer's** module (the one calling `defineView`), never inside
`@statebloom/view` itself — so the plugin's `transform` hook injects two lines of code that
**reference** `@statebloom/view/dev`'s exports (`installDefineViewHmr`, `acceptDefineViewHmr`)
as string literals into the consumer's own module source, rather than importing them here. That
string-literal indirection is exactly why version drift between this plugin and the installed
`@statebloom/view` needs an active compatibility check — see "Protocol compatibility" below.

## Installing in an existing Vite app

```bash
npm install --save-dev @statebloom/vite-plugin
```

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { statebloom } from '@statebloom/vite-plugin';

export default defineConfig({
  plugins: [statebloom()],
});
```

That's the whole integration; nothing else has to be configured. Hot reloading is `apply: 'serve'`, so it only
runs in the dev server; `vite build` includes none of it (see "Production safety" below). It
transforms every module under a `src/` directory whose source calls `defineView(` (or
`defineView<State>(`); a workspace dependency's `dist/` output is left alone, also when the
project itself sits below a directory named `src`. Nothing else needs to change in
how components are authored.

### Where the HMR boundary is

Vite only treats a module as an HMR boundary when it sees a literal `import.meta.hot.accept(` call, so
the plugin appends exactly that call (plus the runtime's reload fallback) to a module that calls
`defineView(` at **top level** — re-evaluating it re-runs `defineView`, which hot-swaps in place.

A module that calls `defineView(` only **inside a function** (a factory such as
`export function defineCounter() { return defineView(...) }`) gets the install hook but no accept
footer: re-evaluating it would redefine the factory without calling it. The update then propagates to
the importer that calls the factory, and that importer must accept it:

```ts
import { defineCounter } from './counter';
defineCounter();
if (import.meta.hot) {
  import.meta.hot.accept('./counter', (mod) => mod?.defineCounter());
}
```

The scaffold avoids this: every component is a top-level `const X = defineView({ tag: … })`, so
each module accepts its own updates. Prefer that shape; a factory needs the importer wiring above,
and without an accepting importer, editing a factory module falls back to a full page reload.

### Components that export module-scope state

An edit re-evaluates the module, so a signal, store or other object it creates at module scope is a
new instance afterwards, while an importer that was not re-evaluated still holds the old one. When a
module with a top-level `defineView(` also exports such state, the plugin therefore reloads the page
on every edit that would re-evaluate it, and the dev server logs which exports caused it:

```ts
export const count = signal(0); // module-scope state: editing this module reloads the page
export const Counter = defineView({ tag: 'my-counter' /* … */ });
```

To keep in-place updates, move the shared state to its own module and import it from the component.

These exports count as state: anything created when the module runs (`signal(0)`, `new Map()`, a
call, an object or array literal), a `let` or `var`, and a function or class that uses one of those,
exported or not. These do not, and stay hot: the class `defineView` returns, strings and numbers such
as a tag constant, other functions and classes, and re-exports of another module's state. State the
module keeps to itself does not reload the page either, but an edit creates it anew.

## Whitespace in tables

The indentation between two rows or cells becomes a text node in every row. It never shows, but the browser has to
create it, keep it and remove it. `stripTableWhitespace` takes it out of the `html` templates, in the dev server and in
a build:

```ts
plugins: [statebloom({ stripTableWhitespace: true })],
```

A new project has the option on. Without it, it is off.

- **What is removed:** whitespace between the parts of a table, which are its rows, cells, sections, columns and caption.
  The sides of a `${value}` or a comment next to such a tag count too, and so do the start and the end of a template
  that begins or ends with one.
- **What stays:** everything else, such as the whitespace inside a cell, between two elements or custom elements, and in
  `<pre>` and `<textarea>`. It can show, and a build cannot see the CSS that decides, such as `white-space: pre-wrap`.
- **Where:** modules under `src/` that import `html` from `@statebloom/view`. Templates of installed packages stay as
  they are, and so does a template that contains a backslash.

Leave the option off when your CSS gives a part of a table another `display`, as some layouts for small screens do with
`td { display: inline-block }`. The space between the cells then shows, and the option would remove it. The selector
`:empty` also begins to match a `<tbody>` or `<tr>` that held only whitespace.

## The snapshot of a running page

The dev server answers `GET /__statebloom/snapshot` with what `devSnapshot()` of `@statebloom/view/dev` returns in a page
that is open in a browser: the renders with their causes, the signal graph and the intent logs
([fields](https://docs.statebloom.dev/agent-tools/#snapshot)). The `dev_snapshot` tool of `@statebloom/mcp` reads it.

It answers this computer only: with `vite --host`, a request from another address gets a 403. So does one that reaches a
dev server in a container through a published port, since its peer is the container network's address. Ask from inside
the container there. A proxy or a tunnel that runs on this computer passes its requests on as local ones.

```bash
curl "http://localhost:5173/__statebloom/snapshot?signal=count"
```

```json
{ "page": "/", "snapshot": { "version": 1, "renders": [], "signals": [], "stores": [] } }
```

`signal` is optional and works as in `devSnapshot({ signal })`. With several pages open, the first that answers counts, and
`page` is its path. Without one, the answer is a 504 with an `error` after three seconds. The renders are measured in a
page that calls `installStatebloomDevtools()` or `installRuntimeProfiler()`. The snapshot has no value of a signal, and
the intent log is redacted as in the inspector. A production build has neither the endpoint nor the code in the page.

## Protocol compatibility

`installDefineViewHmr`/`acceptDefineViewHmr` are a `@statebloom/view/dev` implementation
detail this plugin's injected code assumes exists with a specific shape. Two independent signals
guard against a version mismatch:

1. **`package.json`'s `peerDependencies["@statebloom/view"]`** — the passive, versioned signal most
   package managers surface as an install-time warning on a mismatch. It is the one place the
   compatible range is written down.
2. **An active runtime check.** `statebloom()`'s `configResolved` hook resolves the
   consuming project's actually-installed `@statebloom/view` (walking `node_modules` from the Vite
   project root, the same way Node's own module resolution would) and checks its version against that
   same range, read from this package's own `package.json` at run time. The range may be `^x.y.z`,
   `~x.y.z` or `x.y.z`; a prerelease runtime such as `0.2.0-next.1` is compatible only when the range
   itself names a prerelease of the same release, as with npm's own peer check. A missing or
   incompatible install throws a named, actionable error into Vite's own
   dev-server startup error surface — **before** any module transform runs, so it never waits for the
   first hot edit inside your own component code.

This is a narrow version-range check scoped to what this one plugin needs, and it implements no
general plugin/runtime negotiation protocol.

## Production safety

This section is about hot reloading. `stripTableWhitespace` runs in a build too and adds no code to it.

`apply: 'serve'` means Vite only invokes the hot-reload plugin's `transform` hook in the dev server — a
production `vite build` never calls it, so the built output contains no `import.meta.hot` and no
install-hook call. This is asserted directly
(the `statebloom:define-view-hmr` plugin that `statebloom()` returns has `apply === 'serve'`, tested in
`src/vite-statebloom-hmr.test.ts`) and proven end-to-end by `scripts/check-create-statebloom-smoke.mjs`, which
greps a real scaffolded project's production build output for the plugin's injection marker and
asserts zero matches.

The runtime half does not depend on this plugin. `@statebloom/view` reaches its swap steps and the
mutable-registration escape hatch (the writer that repoints a definition) only through a binding
assigned in a bare `process.env.NODE_ENV !== 'production'` branch, so any production build drops
them whether or not the plugin ran. `define-view-hmr.prod-bundle.node.test.ts` in that package asserts
this for esbuild and Vite production builds.

## What this package does not own

The actual compatible-swap / incompatible-fallback / syntax-recovery **semantics** — what happens
when a hot update reaches `@statebloom/view` — are `applyDefineViewHmrUpdate`'s contract in
`packages/view/src/define-view-hmr.ts`, fully covered by that package's own
`define-view-hmr.test.ts`. This package's own tests cover only what is its own: the
string-transform correctness (which modules get wrapped, injection ordering, idempotency, multiple
modules in one project), the protocol-compatibility check above, and a real Vite module-graph/HMR
run (`src/vite-hmr-boundary.test.ts`) proving an edit sends an `update` rather than a `full-reload`.
The browser-level proof lives in `scripts/check-create-statebloom-smoke.mjs`'s `hmr-browser` step: in a
scaffolded project, editing `src/hello-counter.ts`'s template in a headless browser must produce a
Vite `update` (no `full-reload`), the edited markup, and the count kept from before the edit.

## Testing this package

```bash
cd packages/vite-plugin
pnpm run build   # tsc — also type-checks the test files (this package's own build is plain tsc, not tsc -b)
pnpm run test    # vitest
```

`scripts/check-create-statebloom-smoke.mjs` additionally packs this package with `pnpm pack` and installs it
into a scaffolded project with pnpm's strict layout, as an external consumer would (see that
script's own header comment) — the proof that the plugin works outside the monorepo.
