# @statebloom/testing

`@statebloom/testing` is the component testing kit for StateBloom custom elements.

Adopter-facing component testing kit: registry-safe fresh tags, fixture mount/cleanup,
connect/disconnect/reconnect lifecycle helpers, and an opt-in DOM-shims entry
(`@statebloom/testing/setup`) for jsdom/happy-dom environment gaps.

Every owned-element adopter independently rediscovers the same handful of testing primitives,
because the `CustomElementRegistry` is **non-resettable** (once `customElements.define` claims a
tag, nothing can reclaim it) and a component's render scheduler is pluggable. This package packages
that knowledge up so you don't have to re-derive it: registry-safe unique tags, fixture mount/
cleanup, connect/disconnect lifecycle simulation, and a small set of DOM polyfills for environment
gaps that have nothing to do with any specific component library.

**Dependency-free.** No `@statebloom/*` runtime dependency, and no bundled assertion/DOM-shim
libraries (Testing Library, axe, etc. — see "Interop recipes" below). It works against any custom
element, under any test runner that exposes a global `afterEach` (or lets you wire `cleanup()` into
your own teardown hook).

## Install

```bash
pnpm add -D @statebloom/testing
```

## Recommended Vitest config

```ts
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'happy-dom',
    setupFiles: ['@statebloom/testing/setup'],
  },
});
```

`environment: 'happy-dom'` gives you a DOM without jsdom's particular set of gaps (see
"Environment limitations" below). `setupFiles: ['@statebloom/testing/setup']` bare-imports the shims
entry — its own module-load side effect installs every shim once, no explicit call needed.

happy-dom has gaps of its own: it orders and counts some custom-element callbacks differently from
the DOM specification, and it has no `ElementInternals`. Read "Where happy-dom differs from a
browser" below before you test connect order, ARIA defaults or `:state()` hooks there.

## Where happy-dom differs from a browser

happy-dom 21 departs from the DOM specification in three ways that change the order or count of
custom-element callbacks. A test that observes any of them can pass or fail for the wrong reason.

1. It calls `connectedCallback` twice when it upgrades an element on connect: an element created
   before its tag is defined and not yet in the document, defined, then appended.

   ```ts
   const el = document.createElement(tag); // undefined, disconnected
   customElements.define(tag, Recorder);
   document.body.append(el);
   expect(connects).toBe(1); // happy-dom: 2
   ```

   An element already in the document when its tag is defined gets one call, as does one created
   after the definition, which is what `mount(tag)` does after `defineView({ tag })`.

2. It upgrades nested instances of one tag inner-first.

   ```ts
   document.body.innerHTML = `<${tag} id="outer"><${tag} id="inner"></${tag}></${tag}>`;
   customElements.define(tag, Recorder); // expect(order).toEqual(['outer', 'inner']);
   ```

   happy-dom records `['inner', 'outer']`.

3. It runs `connectedCallback` on an appended subtree's children before its root.

   ```ts
   root.append(child);
   document.body.append(root);
   expect(order).toEqual(['root', 'child']); // happy-dom: ['child', 'root']
   ```

happy-dom 21 also has no `attachInternals()`, so an element there has no `ElementInternals`. A
`defineView` element's `host.ariaDefaults` (default `role` and ARIA states) and `host.cssStates`
(`:state()` hooks) do nothing: the element renders, but a test cannot observe its default role or
match `my-tag:state(open)`. jsdom has `attachInternals()`, so ARIA defaults work there, but it has no
`CustomStateSet`, so `:state()` hooks need a real browser.

How to choose:

- A test whose assertions depend on connect order, upgrade order, or the number of
  `connectedCallback` calls runs in jsdom (`/** @vitest-environment jsdom */` on line 1), which
  follows the specification for all three.
- A test of one element created after its tag is defined, connected once, or one that asserts only
  the rendered result, is fine under happy-dom.
- A test of a default role or ARIA state from `host.ariaDefaults` runs in jsdom or a real browser. A
  test of a `:state()` hook runs in a real browser (Playwright, or Vitest's browser mode).
- Neither simulation has a layout engine or real focus: test layout and focus in a real browser.
- When a happy-dom test would need a workaround for one of the three (a guard against the second
  `connectedCallback`, a simulated order), write it for jsdom or a real browser instead.

## The API

```ts
import {
  freshTag,
  mount,
  mountElement,
  cleanup,
  registerAutoCleanup,
  connect,
  disconnect,
  reconnect,
  settle,
  renderSnapshot,
  tabWalk,
  expectTabWalk,
  expectFocusContained,
  focusedStop,
  expectStoreCore,
  expectSyncServer,
  scriptedSubmitPort,
  pushedSyncSource,
  storeSettled,
} from '@statebloom/testing';
```

- **`freshTag(prefix = 'sb-test')`** — a registry-safe unique tag: `sb-test-1`,
  `sb-test-2`, … A module-level counter that skips tags already in `customElements`, so repeated calls never collide, even across `vi.resetModules()` and across
  many test cases in the same file.
- **`mount(tag, opts?)`** / **`mount(Class, opts?)`** — creates an element for `tag`, or with
  `new Class()` for a registered custom-element class, connects it to the DOM, and tracks it for
  `cleanup()`. Returns a `MountHandle` (`{ el, unmount() }`). `el` is typed: the class's instance
  type for `mount(Class)`, the `HTMLElementTagNameMap` entry for a tag listed there
  (`mount('input').el` is an `HTMLInputElement`, and a tag you declare in that map gets your type),
  and `HTMLElement` for any other tag.
  A `defineView` element contains an error of its `template()` or `state()`, and shows its `fallback`. So that
  no test passes on one, `mount` and `mountElement` throw what an element contained while it was mounted, and
  `unmount()` and `cleanup()` throw what one contained later. To test a `fallback`, append the element
  yourself: `document.body.append(new Row())`.
- **`mountElement(el, opts?)`** — same, for an element you already constructed (e.g. via
  `document.createElement` plus some property assignments before connecting it). `el` keeps its type.
- **`cleanup()`** — removes every fixture mounted since the last cleanup, disconnecting each.
  Failure-safe: if one fixture's removal throws, the rest are still cleaned up. Safe to call twice. Throws
  the render errors that elements of the fixtures contained, once all are removed.
- **`registerAutoCleanup()`** — registers `cleanup()` against a global `afterEach` (Vitest's
  `globals: true`, Jest's default globals, …), mirroring Testing Library's auto-cleanup. If your
  runner doesn't expose a global `afterEach`, call `afterEach(cleanup)` (or the equivalent teardown
  hook) directly instead — `registerAutoCleanup()` throws a descriptive error rather than silently
  doing nothing.
- **`connect(el, parent = document.body)` / `disconnect(el)` / `reconnect(el, parent?)`** —
  intent-revealing DOM lifecycle operations. `reconnect` is `disconnect` then `connect`: it exercises
  a controller's re-attach path.
- **`settle()`** — `await Promise.resolve()`. A no-op microtask drain for the default synchronous
  render schedule; drains a pending commit for an injected microtask-coalescing scheduler. An
  rAF-based scheduler needs your own fake timers (`vi.useFakeTimers()` +
  `vi.advanceTimersToNextFrame()`). A dependency-free helper cannot do that generically.
- **`renderSnapshot(root, { stableIds? })`** — captures a normalised text serialisation of a subtree
  and returns `{ text(), diff({ context? }) }`; `diff()` returns `''` when nothing changed since the
  last capture and advances the baseline, so `expect(view.diff()).toBe('')` proves "nothing else
  changed". Normalisations: attributes sorted by name; `class` tokens sorted; `style` excluded;
  whitespace collapsed; comment nodes dropped; an open shadow root shown in place of its host's
  children, as the user sees it; generated ids (and IDREF
  attributes) rewritten to stable `«idN»` tokens (`stableIds: false` keeps literals); live form state
  (`checked`, `selected`, `open`, `value`) is read from the property and shown as a pseudo-attribute.
- **`tabWalk(page, options?)`, `expectTabWalk(page, options?)`, `expectFocusContained(page,
  selector, options?)`, `focusedStop(page)`**: keyboard checks for a page in a real browser. See
  "Keyboard checks in a real browser" below.
- **`expectStoreCore(createCore, samples)`**: for an application that writes its own `StoreCore` for
  `@statebloom/store`. It asks the core what a page asks, one request at a time, and once for a write
  during a sync. It throws an `Error` that lists every rule of `StoreCore.handle` the core breaks: an answer that is missing or does
  not name its request, an open subscription that is not told of a write or a synced batch, a `delta` that
  does not name the write its window contains, a query that does not see a batch reported as synced, rows
  left after a revoked workspace, a `flush` that sends nothing, holds up a read while the server is slow or
  gets no answer, a `setAuth` of another user or workspace that is not refused. `samples` holds a user, a
  workspace, a projection, a write and a synced batch of your schema, and `submit`, a `scriptedSubmitPort()`
  that your core sends its writes through. The README of
  `@statebloom/store` has an example, in "A core of your own". The default core, `createStoreCore`,
  needs no such test.
- **`expectSyncServer(samples)`**: for the server of an application that uses `@statebloom/store`. It sends
  writes through your submit port, opens your sync source and checks the rules the store relies on: revisions,
  conflicts, a repeated `intent_id`, deletes and the order of a snapshot. It prints one entry for each rule
  with what the server did, throws the same report when one is broken, and lists the rules it cannot see.
  `samples` has the two adapters, a table, and functions that give the fields of a new row and of an edit. The
  README of `@statebloom/store` has an example and the list of cases, in "Check your server".
- **`scriptedSubmitPort(...answers)`, `pushedSyncSource()`, `storeSettled(store, { timeoutMs? })`**: for the
  tests of an application that uses `@statebloom/store`. See "Testing a store" below.

## Keyboard checks in a real browser

happy-dom and jsdom cannot show tab order. A `Tab` key event dispatched there moves no focus, and
neither has `:focus-visible` or layout, so a unit test there can prove that a key handler runs but
not that Tab reaches a control, that a modal keeps focus, or that a focused control is visible.
These helpers drive a real browser page instead. They take any object with
`keyboard.press(key)` and `evaluate(expression)`, which a Playwright `Page` has, and run their
inspection inside the page, so the package still depends on nothing.

- **`tabWalk(page, { group?, indicator?, key?, maxStops? })`** presses Tab from where focus is (on
  `<body>` after a page load) until focus has passed the last stop, and resolves with
  `{ stops, problems }`. A walk from a focused element goes once round the page: its first stop is
  the one after that element, which is itself the last stop when Tab reaches it. Each stop is a
  `FocusStop` (`label`, `selector`, `group`, `outline`, `indicator`, `inViewport`, `composite`). A
  problem is one of: `indicator`, a stop whose outline,
  box-shadow, border, background, text colour and text decoration (and those of its two nearest
  ancestors) look the same focused and unfocused, or, with `indicator: 'outline'`, a stop with no
  focus outline (what survives forced colors); `viewport`, a stop outside the viewport; `composite`,
  a second Tab stop inside one `grid`, `listbox`, `menu`, `menubar`, `radiogroup`, `tablist`,
  `toolbar`, `tree` or `treegrid`; `body`, focus falling to `<body>` before the end of the page;
  `trap`, Tab coming back to an earlier stop before the end; `limit`, `maxStops` (default 500)
  presses without reaching the end. A page with no Tab stop gives no stops and no problems. `group` is a CSS selector; each stop's `group` is the `id` of
  its closest ancestor matching it.
- **`expectTabWalk(page, options?)`** is `tabWalk` that throws an `Error` listing the problems.
- **`expectFocusContained(page, selector, { key?, maxPresses? })`** presses Tab from the focused
  element, which must be inside `selector`, until focus comes back round, and throws when focus
  leaves the container or lands on `<body>`. Use it for a modal dialog.
- **`focusedStop(page)`** describes the focused element, through shadow roots, or resolves with
  `null` when focus is on `<body>`.

```ts
import { chromium } from '@playwright/test';
import { expectFocusContained, expectTabWalk } from '@statebloom/testing';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://localhost:5173/');
await expectTabWalk(page); // every stop visible, in the viewport, no trap

await page.getByRole('button', { name: 'Rename project' }).focus();
await page.keyboard.press('Enter');
await expectFocusContained(page, 'dialog[open]'); // Tab cycles inside the dialog
await page.keyboard.press('Escape');
await browser.close();
```

The walk ends when Tab comes back to its first stop. In Chromium focus passes through `<body>`
after the last stop of the page; the walk tells that apart from focus falling to `<body>` midway by
pressing Tab once more, which at the end of the page reaches the first stop again or, on a walk from
a focused element, a stop earlier in the Tab order. In this repository
`pnpm check:gallery` runs both helpers over the component gallery.

## Testing a store

These stand in for the server of a store of `@statebloom/store`. They need no DOM.

- **`scriptedSubmitPort<Row>(...answers)`** is an `IntentSubmitPort`. Each write that is sent gets the next
  answer, a `ServerResult` with an optional `delayMs`: `ack`, `reject`, `conflict` or `retry`. When none is
  left a write waits for `answer(...more)`. `submitted` lists the writes in the order they were sent, one that
  was sent again each time.
- **`port.serve(store)`** answers the writes of a `createLocalStore`, which has no submit port. It returns the
  function that ends it.
- **`pushedSyncSource()`** is a `SyncSource`. `push(table, ...changes)` delivers a batch to the stores it was
  started with and resolves once they have it.
- **`storeSettled(store)`** resolves once every write has its answer, and rejects with the number of those that
  have none after `timeoutMs` (5000). It takes a store handle, a coordinator or a `createLocalStore`. A handle
  sends its writes on `flush()`, so call that first.

```ts
import { pushedSyncSource, scriptedSubmitPort, storeSettled } from '@statebloom/testing';

const server = scriptedSubmitPort<Note>({ kind: 'ack', serverRevision: 2, rebaseSiblings: true });
const store = await openStore({ submit: () => server }); // yours: createSyncedStore over createStoreCore
const feed = pushedSyncSource();
await feed.start(store);

await feed.push('notes', { op: 'upsert', row: { id, revision: 1, title: 'From the server' } });
await store.emit(renameNote(id, 'Mine', 1));
store.flush();
await storeSettled(store);
```

`packages/store/src/testing-helpers.test.ts` has such an `openStore`, which runs the store core in the
process of the test.

## Worked example (`defineView`)

```ts
import { afterEach, describe, expect, it } from 'vitest';
import { defineView, html, signal } from '@statebloom/view';
import { cleanup, freshTag, mount, settle } from '@statebloom/testing';

afterEach(cleanup);

describe('counter', () => {
  it('renders and increments on click', async () => {
    const tag = freshTag();
    const count = signal(0);
    defineView({
      tag,
      state: () => ({ count }),
      template: ({ count }) => html`<button>count is ${count()}</button>`,
    });

    const { el } = mount(tag);
    expect(el.querySelector('button')?.textContent).toBe('count is 0');

    count.set(1);
    await settle(); // no-op here — the default schedule commits synchronously
    expect(el.querySelector('button')?.textContent).toBe('count is 1');
  });
});
```

## Interop recipes — add these yourself; the kit does not depend on them

`@statebloom/testing` only owns element lifecycle + DOM fixture hygiene. Querying/interacting with
rendered markup and asserting accessibility are better served by dedicated libraries — install them
in your own project if you want them:

### `@testing-library/dom` + `user-event`

```bash
pnpm add -D @testing-library/dom @testing-library/user-event
```

```ts
import { within } from '@testing-library/dom';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { defineView, html, signal } from '@statebloom/view';
import { freshTag, mount } from '@statebloom/testing';

it('increments via a real click', async () => {
  const tag = freshTag();
  defineView({
    tag,
    state: () => ({ count: signal(0) }),
    template: ({ count }) =>
      html`<button @click=${() => count.set(count() + 1)}>${count()}</button>`,
  });
  const { el } = mount(tag);
  const user = userEvent.setup();

  const button = within(el).getByRole('button');
  await user.click(button);
  expect(button.textContent).toBe('1');
});
```

The assertion reads `textContent` with Vitest's own `expect`. Matchers such as `toHaveTextContent`
come from `@testing-library/jest-dom`, a separate package with its own setup file; without it they
are not defined.

### `axe-core`

```bash
pnpm add -D axe-core
```

```ts
import { run } from 'axe-core';
import { freshTag, mount } from '@statebloom/testing';

it('has no obvious accessibility violations', async () => {
  const tag = freshTag();
  defineWidget(tag); // your component's function that calls defineView({ tag, … })
  const { el } = mount(tag);

  const results = await run(el);
  expect(results.violations).toEqual([]);
});
```

## Opt-in DOM shims — `@statebloom/testing/setup`

```ts
import { installDomShims } from '@statebloom/testing/setup';
installDomShims();
```

or bare-import it (e.g. in Vitest's `setupFiles`) and it installs itself:

```ts
import '@statebloom/testing/setup';
```

Both forms are safe together — `installDomShims()` is idempotent. It installs three genuinely
app-agnostic polyfills, each independently guarded so an environment that already implements one of
these (a real browser; happy-dom, for two of the three) is left untouched:

- **`ResizeObserver`** — a no-op stub. Enough for a component under test that instantiates/
  observes/disconnects one without asserting on actual resize callbacks (that needs a real layout
  engine, which neither jsdom nor happy-dom have).
- **`HTMLElement.prototype.isContentEditable`** — derived from the `contenteditable` attribute
  (`"true"`, `"plaintext-only"` or bare presence → `true`, case-insensitively). Real browsers compute this from the attribute; some DOM test
  environments don't.
- **`HTMLDialogElement.prototype.showModal`/`close`** — toggle the `open` attribute (and `close`
  dispatches a `close` event only if the dialog was open). Enough to test open/close state transitions.

### Environment limitations

None of these reproduce real browser behavior beyond attribute/state bookkeeping:

- The `ResizeObserver` stub never actually fires a resize callback — there is no layout engine
  behind it to trigger one.
- The `<dialog>` shim does not implement focus-trapping, the top-layer, or the `::backdrop`
  pseudo-element — it only tracks the `open` attribute.
- `isContentEditable`'s shim does not walk ancestors the way a real browser's inherited
  `contenteditable="inherit"` resolution does; it only reads the element's own attribute.

If your test needs real layout, focus management, or inherited `contenteditable` resolution, that's
a signal to test it in a real browser (Playwright/WebDriver); a DOM-simulation unit test cannot cover
it. The
shims add no `ElementInternals` and do not change happy-dom's callback order; see "Where happy-dom
differs from a browser" above. For tab order and focus containment, see "Keyboard checks in a real
browser" above.

## Checking an app in one command: `statebloom-verify`

```bash
npx --no statebloom-verify            # from the app's root; --root <dir> to point elsewhere
npx --no -- statebloom-verify --browser  # also loads the dev server in Chromium
npx --no -- statebloom-verify --json     # the report as one JSON document
```

The package's `bin` runs one ladder over an app and stops at the first rung that finds a problem:

| Rung        | Runs                                                                                                                                                                 | Fails on                                                                                                              |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `typecheck` | `tsc --noEmit`; `tsc -b --noEmit` when `tsconfig.json` lists no file of its own, only `references`                                                                   | any type error                                                                                                        |
| `template`  | `statebloom-template-check` from `@statebloom/template-check`                                                                                                        | an unknown tag, attribute, property or event, a value of the wrong type, or a signal that is not called in a template |
| `lint`      | `oxlint .`, then `ast-grep scan src` when an `sgconfig.yml` points at `@statebloom/lint-preset`'s rules                                                              | an error-severity finding (warnings are printed as notes)                                                             |
| `boot`      | `index.html`'s own script files loaded into happy-dom (or jsdom) under Vitest with the app's Vite config                                                             | a thrown error, `console.error`, a coded diagnostic (`[SB203] …`), an unregistered element                            |
| `a11y`      | axe-core over the booted page, then the app's `*.a11y.test.*` files                                                                                                  | an axe violation or a failing test                                                                                    |
| `browser`   | with `--browser`: the Vite dev server loaded in Chromium through Playwright, with console checks and axe, on each page of the router; then the keyboard checks below | the same console problems, a page error, an axe violation including colour contrast                                   |

A rung reads `pass` only when its check ran. The `a11y` rung reads `skip` when the page was not
scanned and no test ran, and whatever a passing rung left out, such as the axe scan of `--browser`
without `axe-core`, is listed under "Not exercised".

Each tool has five minutes. One that takes longer, or is ended by a signal, is killed with every
process it started and fails the rung that ran it; so does a `--browser` page check that does not
finish in that time.

Every tool is the app's own installed copy, so this package still depends on nothing. Tools are
found only in the `node_modules` directories from the app's directory up to the filesystem root
(symlinks followed, so pnpm layouts and hoisted workspace dependencies work); `NODE_PATH` and global
folders are never searched, so the result does not depend on the machine. A rung whose
tool is missing is skipped and listed under "Not exercised" with the install that enables it, and no
command is printed for it. Every command the report prints, in a rerun line or a fix, is
`npx --no <tool> ...`, so it runs the app's installed copy or stops; a bare `npx tsc` or
`npx ast-grep` would instead fetch a package of that name from the registry, and those names are not
TypeScript and `@ast-grep/cli`. Each problem is printed with its fix; for a coded diagnostic that is the rewrite `statebloom-help <code>`
prints (the `bin` of `@statebloom/view`). Exit status: 0 when every rung that ran passed, 1 when one
failed, 2 for a usage error. The boot harness is written to `node_modules/.cache/statebloom-verify/`
on every run.

"Not exercised" also lists, on every run, passing ones included, the accessibility checks no rung
makes, each with a check to do by hand: keyboard operation beyond your own tests, focus order and
visible focus, content that opens on interaction, routes and states other than the booted page, and
whether alt text and accessible names say the right thing.

### The keyboard checks of `--browser`

`--browser` does part of those checks. An area it covered leaves the list for that run, and one it covered in part
stays with what is left. On the first page and on each page of the route table that the application gives
`matchRoutes` of `@statebloom/router`:

- **Tab.** It walks Tab and Shift+Tab through the page, as `tabWalk` does, and fails on a stop that keeps the focus,
  shows no focus or is out of view, and when focus falls to `<body>`.
- **Overlays.** It presses each Tab stop that is no link, text field or submit button, each on a new page. When a
  dialog, drawer, menu, popover, select or combobox opens, it checks that focus moves in, scans it with axe, presses
  Escape, and checks that it closes and that focus is back on the trigger. The list of a select or combobox may leave
  focus on its trigger.

The page has a browser profile of its own, and every request but GET, HEAD and OPTIONS is blocked, so a pressed
button writes nothing through HTTP. A WebSocket is not blocked.

Under "Not exercised" it names what it did not open: a control that says it opens something and did not, a submit
button, a trigger inside an open overlay, a path with a parameter, and what the time did not allow. "Dialogs, menus and
other content" then stays on the list of checks by hand. Three things always stay: the keys inside a
control and whether the Tab order makes sense, the states a page shows only later, and the wording of names and alt
text.

### JSON output

`--json` prints the report as one JSON document and nothing else on stdout; progress goes to stderr. The exit
status is the same as without it. After a usage error stdout is empty.

```json
{
  "version": 1,
  "ok": false,
  "failedAt": "template",
  "steps": [
    {
      "name": "template",
      "status": "fail",
      "rerun": "npx --no statebloom-template-check",
      "findings": [
        {
          "code": "SB201",
          "column": 77,
          "file": "src/hello-counter.ts",
          "line": 20,
          "rule": "bare-signal-read",
          "message": "bare-signal-read: [SB201] Bare signal …",
          "fix": "Write ${count()} instead of ${count}: call the signal to read its value."
        }
      ],
      "notes": [],
      "notExercised": []
    }
  ],
  "handChecks": [{ "area": "focus order and visible focus", "check": "Tab through the page; …" }]
}
```

- `steps` has every rung in order. `status` is `pass`, `fail`, `skipped` (its tool is not installed, or it was
  not asked for) or `not-run` (an earlier rung failed). `notes` do not fail a rung, and `notExercised` says what
  the rung could not check.
- A finding always has `message` and `fix`. It has `code` (a StateBloom diagnostic, or a TypeScript error such as
  `TS2322`), `rule`, `file`, `line`, `column` and `selector` when the rung knows them. `line` and `column` start at 1.
- `toolFailed` is `true` when a tool crashed, ran out of time or could not start. The finding then says nothing
  about a mistake in the application.
- `handChecks` are the accessibility checks left to a person, on a passing run too.
- `snapshot`, with `--browser` only, is what `devSnapshot()` of `@statebloom/view/dev` returned in the first page after
  it loaded: the renders with their causes, the signal graph and the intent logs
  ([fields](https://docs.statebloom.dev/agent-tools/#snapshot)). It is absent when the page did not load.
- `version` changes when a field is removed or changes its meaning. A new field does not change it.

`--no` makes `npx` run the command only from the app's own `node_modules`. Where
`@statebloom/testing` is not installed it stops instead of looking the name up on the registry:
`statebloom-verify` is a command inside `@statebloom/testing` and has no package of its own.

## What changed in the elements: `statebloom-contract`

```bash
npx --no statebloom-contract                          # the elements of the app, from its root
npx --no -- statebloom-contract --base origin/main    # what changed since the branch began
```

The command lists the attributes, properties and events of each `defineView` element in `src/`, for a person who
reviews a change. With `--base` it lists what changed since the working tree branched off from that git ref:

```
my-field
  + attribute size: number, default 4
  + property size: number, default 4
  - event save: CustomEvent<string>
- my-old: removed

statebloom-contract: 1 element, 4 changes since origin/main (3f2c9a1b), 2 removed
```

With `--fail-on-removed` it exits 1 when a tag, attribute, property or event is gone. It exits 2 for a usage error or a
base that git does not have, and 0 otherwise.

It reads the source with the app's own TypeScript, 5.9 or later, and builds nothing. An entry has to be a literal, or a
constant that the file declares or imports by a relative path. What it cannot read, such as a tag built at run time, it
lists at the end, because a change there does not show. Types are compared as text: when `Task` in
`CustomEvent<Task>` gains a field, the event is reported as unchanged.

`--json` prints one document:

- `version` is 1. It changes when a field is removed or changes its meaning.
- `ok` is `false` only when `--fail-on-removed` found a removal.
- `elements` has each element with its `tag`, `file`, `line`, `attributes`, `properties` and `events`. An attribute or
  property has a `type` and a `default` where they could be read.
- `unread` has what could not be read, as `file`, `line`, `message` and `fix`.
- With `--base`, `base` has the `ref` and the `commit` that was compared, and `changes` has one entry per change:
  `change` (`added`, `changed` or `removed`), `kind` (`element`, `attribute`, `property` or `event`), `tag`, `name`, and
  `before` and `after` as text.

## Testing this package

```bash
cd packages/testing
pnpm run build   # tsc — also type-checks the test files (this package's own build is plain tsc, not tsc -b)
pnpm run test    # vitest
```

`pnpm check:pack` packs this package with the others and imports it in a project outside the monorepo, and
`pnpm check:create-statebloom-smoke` runs the tests of a scaffolded application with the packed kit. CI runs both.
