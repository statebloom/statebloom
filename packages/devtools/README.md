# @statebloom/devtools

`@statebloom/devtools` is the dev-only inspector, render HUD, time-travel panel and signal graph for
StateBloom apps.

Dev-only overlays for StateBloom: the inspector (⌥⇧I), the render HUD (⌥⇧P), the time-travel panel
(⌥⇧T) and the signal graph (⌥⇧G).

## Install

```sh
npm install @statebloom/view @statebloom/store
npm install --save-dev @statebloom/devtools
```

`@statebloom/view` and `@statebloom/store` are peer dependencies: the panels read the views and stores of
your application, so it has one copy of each. Both are required, also for an application that creates no
store.

## Setup (one call)

```ts
if (import.meta.env.DEV) {
  const { installStatebloomDevtools } = await import('@statebloom/devtools');
  installStatebloomDevtools();
}
```

`installStatebloomDevtools()` mounts the panels **and** turns on the runtime profilers
(`installRuntimeProfiler()` from `@statebloom/view/dev`) that feed the render HUD and the inspector's
Components tab. No other call is needed.

### Production builds

When `process.env.NODE_ENV` is `'production'`, `installStatebloomDevtools()` logs one `console.warn`,
mounts nothing, installs no `window` hotkeys or runtime profilers, and returns a teardown that does
nothing. It does the same on a page with no bundler and no `process`, which cannot say that it is in
development: pass `allowInProduction: true` there while you develop. To ship the panels in
a production build on purpose (a staging build, an internal tool), pass `allowInProduction: true`:

```ts
installStatebloomDevtools({ allowInProduction: true });
```

The check runs when the function is called, so it does not remove the package from your bundle.
Keep the import behind `import.meta.env.DEV`, as above, to leave the code out of production builds.

## Render HUD (⌥⇧P)

A page can hold 60 fps while every keypress waits behind a long task or a wide signal graph, so
`<sb-render-hud>` leads with what a user feels and keeps the per-host render table below it:

- **Input to paint:** the last, average and maximum time from a `keydown` or `pointerdown` to just
  after the paint that follows it, and how many were sampled. The start is the event's own timestamp, so
  time the event spent queued behind other work counts. Events are counted from when the HUD opens.
  Set `hud.inputLatencyOptions` before `open()` for a `budgetMs` (the HUD then also shows how many
  samples went over it), other event types or an injected clock.
- **Signals, last turn and worst turn:** the computeds recomputed, the effects run and the milliseconds
  spent inside the signal runtime. A turn is the synchronous run between the first signal activity and
  the next microtask checkpoint, so one event handler or one `batch` is one turn. Time covers the
  effect flush (effect bodies, including their renders, run inside it) and computeds evaluated
  outside it, with a nested computed counted once. A graph with many bindings can spend most of a
  turn here while every frame still lands.
- **Per host:** render count, last/average/max flush time and what caused the last render: the signals
  that were written, an input of the element, a context value, `requestUpdate()` or its connect. A signal
  without a `name` shows where it was created, as the browser's own stack gives it, for example
  `signal at /src/cart.ts:12`. A host with no `name` is listed as `unnamed-host-N` and dropped when it
  disconnects.

The render table updates at most once per microtask turn, so mounting many views is one HUD render.
The input listeners and the signal subscription run only while the HUD is open. The signal numbers
come from `getPropagationStats` and `subscribePropagationStats` in `@statebloom/view/signals`, which measure
only in development builds; a production build reports `undefined`, the HUD says so, and the meter
costs one `!== undefined` check per computed creation and per flush
(`signal-propagation-meter.prod-bundle.node.test.ts` in `@statebloom/view` checks the absence). The
input measure is `observeInputLatency` from `@statebloom/view/latency-budget`, which
any page can use without the HUD.

## Signal graph (⌥⇧G)

`<sb-signal-graph-panel>` answers "what does this signal read, what reads it, and when did it last
change" for one selected signal, computed or effect:

- **Reads (sources):** the nodes it read on its latest run.
- **Read by (dependents):** the computeds and effects that currently read it.
- **Last change:** the value it took and the time (`HH:MM:SS.mmm`, local), plus how many changes were
  recorded. A computed counts only evaluations that produced a different value, and inspecting it never
  recomputes it.

Pick a node from the **Node** list, which holds every live node created with a `name` option
(`signal(0, { name: 'count' })`), or activate a source or dependent to follow it; unnamed nodes appear
in those lists as `(unnamed computed #12)`. A panel opened on a node refreshes after each write or
recompute, and **Refresh** re-reads it (for example after an effect was created). In code,
`panel.select(handle)` shows a node given its signal, computed or `effect()` dispose function.

The panel is enabled by default and closed until ⌥⇧G; `tools: { signalGraph: false }` leaves it out.
Values are shown as the signal holds them, unredacted, because the panel reads page-local signals in
your own browser. Name the nodes you want to find.

The data comes from `inspectNode`, `getNamedNodes` and `subscribeNodeChanges` in `@statebloom/view/signals`,
which exist only in development builds: a production build never creates the registry behind them, so
the nodes cost one `!== undefined` check at creation and nothing on a read or a write
(`signal-graph-inspect.prod-bundle.node.test.ts` in `@statebloom/view` checks this).

A closed time-travel panel does not subscribe to its `IntentLogSource`, so it costs the store
nothing. A source you write yourself for a local log (`fidelity: 'full'`) provides `getLog()`,
`stepCount()` and `subscribe()`.

## Snapshot for an agent or a script

`devSnapshot()` of `@statebloom/view/dev` returns the renders with their causes, the signal graph and the intent
logs as one plain object. An installation adds the logs of its `store` and of its `timeTravel` source, with the
redaction below; the log of a local store goes through the same redaction, though the time-travel panel shows
its values. `label` names the installation there. [Tools for agents](https://docs.statebloom.dev/agent-tools/#snapshot)
has the shape and how to call it in a page.

## Ids of the synced store

For a store synced in a worker, the inspector and the time-travel panel show each entity id, audit
label, intent id and subscription id as a tag, such as `‹entity 1›`, because an application may use an
email address as one. A tag stays the same until the store is opened again, so two steps on one entity
show the same one. Statuses and projection names are shown as they are. To see the ids themselves while
you develop, pass `showRawIds: import.meta.env.DEV` to `createStoreCore` in the store worker.

## Keyboard

A shortcut is the letter you type, on any keyboard layout, so ⌥⇧I is Alt+Shift with the key that
types I. On macOS, Option turns the letter into another character, and on a layout for another script
the key types none, so there the key in that place on a US keyboard counts: with Dvorak on macOS,
⌥⇧I is the key that types C.

The inspector (⌥⇧I), the signal graph (⌥⇧G) and the time-travel panel (⌥⇧T) move focus into
themselves when they open and return it to the element that had it when they close. Escape closes the
panel that was opened last, wherever focus is on the page, because the panels are not modal and focus
can leave one while it stays open. An Escape that another handler already used (`preventDefault()`)
is left alone. The scrolling areas, the inspector's tab panel and the bodies of the signal graph,
time-travel panel and render HUD, are in the Tab order, so the arrow and Page keys scroll them. The
render HUD only reports numbers: it takes no focus on open and Escape does not close it; toggle it
with ⌥⇧P.

## Ordering

`defineView` reads the profiler hooks when an element is **constructed**. Views constructed before
`installStatebloomDevtools()` runs are never instrumented, so they will not appear in the HUD or the
Components tab. Call it before your views are created. With the lazy
`import()` pattern above, views that were already constructed stay invisible; reload them (or install
eagerly) if you need them listed.

If the HUD keeps showing "No renders recorded yet.", the call ran too late or not at all.

## Content Security Policy

The policy of a project from `create-statebloom` allows the overlays in the dev server, which publishes a
nonce. The overlays inject one `<style>` per tool into `document.head`. Under a `style-src` that omits
`'unsafe-inline'` the `<style>` needs the page's nonce, so the package copies it from the page,
first match wins: `<meta property="csp-nonce" nonce="…">` (what Vite's `html.cspNonce`
writes), `<meta name="csp-nonce" content="…">`, or the nonce of any `<script>`/`<style>` already in
the document. A page with none gets a `<style>` without a nonce. Publish the nonce before
the first overlay connects (i.e. before `installStatebloomDevtools()`).

That `<style>` is the only thing that needs the nonce. No overlay writes a `style` attribute: the
time-travel scrubber's thumb is placed through the CSSOM, which `style-src` does not restrict.
