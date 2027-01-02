# StateBloom app

A minimal [StateBloom](https://github.com/statebloom/statebloom) app: no virtual DOM, no framework
— two idioms to learn, `defineView` for components and `createLocalStore` for data,
signals-reactive data. This scaffold puts both to work in a few files. It is the project
`create-statebloom` writes with `--minimal`; without that option you get a small styled application.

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

`npm run build` writes the production files to `dist/`, and `npm run preview` serves them.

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
options setter) into one:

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
would lose. And it is what lets `@statebloom/vite-plugin` hot-reload the module on its own (see "Hot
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
(`plainSignalFactory` from `@statebloom/store` is for a store read only through `subscribe()`.)

```ts
const store = createLocalStore<Todo>({ signalFactory: signal });
const todo = asEntityId('todo-write-docs');

const create = store.update(todo, { title: 'Write the docs', done: false }); // auto id/ts
// There is no server here, so the app answers its own writes, or each one stays in the log for good.
store.applyServerResult(create, { kind: 'ack', serverRevision: 1, rebaseSiblings: true });

const title = computed(() => store.project(todo)?.value.title ?? '(none)');
const done = computed(() => store.project(todo)?.value.done ?? false);
```

`src/app.ts` wires this into a second `defineView` component, `<sb-todo-view>`, whose
`state()` factory is `() => createTodoStore()` and whose `template()` reads `title()`/`done()` —
the same subscribe-on-read behavior as the counter's `count()` above, just sourced from a store
round-trip instead of a bare signal. See `src/todo-store.test.ts` for the behavior it's tested
against, including time-travel (`store.projectionAt(todo, step)`) over the same history and a
conflict: `store.applyServerResult` answers a write as a server would, and the refused write is listed by
`listConflicts(store.log)`. Its last test scripts the answers of a server with `scriptedSubmitPort`
from `@statebloom/testing` and waits for them with `storeSettled`. `src/app.test.ts` checks that `<sb-todo-view>` renders the store. The
[Data store guide](https://docs.statebloom.dev/data-store/) walks through these files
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

## When scripts do not run

The app renders in the browser, so `index.html` says what happened when it cannot. With JavaScript
off, a `<noscript>` message asks for it. When the module does not load, or throws before the app has
mounted, `public/load-failure.js` shows the message `#app-failed`, and `src/app.ts` removes that
message once the app has mounted. Both work under the policy below: the page has no inline script or
style.

## Content-Security-Policy

`content-security-policy.ts` holds the app's policy. It starts from `PAGE_POLICY` of
`@statebloom/view/content-security-policy`, the policy StateBloom's own browser tests run under. It allows
scripts, styles and requests from the app's own origin only, and enforces Trusted Types. When something
is blocked, the browser's console names the directive.

- **What the app loads from elsewhere.** Add the origin to `policy` in that file, for example
  `'connect-src': ["'self'", 'https://api.example.com']`.
- **Development.** `npm run dev` sends the same policy with a nonce for the `<style>` elements Vite adds
  for a stylesheet that a module imports.
- **Production.** `npm run build` writes the policy to `dist/_headers`. Cloudflare Pages and Netlify read
  that file. On another host, set the same header in the host's configuration: without the header there
  is no policy. `npm run preview` serves the build with it.
- **A worker.** A worker follows the policy of its own response. The store worker of
  `@statebloom/store` needs another one: see "Content-Security-Policy" in that package's README.

The docs page [Security model](https://docs.statebloom.dev/security/#policy) lists each directive with the
package that needs it.

## Without a build step

StateBloom's custom elements need no bundler. `no-build.html`, next to this README, loads
`no-build.js`, which registers the same click counter as `src/hello-counter.ts`. That script imports
`vendor/statebloom-view.js`: the root entry of `@statebloom/view` and lit-html in one file, with
their licence texts at its top. The page uses no import map and loads nothing from another origin.

To try it, serve the folder with any plain static file server, for example:

```bash
npx serve .
```

Then open the printed URL's `/no-build.html`. Do not use `npm run dev` for this file: Vite's dev
server transforms modules, which is what the file does without.

- **Policy.** The page has no inline script or style, so it runs under `PAGE_POLICY` of
  `@statebloom/view/content-security-policy`. A static file server sends no header by itself. Set it
  in your host's configuration.
- **What the file holds.** The root entry only. `@statebloom/view/overlays` and the other entries are
  not in it.
- **Updates.** The file is a copy made when `create-statebloom` was released. `npm update` does not
  change it. Delete `no-build.html`, `no-build.js` and `vendor/` if you do not want this page.
- **Development posture.** A file loaded without a bundler has no `process.env.NODE_ENV`, so
  StateBloom's diagnostics run.

StateBloom's repository checks this page with `pnpm check:create-statebloom-nobuild`: it packs the
scaffolder, creates a project, serves it under the policy and fails on a request to another origin.

### The CDN form

The same page can load StateBloom from a CDN. Use it to try things, **not in production**: the page
runs whatever esm.sh serves for that address, esm.sh resolves the dependencies when the page asks,
and the import map has no `integrity` check.

```html
<!-- Prototyping only: the page runs whatever esm.sh serves. Nothing is checked. -->
<script type="importmap">
  { "imports": { "@statebloom/view": "https://esm.sh/@statebloom/view@0.1.0?dev" } }
</script>
<sb-hello-counter></sb-hello-counter>
<script type="module">
  import { defineView, html, signal } from '@statebloom/view';

  defineView({
    tag: 'sb-hello-counter',
    state: () => ({ count: signal(0) }),
    template: ({ count }) => html`
      <button type="button" @click=${() => count.set(count() + 1)}>count is ${count()}</button>
    `,
  });
</script>
```

An inline script and an import map are inline code, so the policy above refuses this form. The
address works only once `@statebloom/view` is published. `?dev` asks esm.sh for the
[development build](https://esm.sh/#development-build). Without it esm.sh serves a production build,
with the diagnostics off.

## Hot reloading (dev) — what is and isn't state-preserving

`npm run dev` enables **state-preserving hot module replacement** for `defineView` components by
default (the `statebloom()` plugin, wired into `vite.config.ts` from the versioned
`@statebloom/vite-plugin` package — see that package's own README for the implementation and the install
path for adding it to an existing, non-scaffolded Vite app). Edit a component and save, and it
updates **in place** — the counter keeps its count, no full page reload, no lost app state. This is
dev-only: `npm run build` (production) includes none of the HMR machinery.

The option `stripTableWhitespace` of the same plugin works in both. It removes the whitespace between the rows and
cells of a `<table>` from your templates, where it never shows, so that each row has fewer nodes. Take it out of
`vite.config.ts` if your CSS gives a row or a cell another `display`.

How it reaches the page: a module that calls `defineView(` at top level accepts its own updates.
Every component in the scaffold is a top-level `const X = defineView({ tag: … })`, so each module
accepts itself and a new component needs no registration or accept-list edit beyond being imported.
A `defineView` call inside a function (a factory such as `defineX(tag)`) gets no accept: its
updates then need an importer that accepts them and re-calls the factory, or they fall back to a
full reload. This exact scaffold
is checked in a browser by StateBloom's release smoke test (`scripts/check-create-statebloom-smoke.mjs` in
the StateBloom repository): with the dev server running in headless Chromium, the counter is clicked
to 2, `src/hello-counter.ts`'s template text is edited on disk, and the test requires a Vite `update`
(no `full-reload`, no page load), the edited text on screen with the count still 2, and the next click
counting on from it. The other bullets below (state derivation, props, the full-reload fallbacks)
are covered by `@statebloom/view`'s and `@statebloom/vite-plugin`'s own tests; that browser check does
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
(`statebloom-template-check`), lint (`oxlint` and the StateBloom ast-grep rules), a boot of `index.html` in
happy-dom, then accessibility (an axe scan of the booted page and every `*.a11y.test.ts`). The boot
fails on an error thrown while the app starts, on `console.error`, on any coded diagnostic such as
`[SB203]`, and on a custom element in the page that nothing registered. Each problem is printed with
its fix; a coded one also carries the rewrite `npx --no statebloom-help <code>` prints. The report ends
with what it could not check, such as colour contrast, which needs a layout engine. That list always
includes accessibility checks to do by hand, each with how: keyboard operation, focus order, content
that opens on interaction, other routes and views, and the wording of alt text and accessible names.
An `ok` does not cover them.

`npm run verify -- --browser` adds a last step that loads the dev server in Chromium through
Playwright, with the same console checks and an axe scan that includes contrast. On each page of the
router it also walks Tab and Shift+Tab through every control, opens each overlay from the keyboard, scans
it, closes it with Escape and checks where focus went. It blocks requests that would change something on
your server. The report names what it opened and what it could not, and its list of checks by hand gets
shorter by what it covered. Install it first: `npm install -D @playwright/test` and
`npx --no playwright install chromium`.

## Review a change: `npm run contract`

`npm run contract` lists the attributes, properties and events of each `defineView` element in `src/`.
`npm run contract -- --base origin/main` lists what a branch changed in them: the tags, attributes, properties and
events that were added, changed or removed. With `--fail-on-removed` it fails when something is gone that another
file, or another application, may still use.

On GitHub, this workflow writes both reports in a comment on each pull request, and updates the comment on each push:

`````yaml
# .github/workflows/review.yml
name: Review
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  report:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0 # the base branch, to compare with
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - name: Report
        env:
          BASE: origin/${{ github.base_ref }}
          GH_TOKEN: ${{ github.token }}
          PULL_REQUEST: ${{ github.event.pull_request.html_url }}
        run: |
          status=0
          {
            echo '### Elements'
            echo '````'
            npm run --silent contract -- --base "$BASE" --fail-on-removed || status=1
            echo '````'
            echo '### Verify'
            echo '````'
            npm run --silent verify || status=1
            echo '````'
          } > report.md
          cat report.md >> "$GITHUB_STEP_SUMMARY"
          gh pr comment "$PULL_REQUEST" --edit-last --create-if-none --body-file report.md
          exit "$status"
`````

A pull request from a fork gets no comment, because its token can only read. There the last command fails, and
the report is in the summary of the run. Leave `--fail-on-removed` out if a removal should not fail the check.

## Coding agents

`AGENTS.md` and the skill in `.agents/skills/statebloom` tell a coding agent how this project works.
`statebloom-mcp`, from `@statebloom/mcp`, gives an agent without a terminal the lookups of `statebloom-help`: an
export's signature and import path, and the rewrite for a diagnostic code. `.mcp.json` configures it for Claude
Code and `.vscode/mcp.json` for VS Code; both ask before they start it. It reads the installed packages only and
needs no network.

## Editor setup and template diagnostics

TypeScript checks your `.ts` code but never looks inside an `` html`...` `` template, so a typo'd
attribute, a misspelled event or a wrong-typed binding in markup compiles without complaint. This
scaffold adds template diagnostics for that gap: `statebloom-template-check`, from
`@statebloom/template-check`. It copies your project to a temporary directory, writes every tag and
binding of a template there as a typed expression, and runs this project's own `tsc` on the copy. So a
template is judged by the same types as the rest of your code, under the TypeScript version you
install.

**CI and the command line.** `npm run lint` runs `oxlint`, then `statebloom-template-check`, then
`ast-grep scan src`, and exits non-zero on any template error or StateBloom lint error.
`npx --no statebloom-template-check` runs the template check alone, and prints JSON with `--json`.

A finding is printed as `file(line,column): error <rule>: <message>`. To keep a line the check reports
on purpose, put a comment with `statebloom-template-check-ignore` on the line above it or above the
template.

**The StateBloom lint rules.** The last step runs the [ast-grep](https://ast-grep.github.io/) rules
from `@statebloom/lint-preset` (`sgconfig.yml` points at them; the `@ast-grep/cli` dev dependency
provides the binary). They catch mistakes that otherwise show only in the browser, or not at all:

- `${count}` instead of `${count()}` in a template (SB201, error),
- a React-style `key=` instead of `keyedRepeat` (SB202, error),
- a `setInterval` that polls a signal instead of an `effect()` (SB204, warning),
- a hand-built dialog, menu, popover or tooltip instead of the library one (SB403, warning),
- `as any` on data read from a store (SB501, error),
- an exported `mount*` function that composes no `MountHost`, in a file that imports `MountHost` or
  `ReactiveController` from `@statebloom/view/controllers` (SB106, error); other files are not checked,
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

**VS Code.** The findings appear in the template while you type, once you install the extension this project
brings along: open the Extensions view, find **StateBloom template check** under **Recommended**, and
choose **Install Workspace Extension**. Its source is in `.vscode/extensions/statebloom-template-check`. VS
Code runs it only in a folder you trust. Without it, the task **Check templates** (_Tasks: Run Task_) puts
the findings into the Problems panel when you run it.

**JetBrains IDEs.** Install the free plugin [LSP4IJ](https://plugins.jetbrains.com/plugin/23257-lsp4ij) and
trust the project. LSP4IJ reads `.lsp4ij/lsp/statebloom-template-check/template.json` and shows the
findings while you type. It needs `node` on your `PATH`. JetBrains IDEs also complete StateBloom's own
elements from the `web-types.json` the packages ship.

**Other editors.** `npx --no -- statebloom-template-check --lsp` is a language server for the TypeScript files
of this project. The output of the command without `--lsp` has the form `tsc` uses, for an editor that
reads errors from a command.

### What each layer catches

| Layer                                            | Catches                                                                                                                                                                                                                                                                                                                      | Does not catch                                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript (`npm run check:types`)               | Your `.ts` code, including `defineView`'s `props`, `properties`, `events` and `state()` types, `host.emit()` details checked against the declared event, and the options of a factory such as `combobox({ … })`                                                                                                              | Anything inside an `` html`...` `` template                                                                                     |
| Template diagnostics (`npm run lint`)            | Inside templates: unknown tags (a typo, or an element nothing declares), a tag whose declaring module the template's file does not import, unknown attributes, properties and events, a value or an attribute text of the wrong type, a listener for another event type, and a signal that is not called (`${count}`, SB201) | Values that only exist at runtime; the text of a native element's attribute (`<button type="buton">`) and the attributes of SVG |
| Runtime checks (in the browser)                  | `defineView` definition errors (two inputs sharing a name or attribute), attribute values that cannot be parsed, `host.emit()` of an undeclared event, and in development a `<sb-…>` element in the page that nothing registered                                                                                             | Mistakes on code paths that never run                                                                                           |
| StateBloom lint rules (`npm run lint`, ast-grep) | The mistakes listed above, before the code runs                                                                                                                                                                                                                                                                              | A signal the rule cannot trace to its `signal()`/`computed()` declaration; anything that needs types                            |

The runtime checks throw during development; in a production build the attribute and `emit` checks
log a warning instead and keep the page running.

### Declaring your elements

An element you make with `defineView` needs no declaration. The template check finds each `defineView` call
with a `tag` at the top level of a module and reads the attributes, properties and events off the
definition. A template that uses the tag has to import that module, which is how a template whose element
is never registered on its code path gets caught.

```ts
// src/color-field.ts
import { defineView, eventType, html } from '@statebloom/view';

export const ColorField = defineView({
  tag: 'my-color-field',
  props: { value: '', maxLength: { default: 7, attribute: 'maxlength' } },
  properties: { swatches: [] as readonly string[] },
  events: { 'value-change': eventType<{ value: string }>() },
  state: () => ({}),
  template: (_state, { maxLength, value }) =>
    html`<label>Color <input maxlength=${maxLength()} .value=${value()} /></label>`,
});
```

The elements of `@statebloom/view` and `@statebloom/ui` declare their default `sb-*` tags themselves:

```ts
// src/theme-panel.ts
import { defineView, html, signal } from '@statebloom/view';
import { combobox, defineCombobox } from '@statebloom/view/overlays';
import './color-field.js';

defineCombobox();

const FONTS = [
  { label: 'Serif', value: 'serif' },
  { label: 'Sans serif', value: 'sans' },
];

export const ThemePanel = defineView({
  tag: 'my-theme-panel',
  state: () => ({ color: signal('#336699'), font: signal('serif') }),
  template: ({ color, font }) => html`
    <my-color-field value="#ffffff" maxlength="7"></my-color-field>
    <my-color-field
      .value=${color()}
      .swatches=${['#336699', '#ffffff']}
      @value-change=${(event: CustomEvent<{ value: string }>) => color.set(event.detail.value)}
    ></my-color-field>
    <sb-combobox label="Font" name="font" ?required=${true} .options=${FONTS}></sb-combobox>
    ${combobox({
      label: 'Font',
      options: FONTS,
      value: font(),
      onChange: (value) => font.set(value),
    })}
  `,
});
```

A misspelled name is reported in both forms: `@value-chnage` and `.vaule` by the template check, and
`combobox({ lable: 'Font' })` by `tsc`.

Any other element goes on `HTMLElementTagNameMap`, or its tag is reported as unknown: an element class of
your own or of another library, a `defineView` call inside a function, and an element of the library that
you register under another prefix or tag. Declare the tag with the element's class:

```ts
// src/acme-elements.ts
import { setTagPrefix, html } from '@statebloom/view';
import { defineCombobox, type ComboboxElement } from '@statebloom/view/overlays';

setTagPrefix('acme');
defineCombobox();

declare global {
  interface HTMLElementTagNameMap {
    'acme-combobox': ComboboxElement;
  }
}

export const fontPicker = html`<acme-combobox label="Font" name="font"></acme-combobox>`;
```

The same entry gives `document.querySelector('my-color-field')` the element's own type in your code. For a
`defineView` element, map the tag to `ElementOf<typeof ColorField>`.

An event that your own code dispatches with no element that declares it goes on `HTMLElementEventMap`,
in the same way.

## Where to next

- `src/hello-counter.ts` / `src/hello-counter.test.ts` — the counter and its test.
- `src/todo-store.ts` / `src/todo-store.test.ts` — the store and its test.
- `src/app.test.ts` — checks that `<sb-todo-view>` in `src/app.ts` renders the store.
- `src/rename-title.ts` / `src/rename-title.a11y.test.ts` — the keyboard-and-focus example and its
  accessibility test.
- `src/app.ts` — mounts all three into `index.html` and adds the skip link that moves focus to
  `<main id="main-content" tabindex="-1">`.
- `public/load-failure.js` — the message for an app that did not start.
- `no-build.html`, `no-build.js` and `vendor/` — the page without a build step described above.
