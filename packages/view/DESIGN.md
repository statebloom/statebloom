# @statebloom/view design notes

This document holds the design rationale for the source files in `packages/view/src`: why each file
takes its shape, which alternatives were rejected, and what each choice trades away. A file's header
states what the file does and the rules a maintainer must keep; the section here with the file's name
explains those rules.

## accordion.ts

The accordion lives at the package root, beside `radio-group.ts` and `toggle-group.ts`, because it has
no popover or anchoring. Every part is light-DOM content that is only conditionally hidden.

It has four parts where RadioGroup and ToggleGroup have a Root and one part. `sb-accordion-item`
groups a trigger and panel pair and carries `value`; the trigger and panel have no `value` of their
own. The id pairing (`triggerId`/`panelId`) belongs to the item rather than to the Root's context.
Select's Root generates `optionId`/`triggerId`/`contentId` because Select has no per-option grouping
element; an accordion does. The trigger reports its `id` to the item, taking the item's generated one
when the author set none, and sets `aria-controls` to `item.panelId`; the panel does the mirror image.
`AccordionItemElement` does not use the `AccordionPartElement` base: its id generation must run even
with no Root ancestor, and the base only runs its `onContext`/`sync` hooks when a Root answers. The
parts find their item by the `data-accordion-item` marker rather than a tag name, so the lookup works
under any tag prefix.
A part that joined before its item's tag was defined re-resolves it when the item connects, so the
order in which the four tags are defined does not matter.

`open` on an item is the authored starting state (#1174). CSS cannot compare the Root's `value` with an
item's, so without it a page could hide a closed panel before upgrade only with `hidden`, which also
hides it with JavaScript off. A `value` or a write on the Root, and any change by the user, wins.

The Root carries no role. The APG accordion pattern places no role requirement on the outer
container; the heading, button and region structure is the semantics. APG asks for each trigger to
sit inside a heading so the document outline stays sane. Parts here render nothing beyond attribute
and state changes, like every other compound part in the package, so the consumer wraps
`<sb-accordion-trigger>` in its own `<h3>` (or whatever level fits the page), as the gallery example
does.

All triggers stay in the normal tab order. A toolbar constrains Tab to one stop, while an accordion's
triggers are each reachable with Tab, like a page of ordinary buttons. Arrows move focus only, which
matches ToggleGroup's toolbar model and not RadioGroup's move-and-select model. Neither
`RovingTabindexController` nor the inline keyboard models of RadioGroup and ToggleGroup fit this
focus model, so the Root has its own small keydown handler.

The trigger is a custom element rather than a `<button type="button">`. Rendering an internal native
button would need either a shadow root (ADR-0017 keeps those for the exception) or a
wrapper around the consumer's content that the consumer's classes and `:focus-visible` styling would
not reach. `RadioElement`, `ToggleElement` and `SelectTriggerElement` make the same choice. The
browser does not fire `click` on Enter or Space for a non-native button, so both are wired by hand.

An accordion without `multiple` or `collapsible` makes activating the open item a no-op: once any item has been
opened, exactly one item is open. With `collapsible`, activating the open item closes it. The
controlled `value` attribute is the whole string in single mode and a comma-separated list in
multiple mode, the same parsing as ToggleGroup.

That open trigger of a non-collapsible single accordion reports `aria-disabled="true"`, as the APG
pattern asks, so a screen reader does not announce an enabled button that does nothing. It is not
disabled in any other way: it stays a Tab stop, `:state(disabled)` stays off, and arrows still land on
it. The Root exposes the condition as `openLocked`, a signal in the context, so it follows a later
change of `type` or `collapsible`. Holding Enter or Space toggles a trigger once: the trigger ignores
auto-repeat `keydown`s, as a native button and `sb-checkbox` do, because a held key would otherwise
flip the section at the key-repeat rate.

The primitive ships no animation. A panel toggles through the `hidden` attribute (instant show and
hide) plus the `:state(open)` custom state, which is motion-neutral, so it satisfies
`prefers-reduced-motion` with no media-query branching of its own. An expand or collapse effect
belongs to the consumer, keyed off `:state(open)` and gated behind `motion-reduce:`. The repo's
layout-animation guardrail (`pnpm run check:layout-animations`, run by `check`) forbids animating
`height`, `max-height`, `grid-template-rows` or any other layout-triggering property; only `transform`
and `opacity` are safe.

A collapsed panel uses `hidden="until-found"`. An accordion is the case `until-found` exists for:
content the user expects find-in-page (Cmd/Ctrl+F) to reach. Plain `hidden` removes an element from
find-in-page search; `until-found` keeps its content out of assistive-technology exposure and out of
paint (the user agent applies `content-visibility: hidden`, not `display: none`) while leaving it
searchable. Only the content: the panel itself keeps its box and stays in the accessibility tree, where
a role or a name would make it an empty landmark. So the panel has `role="region"` and
`aria-labelledby` only while it is open. The browser fires `beforematch` just before revealing the panel, and the panel turns that
into `context.reveal(value)`, which opens the item as a click on its trigger does: single-mode
exclusivity, controlled `value`/`values` and the `change` event behave the same. It has an entry of its
own because the browser shows the panel whatever the page does, so a disabled accordion must open the
item too, or its trigger would say collapsed above visible text. `beforematch` bubbles, so an
open panel also receives the one of a hidden element inside it, such as the panel of a nested
accordion; a panel acts only on its own event, and only while it is collapsed. Writing a boolean
(`this.hidden = !expanded`) sets an empty-string attribute, so it would stop find-in-page from
reaching collapsed panels.

Chrome and Edge 102+, Firefox 148+ and Safari 26.2+ have `until-found`. An older engine treats the
value as a plain `hidden`, whose user-agent `display: none` loses to an inline `display: block`: the
collapsed content would stay painted, exposed to assistive technology and in the Tab order. The panel
therefore checks for `onbeforematch`, which shipped with the value in every engine, and without it
collapses with a plain `hidden` and an inline `display: none`. The `none` is inline because a
`display` in the consumer's CSS would override the user-agent rule too. Find-in-page does not reach a
collapsed panel in such an engine.

Baseline lists `hidden-until-found` as `limited`, because Safari's find-in-page reveals a match without
scrolling to it ([WebKit bug 304174](https://bugs.webkit.org/show_bug.cgi?id=304174)). The panel uses
it under a named exception in ADR-0011 §6
(`adrs/0011-baseline-support-floor.md`), which explains why the fallback has no expiry row and when to
check the status again.

In Safari 26.2 and later releases without the fix for
[WebKit bug 310623](https://bugs.webkit.org/show_bug.cgi?id=310623) (landed in WebKit on 2026-06-27),
VoiceOver may not reach content after a script removes `until-found`, which is what expanding a panel
does. The panel has no workaround for it.

`content-visibility: hidden` does not reproduce the layout behavior of `display: none`, and the
difference does not show in devtools (computed style reads `content-visibility: hidden`) but does in a
screenshot. It only takes effect on an element with an atomic principal box; on a custom element's
default `display: inline` it is a no-op and the collapsed content stays painted, so a panel collapsed
with `until-found` keeps `display: block`. Even then, size containment collapses only the auto-sized
content height; a consumer's own padding sits outside the containment and still renders as blank
space, so `sync()` zeroes the panel's padding while it is collapsed.

Both are inline styles in the slot the author's own `style` uses. The author's padding and display are
therefore set aside while the panel is collapsed and put back when it opens. They wait in the
`data-accordion-panel` attribute and not in a field, so that a copy of a collapsed panel (`cloneNode`,
`innerHTML`) opens with them instead of keeping the zero for good. Only those properties are read back
from the attribute. A style written while the panel is collapsed is newer and wins.

## anchor-controller.ts

The height limit. On a 320x256 viewport (400% zoom) a menu is often taller than the space on either
side of its trigger, and `flip` and `shift` alone leave the rest off screen with no way to scroll to
it. So the controller also writes an inline `max-height`: the space beside the reference, or the
element's own computed `max-height` when that is smaller, read once at `start()` and put back at
`stop()`. It is written by the controller rather than by a class so that every anchored surface gets
it, a consumer's own styles included. The Popover API's user agent style makes the content scroll; a
surface without the `popover` attribute gets `overflow-y: auto` when it is cut.

The width limit. Sizes in `rem` grow with the reader's text size, so at 200% text a calendar or a
listbox can be wider than a phone, and `shift` can only choose which edge is lost. The controller
writes an inline `max-width` of the viewport less its padding, and lowers a `min-width` that would win
over it. It does so before the position is computed, because the width decides the height. What does
not wrap scrolls sideways inside the surface.

Two layouts leave no usable space beside the reference. When it nearly fills the viewport's height (a
context menu opened by keyboard on a large target), the surface may cover it: focus is in the menu by
then. A `left` or `right` placement too wide for both sides (a submenu at 320 px) goes to `bottom`,
keeping its alignment, so the owning item stays visible.

The primitives place focus or the highlight before the asynchronous first positioning, when the
element still has its full height. So whenever a limit makes the element smaller, the controller
scrolls the focused or `[data-highlighted]` descendant back into view. It sets the element's own
`scrollTop` and `scrollLeft`, since `scrollIntoView()` could move the page too.

## announcer.ts

The live regions hide themselves with declarations written through the CSSOM
(`el.style.setProperty`) to avoid relying on the `sr-only` class alone. The package ships no stylesheet, so a
region that relied on a Tailwind class would render as page text in any app that does not scan
`packages/view/src`, the scaffolded project included. CSSOM writes also pass a CSP without
`'unsafe-inline'`, which a `style` attribute in markup does not. `sr-only` stays on the element as a
hook for a consumer's own selectors.

The assertive region has `aria-live="assertive"` and no `role="alert"`. With both, NVDA with Firefox
speaks a message twice: once for the changed live text and once for the alert (#451). `role="alert"`
alone is spoken once there, with the word "alert" before each message, and Chromium raises an alert
event for that role whenever its element is inserted, which happens here each time the region moves
into a modal dialog and back. `aria-live="assertive"` alone was spoken once by NVDA with Firefox and
with Chrome. It depends only on the text changing, which is how these regions work: created empty,
filled later. The three variants were not compared in VoiceOver, which reads `aria-live` regions and
said a toast once with both attributes. The polite region keeps `role="status"`: the doubling was
found on assertive messages only, and that role raises no alert event.

Per-consumer live regions would each pick their own politeness, placement and clearing strategy. Two
surfaces reacting to one underlying event (a durable inline error and a supplemental toast for the
same failure) would each own a live region unaware of the other, and a screen-reader user would hear
the failure twice. One shared pair of regions, created lazily and present before any text is written,
removes both problems.

Writing identical `textContent` into a live region often produces no announcement, because to the
browser and the assistive technology the node's text did not change. A user who retries and hits the
same error must still hear it, so `announce()` clears the region and re-writes the message on a short
`setTimeout`: two distinct mutations instead of one no-op mutation. A clear-then-set can still be
dropped when a screen reader coalesces same-tick DOM changes into one batch. The alternative,
appending a varying invisible character such as a zero-width space on each call, accumulates in the
DOM (a growing text node nothing clears) and some screen readers read the character aloud during
character-by-character navigation. Clear-then-set fails more conservatively: it occasionally
under-announces on a coalescing screen reader instead of corrupting the announced text.

Cross-source de-duplication is a separate, coordination problem: two independent call sites
describing one event within a short window should speak once. The de-dupe window (500ms) is much
larger than the repeat delay (50ms), so the two mechanisms do not cancel each other out, and it is
short enough to mean "the same event, described twice, milliseconds apart" rather than "the user
encountered this again".

`assertive` suits only time-critical, interrupting conditions, such as a session about to expire or a
deletion about to commit by itself. For most errors, including the durable-error-plus-toast
case, the right answer is a durable surface the user can return to and re-read, with a `polite`
announcement, or none when the durable surface's own appearance is the announcement. Use `assertive`
only when missing the interruption would cause real harm. Mere inconvenience does not qualify.

The no-document guard makes the module safe to import and call in SSR and in tests that run in the
repo's default `node` environment.

Modal dialogs. While a modal `<dialog>` is open, a region under `<body>` is inert, and Chromium and
VoiceOver leave it out of the accessibility tree, so nothing written into it is spoken. While an
`DialogElement` modal is open the pair lives inside the topmost one and returns to where it was when
none is; the decision and the shared open-modal registry are under `overlays/toaster.ts`.
Placement stays in `ensureRegions`, which runs on every `announce()` and on every open or close, so a
region is in its destination, and empty, before the clear-then-set step writes into it. A move
between connected places keeps the de-dupe state, since the text was spoken where it was; only a
region that left the document resets it.

Messages at the same time. The region holds one write, and a write that replaced a pending one would lose a message nobody has heard: a "Saved" toast and the spinner of the reload it triggers land in one task. A message that arrives while a write is pending joins it, and the region then holds both, in order. A message after the write replaces the text, as the screen reader has already been told about the change.

A new page. While a page loads, and for a second after, messages wait and are then written together. VoiceOver with Safari does not listen to live regions until it has taken in the page: on hosted macOS runners it never said a message written as the page was built, whether through `announce()` or a plain `role="status"`, and always said one written 500 ms later (#458). The second leaves room for a larger page. NVDA says both. The wait is read from the navigation entry, which a DOM simulation does not have.

Mounting ahead. The first `announce()` creates the regions 50ms before its text, which may be too short for a screen reader to notice them first. `mountAnnouncer()` lets an application, or a component that will speak later, put them in the page early. It is a call and not a module side effect, so importing the module stays free of effects.

## context.ts

A request no provider answered waits for a `context-provider` announcement. The waiting consumers of
one root node (the document, or the root of a detached tree) share one listener for it, which is
added with the first waiter and removed with the last, and offers each announcement to every waiter.
The alternative, a listener per consumer, was the first shape: it cost one document listener for
every part that legitimately never gets a provider, such as each standalone `sb-toggle` on a
page, and each of them re-read the same event. The other alternative, one document listener installed
at import time like `@lit/context`'s `ContextRoot`, would cost every page that imports the module
and break `sideEffects: false`. The shared listener is the middle: a waiter costs one set entry, and
a page with no waiter has no listener and no state. The registry is a `WeakMap` keyed by the root
node, so it holds no consumer past its tree, and it is the one place the module keeps state outside the DOM.

## custom-states.ts

A `data-*` attribute is the right styling hook for state but the wrong channel for state the element
owns, because anyone can write it. A consumer, a stray `querySelectorAll` sweep or a userscript could
set `data-selected` on an unselected option, and the option would paint as selected while the
element's real state said otherwise, with no way for the element to notice or refuse.
`ElementInternals.states` (Baseline newly available since May 2024) is the platform's answer: the
`internals` handle is private, so `states.add('selected')` is reachable only from inside the element,
and setting `data-selected` from outside changes nothing that renders.

A `CSSStateSet` is a `Set<string>`: a state is present or it is not. There is no
`data-state="open"|"closed"` equivalent, so a valued pair collapses to its "true" side, the way
ADR-0008 §2's bare-presence booleans behave.

The `#present` record exists because some DOM simulations lack the platform API: jsdom 29 has no
`ElementInternals.states` (`'states' in internals` is false, so `.add()` would throw) and happy-dom
has no `attachInternals()` at all, so the shared handle is `null` there (see
`AriaDefaults.internals`). The record keeps `has()` the same in those environments as in a browser,
for tests that run under either, and nothing outside the element can write it. The record cannot
prove `:state()` matches; that needs a real engine. The view suites run in Vitest Browser Mode, and
`custom-states.test.ts` checks `matches(':state(open)')` there.

`CustomStates` takes an accessor rather than a handle because `attachInternals()` may be called at
most once per element: the host's single handle is owned by `AriaDefaults.internals`.

## declared-element.ts

The published elements share one base class because ADR-0041 gives them one contract: options as
attributes and properties, one render per task, an authored control or a rendered one. `defineView` is
not that base. Its `state()` and `template()` closures and its projected children serve an application
component, while a published element is a class with methods, form callbacks and children that stay the
author's. What the two have in common is shared as code: the attribute conversion
(`define-view-attributes.ts`), the replay of writes from before the upgrade (`upgrade-properties.ts`,
`define-view-inputs.ts`) and the wait for the parser (`parser-wait.ts`).

**Options are plain values in one map per element**, and not a signal each as in `defineView`. A button
has a dozen options and a page can have a thousand buttons; nothing outside the element subscribes to
one of them. The accessors are on the prototype, so an instance pays only for the options that are set.

**A write asks for a render, and the render reads everything.** `decorate()` and `template()` describe the
whole result for the options as they are now. That makes the order of writes, a late control and a host
that rewrites an attribute one case: render again. Records of the element's own DOM writes are dropped
with `takeRecords()` after each render, so an observer callback always means that the host did something.

**An invalid property value is treated like an invalid attribute.** Text goes through the same parser from
both sides, so attributes, properties and the factory cannot disagree. A framework that clears a
property with `null` or an empty string gets the default.

**The additions to an authored control are recorded** (`element-additions.ts`). For `class` and
`aria-describedby` the record is the set of names the element added. A host that rewrites the attribute
drops at least one of them, and everything in it is then the host's. For other attributes the record is
the value the element wrote: any other value is the author's, and a write of the same value, seen as a
mutation record, makes it the author's too.

**What the element renders ends at a comment of its own.** lit-html clears a part from its start to its
end node. Without an end node that is the end of the tag, and with it every child the host appended
later.

**The checks run in a microtask after the render**, so children that Angular appends and properties that
a framework sets one at a time are there. They are in `declared-element-checks.ts`, which a production
bundle drops.

**A label's click is told from a click on the tag by its place.** The platform sends the click of a
`<label>` to the labelled element with the coordinates of the pointer, which are outside the element's
box. The event carries nothing else that Chromium, Firefox and WebKit agree on.

**The mount cost is counted**, in `packages/ui/src/declared-mount-cost.test.ts`. An element that can take
an authored control has one `MutationObserver`, also in the rendered form, because the host may append
the control later. Per element, before and after the two elements were declared this way:

| Element              | Observers | Listeners | Attribute writes | Elements |
| -------------------- | --------- | --------- | ---------------- | -------- |
| `sb-button` before   | 0         | 2         | 2                | 2        |
| `sb-button` rendered | 1         | 2         | 3                | 2        |
| `sb-button` authored | 1         | 2         | 2                | 2        |
| `sb-switch` before   | 1         | 5         | 11               | 4        |
| `sb-switch` rendered | 1         | 3         | 11               | 4        |
| `sb-switch` authored | 1         | 1         | 4                | 3        |

## define-element.ts

`customElements` is one global browser registry, a platform constraint rather than a StateBloom
limitation. A page that already owns a tag, or two StateBloom versions on one page, would throw
`NotSupportedError` on a second `define`; `defineElement` does not let that error escape.

The dev/test default throws because an unexpected collision there is always a real bug. The repo's
dev server reloads the full page on any edit to a registering module rather than hot-swapping the
class, so no everyday HMR case trips the throw, and the opt-in state-preserving HMR path for
`defineView` routes a hot swap around this function entirely. The default therefore stays a
true-collision detector with HMR enabled (see ADR-0006 §2). The production default warns
and keeps the first registration so a collision never crashes a production render; the cost is that
there is no exception to catch, only a `console.warn` that is easy to miss. The consumer-facing
statement of this behavior is in the README's "If `sb-*` collides with something else on the page".

There is exactly one process-wide prefix, with no prefix per application instance:

- Multiple instances of one version are correct without a per-instance prefix. Two application
  roots from the same bundle share this module and call `defineElement` with the same constructor,
  which is an idempotent no-op. They want the same tags because they are the same components;
  distinct prefixes would register identical code under N tag names for no benefit.
- Multiple versions on one page are the real gap, and a per-instance prefix option would not
  close it. Two versions are almost always bundled separately, so each ships its own copy of this
  module with its own `currentTagPrefix`, and version B can already get a distinct prefix by calling
  `setTagPrefix` at its own bootstrap. The collision goes away only when the two prefixes
  differ, which needs coordination between separately authored bundles that cannot read each other's
  config. No local API can provide that; it is a deployment contract.
- The same version loaded as two module copies has two distinct constructor references for the same
  class, so the collision path runs. Deployment hygiene must fix this; an API cannot.

Per-instance prefixing is not provided. Making `tag()` resolve per instance would mean threading a
prefix or resolver through every template call site in the component tree, a large change with no
consumer to design against. ADR-0006 applies the same scope rule to scoped registries, the stronger
shadow-DOM isolation tier. The question reopens when a consumer needs per-instance tags.

## define-view-callback-collision-check.ts

Every measured host turns an `on*`-named prop into an event subscription. React 19 and Svelte 5 strip
`on` and subscribe to the verbatim remainder (`onCountChange` becomes `CountChange`), Vue 3 hyphenates
it, and Solid lowercases it. Angular rejects `[onCountChange]` outright (NG0306), but the
`(CountChange)` binding its own error message proposes is the React and Svelte derivation again. The
element's property stays at its declared default, with no warning and no type error.

An unconfigured optional callback is the common case. A check that warned for it would be ignored,
so the check stays silent unless a derived-name listener exists.

The override sits on the definition's own prototype and is installed only for a definition that
declares a callback-property, which is rare: no published element takes one. Elements report through
events (ADR-0041). React 19, Vue 3, Svelte 5, Solid 1.9 and Angular 22 all register a custom
element's listener by calling `element.addEventListener(...)` directly, so every measured host path
reaches the override. The callback-prop interception case in `examples/framework-interop-conformance`
drives the positive arm through each real host, because a hand-written listener would only prove that
the override sees itself.

The blind spot is a listener registered before the tag is defined: it lands on the plain pre-upgrade
`HTMLElement`, and while the upgrade keeps the listener, the registration has already happened.

A production bundle folds the guarded call away and `"sideEffects": false` drops the module, so the
check adds no public surface, only a console warning in development builds.

## define-view.ts

The template receives the object `state()` returns rather than a separate "api" argument. A
`Signal<T>` is a callable read that also carries `.set`, so the signal itself is the write API and
there is nothing extra to thread through. This is the Solid-style colocation argument: state and the
handlers that mutate it live in one lexical scope, in one file.

Light DOM means host CSS applies and there is no encapsulation boundary to configure. The `shadow` option
is the exception an author asks for; see `shadow.ts` below.

Registration happens inside the `defineView(...)` call the consumer writes, which is reachable code a
bundler cannot tree-shake. A module-level side-effect registration risks the "silently never
registered" failure that ADR-0006 §3 calls out as worse for open-source consumers. The
guard in `defineElement` makes a double define of the same class a no-op rather than a
`NotSupportedError`.

`props` supports string, number and boolean inputs: the web platform's attribute-coercion set.

Controller hosting lets `RovingTabindexController` and `AnchorController`
attach directly, without falling back to the element, `mount*` and options split. Because
`requestUpdate()` bumps a tick signal the render effect reads unconditionally, an ordinary signal
write and an explicit `requestUpdate()` both go through the one effect.

The render scheduler makes the trade a production `requestAnimationFrame` `MountHost` makes for frame
coalescing: cheap template construction runs on every write, and expensive DOM patching runs once
per flush. The template must still run synchronously because running it is what re-establishes the
effect's signal subscriptions; deferring it would stop tracking future writes. A signal lit-html
reads while committing (a `guard` or `repeat` callback, a custom directive's `render`, a `ref`
callback) is a dependency too: the render effect tracks it when the commit runs inside it, and a
deferred commit runs inside a reaction of its own, released by the next render and on disconnect,
whose only job is to re-run the render effect. Both schedulers therefore track the same reads, for
every directive, without a per-directive wrapper. Because a commit can
be deferred, `updateComplete` is not an already-resolved promise: `requestUpdate()` opens a pending
promise the deferred commit resolves, like `MountHost`'s own `resolveUpdate` pattern, with the same
settle-false on disconnect. The demo counter does not use a scheduler because it has no per-keystroke
or per-frame cost to coalesce; a combobox- or grid-like `defineView` primitive is where it pays off.

`state()` owns the effects it creates (ADR-0045 §7). `ownEffects` in `signals.ts` puts the list of disposers of
the element in the place where a running effect would be, so the dispose of each new effect lands in that list
beside what `host.addDisposer()` registers. There is no second teardown path: a removal, a hot update and a
`state()` that throws all run that one list.

`state(props, host)` receives the host so a floating-primitive factory can create its own
controller, for example `new AnchorController(host, {...})`, and the whole primitive stays behind one
`defineView({...})` call with no controller wiring at the call site that constructs the element.
`template()` does not receive the host: it stays a pure view function of state and props, and a
controller that needs to react to a render uses `hostUpdated` instead.

The two dev-only seams, HMR and the instrumentation target, are reached through bindings
(`viewHmr` in `define-view-hot-steps.ts`, `viewInstrumentation` in `define-view-element.ts`) assigned in a bare
`process.env.NODE_ENV !== 'production'` branch. A `hook !== null` check alone is insufficient: a hook
slot is a `let` binding its setter writes, and a bundler cannot prove a `let` stays `null`, so a
null check keeps everything behind it in the bundle. Folding the branch is what removes the seam's
code: the HMR steps, `createInstrumentationTarget` and the inspection helpers
(`define-view-inspection.ts`). An element method that built the target was rejected for the same
reason: bundlers keep every member of a class they keep. `define-view-hmr.prod-bundle.node.test.ts`
checks both seams with esbuild and Vite. A page with no `process` at all takes the development
posture for both seams, so HMR and devtools keep working on an unbundled page.

## flush-trace.ts

Scheduled-render spans need `@statebloom/observe`, and observe imports `@statebloom/core`. A static
import from the render hosts would make every page that loads the package without a bundler map
both packages, although spans never turn on without `process`. The span code is therefore loaded
with a dynamic import inside the same bare `process.env.NODE_ENV` branch as the other dev-only code:
a production bundle drops it, and a page with no `process` never requests it.

The cost is a start-up window. The import starts when the module is first evaluated and settles
after the importing modules have run (or after a fetch, where the span code is a separate file), so
a render scheduled from a traced op before then renders untraced and its `view:flush` and
`view:commit` spans are lost. A top-level `await` would close that window, but it was rejected: it
makes every importer of the package wait on the load, and a bundler that targets an environment
without top-level `await` (esbuild with `target: 'es2020'`, for one) refuses to build the package.
`flush-trace.test.ts` pins both sides of the window.

## icon.ts

The registry is module-level because there is one visual design system per page: every `icon()` call
site wants the same catalog, whichever part of the application mounted the element that renders it. A
per-instance factory would only make every instance re-register an identical map. Two catalogs on one
page is the multi-version case described under `define-element.ts`: each version ships its own
bundle and its own copy of the registry, so no extra API is needed. Registering a catalog at module
load is acceptable because it only stores catalog data without registering custom elements, and a
production bundle already needs every icon name.

An unregistered name is a real runtime case for a string-keyed registry: a typo, or a caller on a
bundle whose catalog lacks the name. Throwing in dev and test surfaces it at the first render instead
of shipping a blank icon. Production only warns because no telemetry hook exists for the package to
route through (`latency-budget.ts` takes the same position), and the blank `<svg>` keeps the layout
of a real icon so no element is broken or missing.

Right-to-left mirroring is done in CSS rather than by naming an RTL counterpart per entry. `icon()`
never sees an element, so it cannot read a direction (design-system-authoring.md §5j rule 5); naming
a counterpart would push the direction read back onto every call site, and a glyph chosen at render
time goes stale when `dir` changes until something re-renders. A selector is resolved by the browser
per element: it follows `<html dir>`, any ancestor's `dir`, a nested `dir="ltr"` island and a live
`dir` change, with no script and no re-render.

The selector is `[dir=rtl] .x:not([dir=rtl] [dir=ltr] *)`. `:dir(rtl)` would be exact, but a CSS
minifier targeting a browser without it (Vite's default does) rewrites it into a `:lang()` list, so a
page with `dir="rtl"` and `lang="en"` would mirror nothing. Tailwind's `rtl:` variant also matches
inside a `dir="ltr"` island of an RTL page, so it would mirror exactly the icons that must not mirror.
Setting an inherited custom property on `[dir]` would resolve any nesting depth, but needs a global
stylesheet that a consumer of this package alone does not load.

The mirror sits on an inner `<g>` because the `<svg>` carries the caller's `class` escape hatch, and
any `scale-*`, `transform` or `animate-*` utility there would overwrite a mirror on the same element.
On the `<g>` the mirror lives in the glyph's own coordinate space and composes under whatever the
caller does to the box. As a consequence, a ±90° rotated directional chevron points the other way
vertically under RTL, which is why a disclosure chevron swaps names instead of rotating.

Lucide draws each arrow and chevron pair as reflections across the viewBox's vertical centre line
(x = 12), and round caps and joins are mirror-symmetric, so a mirrored `ArrowLeft` is exactly
`ArrowRight`'s geometry. A glyph whose opposite is drawn differently must not be marked; a call site
that needs a different glyph in RTL swaps names.

The selector reads only `dir="rtl"` and `dir="ltr"` attributes, two levels deep: `dir="auto"`, the CSS
`direction` property and `rtl` inside `ltr` inside `rtl` do not mirror. §5j tells consumers to set
`dir`. The README's "Icons: directional entries under right-to-left" covers the consumer side.

## keyed-map.ts

`virtual-list.ts` does not use `keyedMap`: its pool keys identify slots (window positions) independently
of row identity, and `renderWindow()` writes a recycled slot's `data`/`pos` signals by index.

`virtual-list-identity.ts` is rank-to-id remapping across a window delta for the roving cursor, range anchor,
selection set and open editor. It holds no signals, owns no per-key state, and answers a different
question ("what rank does this id now sit at") from this module ("what is the current live value for
this id"). There is no identity logic to share.

`fromObject` is the static case: one signal per own enumerable key of a plain object, the key set
fixed at construction, nothing to dispose. `keyedMap` is the dynamic case: keys appear, disappear and
reorder, and a removed key's signal and derived effects must be torn down. The two belong to the same
family, but their disposal and liveness models differ, not just their call shape, so one helper would
serve neither well.

`source` is typed as a zero-argument callable because its only read is the tracked call inside the
source-watching effect; the module never calls `.peek()` on it. A `Signal`, `ReadonlySignal` or
`Computed` satisfies it, and so does a plain function that reads signals.

The owner scope exists because an `effect()` created while another effect runs is owned by it and
disposed on that effect's next run, and `onCleanup()` throws unless a reaction is running. "Removing
a key tears down its derived effects" therefore needs the mapper to run inside a scope that lives
exactly as long as the key:

```ts
const ownerDispose = unowned(() =>
  effect(() => {
    mapped = untrack(() => mapper(valueSignal, key));
  })
);
```

Nothing inside the `untrack()` block is tracked, so the effect has an empty source set and can never
be re-marked dirty. `untrack()` suppresses only `currentObserver` and preserves the running reaction, so
`onCleanup()` inside the mapper still attaches to this effect and effects the mapper creates are
owned by it; the two must not be conflated. Keys are created while the source-watching effect runs,
and without `unowned()` every key's scope would be torn down by the next source update instead of by
its removal. The owner effect is created only when a mapper is given, so the bare-signal form pays
nothing for it. `dispose()` on the map is explicit because a `KeyedMap` is a value the caller holds,
like any other `Dispose` the module returns.

A duplicate key makes identity meaningless: which record does `get(key)` return, and which one's
signal does a later update land in? Last-wins would hide a real data bug behind a map that only looks
like it works. Validating the whole incoming key set first means a duplicate-key source never leaves
the map partly synced.

Without `options.equals`, a source that rebuilds its item objects on every update (a `computed()` that
maps or filters into fresh objects) would notify every live key on every update, the per-key
isolation cliff the combinator exists to avoid. There is no `name` option because there is no single
node identity to label the way `signal`, `computed` and `effect` have one.

Each entry object is built once in `createRecord` and reused across structural rebuilds, so a consumer
diffing entries by reference sees churn only for keys that entered or left. Reordering preserves
the references of surviving keys.

`get` reads the plain `records` map and never touches a signal. That matches `Signal.peek()`'s
contract and is the right default: a caller reaching for an entry synchronously, from inside a
reaction that already tracks `entries()`/`keys()` or from non-reactive code, should not take a second
subscription per lookup.

The sync order (validate, update values, remove keys, then write the structural signal) means that
when the batched structural notification fires, every surviving key's value is current and every
removed key's owner scope is torn down. `batch()` hides most of this from an ordinary subscriber, but
not from a `peek()` or `get()` called synchronously from inside another effect mid-sync.

`keyed-map.test.ts` exercises the mapper form: a value change on one key re-runs only that key's
effect and leaves every other row's untouched. Why the export has no caller in this repository is in
the README's "Why `keyedMap` is here".

## async-resource.ts

One function writes `status`, `data`, `loading` and `error`, in one `batch()`, from one `AsyncState`. No code
of a caller runs between the writes, so not even a `peek()` can see them disagree. Computing the three from
`status` would say the same with one signal, but `/async` does not load `computed()` otherwise, and it would
add about 1 kB of gzip to an entry of 2.5 kB. ADR-0045 §8 has the decision on the union.
Written this way, `status` moves the budget of `/async` from 2,500 to 2,600 bytes.

- Whether there is earlier data is the presence of the field and not its value, so a fetcher that
  resolves to `undefined` has succeeded. For the same reason a rejection with `undefined` is an `error`.
- A run that supersedes another keeps the same status object, so nothing is notified: `loading` did not
  change either.
- `dispose()` writes nothing, so `status` stays `loading` or `refreshing`, as `loading()` stays true. A
  component that goes away has nobody left to tell, and an `idle` with earlier data would be a seventh kind.
- The type comes from `@statebloom/core` with `import type`, so `/async` loads no more than before. The
  module writes the objects itself: the constructors of core would be a runtime import, which a page
  with an import map would have to resolve.

## lazy-component.ts

The README's "Lazy loading and code-splitting" states why this is library code and why `load()` is
deduplicated rather than cancel-and-restart. In more detail: `createAsyncResource`'s `run()` aborts
the prior in-flight attempt on each call, the right model for "the newest request wins" (a search box
re-querying on each keystroke). For a loader that also registers a custom element, superseding would
abandon the first attempt's registration mid-flight while a second attempt registers the same tag
again, the duplicate-registration collision this primitive exists to prevent.

The module composes `createAbortHandle` directly rather than holding an internal `AsyncResource`.
That keeps the gate's states in one local variable instead of two overlapping "is something in
flight" structures (the dedup state and `AsyncResource`'s abort-and-restart state) kept in sync by
hand.

`loader` is awaited inside the primitive's own try/catch, so a synchronous throw from the author's
`defineXyz()` call (a `defineElement` collision under the dev/test default) becomes a rejected promise
and reaches the same `error` signal as a 404'd chunk or a network error. `lazy-component.test.ts`
covers this with a real registration collision.

A bare dynamic `import()` cannot be aborted, unlike `fetch`. The `AbortSignal` passed to `loader`
lets a well-behaved loader cooperate, for example by checking `signal.aborted` before calling its
`defineXyz()` factory so it does not register a component nobody wants. A loader that ignores the
signal still resolves, so the primitive discards a late result (never committing it to `data`,
`error` or the success cache) and rejects the disposed caller's promise rather than leaving it
hanging or resolving to a value nothing reflects.

`dispose()` does not reset the gate to `idle` itself; `runAttempt`'s catch block does, once the
disposed attempt settles, at least a microtask later and, for a loader that ignores the signal,
whenever its promise settles. If `dispose()` reset the gate eagerly, an immediate `load()` would start
a new attempt that races the old attempt's completion handler: whichever settled second would
overwrite `state`, and on a late success `data`, with stale information. Serializing through the old
attempt's settlement avoids that, at the cost of "fresh" meaning "fresh once the old attempt has
finished rejecting".

## messages.ts

A published library cannot depend on an application's i18n, so the text the elements bring themselves
sits behind one catalog. Before it there were two providers for six strings, each with its own "render
again" function, and about sixty strings an application could only reach through an option of one
element, or not at all.

**The type is in one place, the English is not.** A module with all the English would be simple, but a
page that loads modules without a bundler, or a route that shares a chunk with others, would fetch the
text of every element. Each element therefore hands its own English to `messageSource()`, and the
interface is what all of them have in common. `messages.prod-bundle.node.test.ts` in `@statebloom/ui`
checks which text a bundle has. `@statebloom/ui` adds its groups to the interface by declaration merging:
one `MessageCatalog` covers what a program uses, and this package knows nothing of the other.

**The provider is a function behind a computed value.** It runs again when `messageLocale` or a signal it
reads changes, so a translation that loads later needs no second mechanism, and a render that reads ten
messages does not run it ten times. A plain table of languages would have to define fallback (`de-AT` to
`de`), which the application knows better.

**Elements subscribe, templates track.** An element renders from one shared effect, which exists while an
element with text is on the page, and reads its text untracked, so an effect that sets its options does
not run again for a new language. A template function such as `pagination()` has no life of its own: its
read is tracked by the view that calls it.

**A group is complete or absent.** `provideMessages()` takes some of the groups, and `tsc` reports a
missing message in each. A `Partial` inside a group would hide exactly the omission it should report.
Only the `messages` of one element are partial.

**The development report looks at reads.** SB407 wraps the text in a proxy and reports the first English
message that something reads. A check of which messages exist would accuse an application that sets every
text it shows through options. Only a page in another language pays for the proxy, until the report.

`pnpm check:built-in-text` keeps text out of the other modules.

**The reactive part loads with the translation.** The catalog follows a change through `signal`, `computed`
and `effect`. Nothing changes the text of a page that uses neither `messageLocale` nor `provideMessages()`,
so a production bundle of a single `<sb-input>` drops all three, about 1.8 kB gzipped (#664). The
two signals are made by `followed()`, which puts the translator in place. Its calls are marked pure, so the
bundler drops them with the signals.
The budget of `@statebloom/ui/input` holds the size, and `messages.prod-bundle.node.test.ts` in
`@statebloom/ui` that a bundle with either export still follows a change.

## radio-group.ts

The radio group lives at the package root and is exported from `/primitives` rather than `/overlays`
because, unlike Select, Menu and Combobox, it has no popover or anchoring.

Radios the author wrote inside it (ADR-0041 §4) replace all of that: the platform moves, checks and submits
them, and an `<sb-radio>` around one registers nothing and only mirrors its state, which is why the Root
listens for `change` and form reset. The mirror does not see a script that writes `input.checked` itself.

A radiogroup moves real DOM focus among its radios, per APG, rather than using Select's
`aria-activedescendant`. Checked state follows arrow focus, so there is no separate highlight step like
Select's listbox. `RovingTabindexController` can be given a radiogroup's roles, but it has no
selection of its own: its arrows clamp at the ends and mark the focused item, and it knows nothing of
an unchecked group, a disabled radio or a `change` event. `MenuElement` hand-rolls its own model
inline for similar reasons, and this module does the same.

The Root is form-associated in the same way as Select, through `formControl()`. Both filter only the submission, to values a registered, enabled item carries:
clearing `value` instead would lose a value written before its items register, or one whose item is
disabled for a while.

The Root handles a key only when it comes from a radio or the radio's decorative content (an icon, a
label span). An editable control nested inside a radio (an "Other" text field, say) is treated like a
control placed in the group outside the radios: its keys and clicks belong to it, so typing a space
or clicking into the field neither selects the radio nor moves focus. Editable means an `input`,
`textarea` or `select`, a `contenteditable` region, or a form-associated custom element
(`editable-control.ts`). A native `<label>` follows the same rule: clicking interactive content
inside a label does not activate the labelled control. `toggle-group.ts` shares the rule.

## reorder.ts

**Why a move is held.** An application may show a new order much later than the key press: a server decides, or a
framework renders in the next frame. Three presses of Alt+ArrowDown have to move an item three places in any
case, so each one counts from the order with the earlier moves in it. Nothing is drawn from the held moves. With
a local store the page shows the move in the same frame, and a list that looked reordered before its data was
would have to put every item at a place the element cannot compute for an author's layout.

**Why the item before it says that an item is in its place.** An index changes when items come and go, and the
two neighbours of a move can be gone by the time it is answered. The nearest item before it that both orders have
is always there, or there is none and the item is the first.

**Why every held move ends together when one fails.** Each was counted from the order that the earlier ones gave.
The application may have placed a later item next to the refused one, which changes nothing on the page, and its
move would then wait forever. Letting go too early costs one thing: the next press counts from the page, which is
what the user sees. Holding too long makes an item jump two places. So each doubtful case lets go: other items
changed places among themselves, an answer arrived before the one to an earlier move, or an item went to a place
nobody asked for. `reorder.property.test.ts` plays random answers, refusals and foreign changes against it.

One case cannot be seen: an answer that somebody else undoes before the page has shown it. The move stays held
until the list changes again or its `commit` rejects.

**Answers out of order.** `commit` runs for each move at once, so its promises can settle in any order. The last move
of an item says where it goes. When an earlier one rejects, the last one stays held and nothing is announced, because
its place does not depend on the earlier one having been stored. When the last one rejects, every held move ends, and
a later rejection of an earlier one is silent: the user has been told. A promise that resolves ends nothing. The store
may have the move while the page still shows the old order, and the next press would count from there.

**For a pointer and the virtual list.** `moveItem()` takes a position, so a drop is one call, and the virtual list
can hold a dropped row through the deltas that still show the old order. With nothing held, `showOrder()` keeps
the array it was given and does no work for its length.

## reorder-window.ts

`reorder.ts` walks the whole order a few times for each move, which is right for a list that is all on the page. With
100,000 rows in memory a press would take many times a frame, and with a window of a larger result there is no whole
order to walk. A move changes nothing but the rows it passes, so the rows around both places and at both ends are
enough. Whatever lies between them is one name in the order, which counts as many rows as it stands for.

**Why a name carries the row after it.** The names must not say that two gaps are the same when they are not: a row that
waits is put back after the item it follows. The gaps at the two ends have fixed names, since "before all others" stays
true however many rows are loaded there.

**Why Alt+ArrowUp stops before a gap.** A row put right after one could later not be told from one further up in it. It
happens after 64 unanswered presses, or at a row that is not loaded, where the grid asks for more rows anyway.

`reorder-window.property.test.ts` plays moves and late answers against the whole order.

## reorder-menu.ts

The handle and its menu are the same for a list and for a grid, so they are one module. What differs is given: which
node is the handle of an item, and where the focus goes back to. A list gives it to the handle and a grid to itself.

## reorder-list.ts

**Why it is in this package.** It stands on `menu-tree.ts`, which is internal here, and the grids share
`reorder.ts` and the menu with it.

**Why one menu for the list.** A `<sb-menu>` for each item would render four hidden choices per item and keep a
controller for each. The choices are the same for every item but for which of them are unavailable.

**Why the handle is a button the element adds, or the author's.** A plain page gets by with one attribute for each
item. But a framework that sets the text of an `<li>` (`textContent`) removes a button it does not know, and the
element has to put it back. An author who wants the button elsewhere, or whose framework does that often, writes
it. A list has handles of one kind: an item without one between authored handles is fixed on purpose.

**Why an authored handle has `hidden`.** Before the element is defined, or when it never is, the button would do
nothing. `hidden` works in plain HTML without a style sheet and under any policy. A `:not(:defined)` rule alone
needs a style sheet that loads. `pre-upgrade.css` keeps the space of such a button with an
empty box in its item, so the list does not move when the element is defined. The element takes the attribute off once, when it takes the button as a handle.

**Why no mode in which the keyboard lifts an item.** Space to lift, arrows to move and Space to drop is the pattern of
drag-and-drop libraries. It has to be explained, a screen reader in its reading mode takes the arrows, and Escape
has to undo several moves. A move for each press needs none of this.

**Why `aria-keyshortcuts` and no hidden instructions.** The attribute is made for this, and the menu shows the keys
beside its choices. A description on every handle would be read for every item.

**The focus.** An engine drops the focus of a button whose `<li>` is taken out and put in again, and a framework
that reuses nodes leaves it on the button of another item. The element remembers the id of the item whose handle
has the focus and corrects both in the observer's callback, before the next frame. It lets go when the user goes
elsewhere. When the item itself is removed, the focus goes to the one that took its place.

**Rejected:** moving the nodes itself (React and Vue then work on nodes that are not where they left them), a
`role="listbox"` or a grid (the author's list stays a list), and Alt+Home and Alt+End (Alt+Home opens the home
page in browsers on Windows).

**A save that failed.** The page says why, and the element which item: one tint, and the slide back from where the
move had it. The application may show the old order before it rejects, in between or after, and the element moves no
node. So it keeps the failed move until the item is no longer beside the neighbors the move gave it, and computes
the way back from the rows as they are then (`landingOffset()`, `shiftOf()`), with nothing measured before. A move
the page never showed is tinted where it is. A cancelled `item-move` is a refusal of the application's own, at once,
and is not tinted.

## reorder-drag.ts

**Why the gesture and the places are apart from the nodes.** Which events end a drag is the part that goes wrong, and a
property test can play any sequence of them. The virtual list has other nodes and the same gesture (#1160, step 3).

**Why there is a phase `spent`.** After Escape or a second finger the first pointer is still down, and its release over
the handle is a click, which would open the menu. So the release is waited for. In that phase there is no capture and
nothing is prevented, and the next press anywhere ends it when the release never comes.

**Why a row is passed at its middle, by the edge in front.** With the middle of the dragged item, a tall item would have
to go far past a short one before they change places. The rows are compared where they are without the drag, so a row
that moves away cannot change the answer.

## reorder-pointer.ts

**Why Pointer Events and no HTML drag and drop.** That has no touch support in Firefox for Android (Mozilla bug
1764177), draws a picture of the item that no style reaches, and hides the pointer's position in some engines.

**Why the capture is on the element and starts with the drag.** A node that is moved or removed while it has the
capture loses it, and an application may render in the middle of a drag. Captured at the press, the click of a tap
would go to the element and not to the handle.

**Why the Web Animations API and no `style`.** A framework may own the `style` attribute of the item and write it
again. An animation is beside it, wins over a transition of the author's, can be read in the middle of a slide
(`getComputedTiming().progress`), and is gone after `cancel()`.

**Why places count from the list, and are measured once.** One read per frame, of the top of the list, covers every
scroller around it, the wheel, and content that arrives above. That read is at the start of a frame, when the layout is
clean. `pointermove` reads and writes nothing but a number.

**Why the translations stay after a drop.** The application may show the order in the next frame or after a server has
answered. Without them the item would jump back first. When the nodes change, each row goes on from where it was
seen last, whether the application moved the nodes, made new ones or wrote new content into the old ones. When
another drag starts before the answer, the first item shows at its old place again.

**Why a surface.** The rows of a plain list are measured. Those of a grid are known from its row model, and asking the
browser would make it lay out the page in the middle of each scroll. So the pointer asks a `ReorderSurface` for places,
and with computed ones a row that stays in its host keeps its animation while others come and go around it.

**A press that is not noticed.** WebKit on macOS announces a press after a drag of selected text with a `pointermove`
(`press-start.ts`). Hearing it would take a listener for every move over an idle list. That one press opens the menu
and does not drag.

**Size.** Dragging adds about 3.3 kB of gzip to `/reorder-list`. It is not loaded on demand: the first press would
wait for the network.
Marking a failed save adds about 0.4 kB, and the budget went up by that.

## resizable.ts

The element is the counterpart of shadcn's `Resizable`. It lives at the package root, beside the other
compound primitives, because a splitter has no popover or anchoring.

The handle is looked up with `:scope >` and `:scope > * >` so a consumer may wrap the gutter for
styling, while a nested `<sb-resizable>` inside a pane can never be mistaken for this one's handle.
Parts may exist before the host connects (a template clone, a framework that builds children first)
or arrive afterwards (the HTML parser fires `connectedCallback` at the start tag; Svelte and Solid
insert the parent first). The parser may yield between two parts, so the element waits until the handle
and both panes are there. Before that it sizes a pane that has arrived and generates no step buttons,
because the authored ones may still follow.
The observer is disconnected both when wiring succeeds and on removal, so
no observer outlives either event, and a host that never receives its parts stays inert rather than
throwing. Moving the element (a reorder, `cache()`, drag-and-drop) keeps the live value because the
authored `value` is read on the first connect only.

`orientation` follows ARIA rather than shadcn because the attribute's job is to be
`aria-orientation`: one vocabulary, no translation layer. shadcn's `direction="horizontal"` describes
the layout axis, so anyone porting a shadcn layout must swap the word.

WCAG 2.2 SC 2.5.7 (Dragging Movements, AA) requires that dragging functionality be achievable with a
single pointer without dragging. Keyboard support does not satisfy it: a touch-only user has no arrow
keys. The Understanding document's worked example for a slider, increment and decrement buttons, is
what the element ships: each click moves the separator by one `step`, reaching every position the
drag can reach. Generating them when the consumer authors none makes conformance structural. A
consumer that authors its own `[data-resizable-step]` buttons (for styling and real localisation)
gets those wired instead; the generated pair provides minimum functionality without prescribing style. ARIA 1.2 gives a
focusable `separator` "Children Presentational: True", the same class as `button`, `slider` and `tab`,
so a focusable control nested inside it is invisible to assistive technology and fails axe-core's
`nested-interactive` rule. The buttons therefore go after the handle in the handle's own parent. They read
decrease, then increase, in DOM and tab order, beside whichever one the consumer authored. At a
bound a button takes `aria-disabled` rather than `disabled`, which would drop focus from the button
the user is pressing; the element never overwrites an `aria-disabled` the author wrote, and a button
the author marked `aria-disabled="true"` does nothing.

A custom element with no role has the implicit `generic` role, on which `aria-label` is prohibited
(axe-core `aria-prohibited-attr`), so the natural `<sb-resizable aria-label="…">` authoring would ship
an ARIA violation without the `group` default. A focusable separator is what makes the handle a
splitter rather than a decorative rule. `aria-valuetext` (`"30%"`) keeps the bare number from being
read as an abstract scalar. A nameless splitter is a real defect, and propagating the host's name to
the handle makes one label sufficient.

Arrows on the other axis are not handled and not `preventDefault`ed, so the page still scrolls as the
user expects. Collapse is supported because APG names it, it is the one splitter affordance with no
drag equivalent, and it costs one remembered number. The memory is dropped as soon as the separator
moves by other means, because restoring a position the user has since abandoned would be worse than
not restoring at all.

Only the inline axis is direction-sensitive (design-system-authoring.md §5j rule 4; the model
`overlays/menubar.ts` follows). Under `dir=rtl` the primary pane renders on the visual right,
so ArrowLeft grows it. The pointer-to-percentage math reads a physical `clientX`, which CSS cannot
fix; `ui/slider.ts`'s header describes the same constraint. Direction is resolved per interaction
because a runtime `dir` flip or a `dir="ltr"` island must take effect immediately. A drag is one
interaction: direction, border and padding are read when it begins, and a move writes only the pane size,
the separator's value and the bound state of the step buttons. The host's box is measured on every move,
because the page may scroll under the pointer.
`resizable.rtl.test.ts` asserts that ArrowUp/ArrowDown and Home/End never invert.

The element never announces. A splitter emits a continuous stream of values under drag and one per
arrow key, and routing those to a live region would produce constant chatter. Assistive technology
re-reads a focused widget's value when it changes, and a pointer drag has no assistive-technology
audience.

No Tailwind utility string appears in the file, so it adds nothing to a host's `@source` scan and
imposes no colour, radius or spacing opinion. A splitter cannot be fully classless like a toggle
group: the pane sizes are the element's own state, and the handle's ≥24×24 CSS-px pointer target is an
accessibility invariant that must not depend on a consumer remembering it. Both are written as inline
structural style, as `virtual-list.ts` does: `display`, `flex-direction` and `align-items` on the
host, flex sizing on the panes, and `cursor`, `touch-action`, `min-inline-size` and `min-block-size`
on the handle and step controls. Colour, including the forced-colors channel that keeps the divider
visible when author colours are replaced, belongs to the caller, where a real `border` or `outline`
can sit beside the theme's tokens.

Percentage sizing with no fixed pixel widths and no media queries lets the widget scale down to a
320 CSS-px viewport without horizontal overflow (SC 1.4.10 Reflow). A consumer that wants panes to
stack at narrow widths flips the observed `orientation` attribute; the element does not choose that
breakpoint. The step-button labels are handled the way `overlays/overlay-messages.ts` handles the
overlay shells: an English default the host overrides.

A pane scrolls whenever the separator, the viewport or the font makes it smaller than its content, so
whether it needs a Tab stop cannot be known when the page is written. Chromium and Firefox let Tab reach
a scroller by themselves; WebKit does not. The element therefore gives a pane `tabindex="0"` while it
scrolls, with the `watchScrollStop` helper the popover uses, and `role="group"` when it has no role,
because a stop without one is not announced. Naming the pane is left to the author, since the host's
name describes the whole split.

## skip-link.ts

WCAG 2.2 SC 2.4.1 lists ARIA landmarks as a sufficient technique on their own: a screen-reader user
can jump to `<main>` through landmark navigation. A sighted keyboard user has no landmark-navigation
UI and would otherwise Tab through the whole sidebar and navigation chrome on every page. A
visible-on-focus "Skip to content" link is the standard bypass for that population.

`@statebloom/ui`'s stateless primitives are template functions because their consumers already render
lit-html trees, but an app shell may be hand-built raw DOM with no `render()` pass. A bare
`HTMLAnchorElement` composes into either world (appended into raw DOM, or dropped into a lit-html tree
as a pre-built node), which fits the design tenet in `design-system-authoring.md` of carrying no
opinion the consumer did not ask for.

`fixed` positioning is layered over `focus:not-sr-only` (which would give `static`) so the revealed
link overlays the page instead of pushing sticky chrome down a row the instant it appears. `z-toast`
(100) sits above `z-sticky` (30) chrome, as the toaster does. The focus-ring utilities are the ones
`button.ts`, `checkbox.ts`, `switch.ts` and `date-picker.ts` use, so a focused skip link reads as the
same kind of control.

MDN's "making content focusable" and the WebAIM skip-navigation write-up document that most browsers
scroll to a fragment target without moving focus to it. The landmark needs a permanent
`tabindex="-1"` rather than the transient inject-on-focus, strip-on-blur approach of
`@statebloom/router`'s `focusTransiently`. That helper is transient so an arbitrary per-route heading
never keeps a stray attribute once focus moves on; a `<main>` landmark that is a permanent target has
no such case, and a permanent attribute is simpler.

A refused `href` (see `safe-url.ts`) gives what a refused breadcrumb crumb gives: the label as plain
text, with no link, no Tab stop and no handler. The function still returns an `HTMLAnchorElement`,
because callers insert the result without a check, and HTML defines an `<a>` without `href` as a
placeholder that is not a link. It has no focus, so the visible-on-focus style never shows it. A link
to `#` in its place would be a Tab stop that promises a skip and goes nowhere.

The router does not contend with the link for two independent reasons. `createHistoryNavigator`
listens to `popstate`, never `hashchange`, and a fragment-only navigation (the link's default action,
were it not prevented) does not fire `popstate`. A host whose navigator does treat a same-document
fragment change as a location (a Navigation-API-backed navigator, say) still gets a hash-only change
skipped by `createRouteTransition.apply()`. Either way, the link's own `focus()` call is the only
thing that moves focus.

## template-directives.ts

`repeat` is the owned answer to keyed list rendering: React-style `key=` is inert in lit-html, and
only `repeat()` with a real key function reconciles by identity. A raw re-export would silently break
auto-batching, so `keyedRepeat` wraps it; the mechanism is described at its definition.

It does not wrap lit-html's directive itself but the subclass in `repeat.ts`, which the toast stack
uses too. lit-html puts two comment markers around a row, and since 3.3.1 removes only the first
with the row (a defect of lit-html, #1117), so a list would keep one comment
per row it ever removed, and each removal would get slower with them. The second marker has to go
while lit-html is still removing rows; deleting it after the update left clearing 1,000 rows about
half again as slow. So the subclass gives each row's first marker a `remove` of its own, which takes
the previous row's second marker along. A reconciler of our own would fix it as well, but would
duplicate lit-html's keyed algorithm and its bookkeeping for directives.

`ref`/`createRef` answer "a stable DOM reference without selector-string plumbing". As
element-position directives with no nested template construction, there is nothing to wrap.

`live` is needed for correctness: browser-mutable controls (a checkbox's `.checked`, a `<select>`'s
`.value`) must snap back after a refused write, and a plain binding writes nothing when the committed
value is unchanged.

`map` and `join` need no wrapper. Their generators run the item callback while lit-html commits, after
the walk of the outer template, but `render()` wraps a one-shot iterator so each template it yields is
walked as the commit pulls it, and the handlers in it run in `batch()` like the ones `items.map`
produces. A re-iterable collection such as a `Set` is wrapped the same way between tags. Among the
arguments of a directive it is left alone, because a new wrapper on every render would change the
identity a `guard` dependency compares. What `guard`, `until` and the like return is walked when they
return it (see `script-sinks.ts`). lit-html's own `repeat` commits its rows itself, which is why
`keyedRepeat` exists.

`cache`, `until`, `guard`, `when`, `choose`, `join`, `async-append` and `async-replace` are not
curated: none has shown a gap the way keyed lists and refs did. `async-append` also commits its items
itself, so `render()` neither batches nor checks what is in them.

`styleProperties` is in its own module, `style-properties.ts`: a bundler keeps lit-html's `repeat` and
`ref` modules once anything imports them, and the virtual list needs neither. It is owned rather than
a `styleMap` re-export because inline styles must survive a strict `style-src 'self'` CSP, which
blocks every `style` attribute write but no CSSOM write.
`styleMap` writes its first render as a `style` attribute (it returns a string for lit-html to
`setAttribute`, the path that also serves server rendering), and so does a template-literal
`style=${…}` binding. `styleProperties` is an element-position directive that only calls
`style.setProperty`/`removeProperty`, during the same commit that creates the element, and removes
only the properties it set itself. `pnpm run check:inline-style-attributes` keeps `style` attribute
writes out of the `view`, `ui` and `devtools` sources.

The README's "Curated template directives" explains why `classMap` is not curated.
Beyond that: lit-html's `AttributePart` already diffs a changed string value on its own (`cx.test.ts`
pins that a stable output string causes no DOM write), so the `cx` idiom needs no directive
machinery. `classMap`'s only advantage, toggling per class name without re-parsing the whole string,
is not a demonstrated need. If it becomes one, this file is the place to add a wrapped re-export, in
the same shape as `ref`.

## toggle-group.ts

`sb-radio` and `sb-select-item` do nothing outside their Root; an orphan radio is inert. A
`sb-toggle` is a complete control on its own (a bold or italic toolbar button used alone), so it
cannot be inert when unparented. The consumer's `hostConnected()` dispatches the `context-request`
event synchronously, so by the time `connectHost()` returns, `#groupContext` is either populated by a
`ToggleGroupElement` ancestor or still `null` because the event bubbled to the document unanswered.
A `null` toggle self-manages until an enclosing group starts providing, which happens when the group's
tag is defined after the toggle's. The group's answer then arrives from a microtask, and the toggle
switches to grouped and drops its standalone Enter/Space handler, because the group handles those keys.

The group is a toolbar rather than a radiogroup, and that drives every keyboard difference from
`radio-group.ts`. In a radiogroup arrow movement selects in the same stroke; a toolbar's arrows only
move focus, and Enter or Space toggles the focused toggle as a separate action. Neither
`RovingTabindexController` (no wrapping, no pressed state to start from) nor RadioGroup's inline model (arrow movement tied to
selection) fits, so the module hand-rolls its own.

A toggle group without `multiple` is deselectable, unlike a radio selection, which can only move to a different radio.
That is segmented-control semantics, which is why `@statebloom/ui`'s segmented control is a visual
variant of this element.

An editable control nested inside a toggle keeps its own keys and clicks, grouped or standalone; see
`radio-group.ts` for the rule.

`orientation` (`horizontal` by default, or `vertical`) names the axis the arrows move on, as `sb-tabs`
does: a horizontal group takes Left and Right and leaves Up and Down to page scrolling, a vertical
group the reverse. A group that took both pairs would swallow the page's vertical scroll whenever focus
sat on a segmented control. As on the accordion, a held Enter or Space toggles once: auto-repeat
`keydown`s are ignored.

The Root defaults to `role="toolbar"` and writes the axis to `aria-orientation`. The group is one Tab
stop, and `group` would not say that arrow keys move inside it. While focus is in the group the stop is
the focused toggle, because the browser looks for the next stop from there and would find a second one.
After focus leaves, it is the pressed toggle again, else the first enabled one. An author `role` wins, because a
toggle group nested in another toolbar should not be a second toolbar; `role="group"` is the usual
choice there. `aria-orientation` is written only while the role is `toolbar`, since `group` does not
support it. The role is read when the group connects and when `orientation` changes; `role` is not
observed.

The Root is not form-associated because a toggle group provides toolbar-style controls (bold, italic,
underline, alignment) without acting as a form field. `attachInternals()` carries no form-association
requirement, so the Root still holds a handle through `ariaDefaults`, used only for the role and
orientation defaults.

A group that is a form field has the author's checkboxes or radios inside its toggles (ADR-0041 §4, #1194). The
platform moves, checks and submits them, and a toggle around one only mirrors its state. Form association
would not help there: a `<label>` around a form-associated toggle would label the toggle in place of the
control. So each such toggle listens for `change` and `reset` on its root node, for `pageshow`, and for
`disabled` on the control and the fieldsets around it. It listens there even in a group, because a toggle
can stand alone and a radio is unchecked by another one without an event of its own. The mirror runs in a task
after `reset`, since the form resets its controls after the event and, for a click, after its microtasks. The
mirror does not see a script that writes `input.checked` itself. The group looks for controls only inside its toggles,
because a checkbox beside them is a supported neighbour in a toolbar.

## safe-url.ts

`safeUrl` refuses the schemes that can run script and passes every other one. A list of allowed
schemes would be stricter, but it would break `sms:`, `web+app:` and editor links and need a setting.
It does not check where a link leads, so a link to another site passes.

`data:` is refused for links only. An SVG or bitmap `data:` URL in an `<img>` runs no script, so
`<sb-avatar>` in `@statebloom/ui` writes its `src` without the check.

The guard of `render()` uses the same reading of the scheme and refuses `javascript:` and
`vbscript:` only. A `data:` document gets an origin of its own, so in a link, a frame or a form it
does not run in the page, and `<a download href="data:text/csv,…">` is a working feature. The two
differ because `safeUrl` is asked about a link from data, where a `data:` document is never wanted,
while the guard sees every binding of an application and must not break one that works.

The address of a `<script>` is the exception. There a `data:` URL is code in the page's own origin, and
so is what any other address loads. WebKit runs an SVG `<script href>` that lit-html cloned from a
template; the other engines run none. The guard therefore refuses every value that is part of such an
address, a relative one included, without `trustedUrl`. A check of the scheme would say nothing about
the code.

## script-sinks.ts

`render()` refuses a bound value that would run as script. The guard sits in the walk that batches
handlers, because that walk already visits every template before lit-html writes anything, so a
refusal in development leaves the DOM as it was.

lit-html has a hook for this, `setSanitizer`, but only in its development build. A check of the text
before each value cannot work either: in `href="${a}${b}"` the text before `b` names no attribute, and
a directive (`href=${live(url)}`) gives its value only during the commit. So the positions of a template
are found once, before its first render, and a directive at a checked position is replaced by a subclass
that passes its results through the check. Class-based directives are lit-html's public API, and
`repeat.ts` derives a class in the same way.

The positions come from lit-html itself. The guard first had a scanner of its own that followed the one
in lit-html. But lit-html finds the attribute names in the text of the template and the places in what
the browser parsed, and pairs the two by their order. Where the two disagree, a value goes to another
attribute or element than the text says: after a comment ended by `--!>`, a repeated attribute, a tag
the parser drops, or content it moves out of a `<table>`. No list of such markup was complete. So the
guard renders each template once with a directive in place of every value. Each directive keeps the
part it is given, which has the element, the attribute and the static text around the value, and
writes nothing. A value that gets no part is written nowhere.

That render goes to a copy in the inert document of a `<template>` (`creationScope`), so it makes no
custom element, runs no script and loads nothing. lit-html parses the markup of a template once and
keeps it, so the real render does not parse again. `generated()` in the browser test compares
`render()` with lit-html alone on random broken markup in three engines.

What a refused value becomes in production depends on the position:

- A link, frame, handler or script address attribute is removed.
- A form target becomes `javascript:void 0//`. Without an `action`, a form submits to the page's own
  address, and with `GET` its fields go into the URL. The other values of the attribute are left out,
  because a `%0A` in one would end the comment and run what follows it.
- A URL property gets the same address, since an empty `href` is a link to the page.
- A property that takes markup or the address of a script becomes empty.

`trustedHtml` and `trustedUrl` return a directive. It writes the plain value, so lit-html still skips
an unchanged one, and data cannot forge it: JSON holds no class. Neither creates a Trusted Types
policy. An application that enforces them has a policy already, and a second one that accepts any
string would defeat it.

Out of reach, and listed on the Security page: an element directive such as `ref`, `unsafeHTML`,
`unsafeStatic`, a directive that commits templates itself (`asyncAppend`, and the updates of lit-html's
`repeat`), and a template compiled ahead of time, which has no `strings`.

The cost of a render is one `WeakMap` lookup per template that has values, and one check per bound URL.
The first render of a template copies it once more.

## index.ts

The root entry is the core: what the author of a component calls, for the component and the page around
it. It used to re-export 47 modules, so `signal` and `defineView` sat beside
`CompoundHostElement`, and a reader could not tell which names mattered. A second, smaller entry existed
for pages without a bundler, but the scaffold and the guides imported the large one. Now there is one
entry to start from, and every other name has a subpath with one subject.

Names are chosen one by one. The entry once took each module whole, so that `icon()` came with
`iconClass()` and `defineElement()` with `getTagPrefix()`. Eleven names that hardly any application calls
left it for a subpath (#622). A name can join the root later without breaking anyone and can never leave
it, so one that is in doubt starts on a subpath.

ES module `export … from` evaluates every source module the moment anything is imported from an entry,
regardless of which names the importer uses. Tree shaking fixes that for a bundled consumer but not for a
direct CDN or import-map consumer, who would pay for `@floating-ui/dom` and `motion` to call `defineView`.
So the core is defined by its module graph as well as by its names. `subpath-graph.node.test.ts` checks the
graph of the source, and `entry-surface.node.test.ts` the names. A source-text grep could not catch an edit
that re-routes a leaf module, which is why `pnpm check:create-statebloom-nobuild` also checks the built
output: it loads the entry in a real browser whose import map resolves only `lit-html`, so any other
external package fails the load. The gzip budget of the entry in `size-budget.json` is a proxy for the
rule, and the proxy is what gets raised when reach is worth the bytes. `pnpm check:size-budget` measures it
(the minified production bundle of the built entry with `lit-html` included, gzip level 9) and also fails
when the budget sits more than 10% above the size, so the budget is lowered whenever the entry shrinks. The
same file budgets every subpath the same way.

The included names and their reasons:

- `DefineViewHost` is the type of `state`'s second parameter, so an author who hoists `state` into a
  standalone, annotated function needs it. `AriaDefaults` is the type of `host.ariaDefaults`, and an
  entry that hands out instances must export their type. Both are already in the module graph, so
  neither costs bytes.
- `signal`, `computed` and `effect` are the reactive primitives every basic example reads or writes,
  with the types needed to annotate them and their options.
- `untrack`, `batch`, `onCleanup` and `readonly` are the signal helpers a component's own code calls:
  SB203 and SB205 name `untrack()` as their fix. They live in `signals.ts` beside the primitives, so
  they add no module.
- `html`, `svg`, `nothing`, `ifDefined` and `render` are the owned templating surface, and `live` is
  the directive a checkbox's `.checked` or an input's `.value` binding needs.
- `keyedRepeat`, `createRef` and `ref` are the owned template directives.
- `fromObject` and `cx` are the small, dependency-free helpers the basic tutorial uses.
- `safeUrl` is what a template needs to bind a link from data, and `@statebloom/ui`'s breadcrumb
  imports it from here. `trustedHtml` and `trustedUrl` are the way past the guard of `render`, which
  this entry exports.
- `defineElement`, `tag` and `setTagPrefix` register an element without `defineView` and set the
  prefix. `icon` and `registerIcons` need each other: a catalog that cannot be filled draws nothing.
  `visuallyHiddenClass` and `resolveTextDirection` are for a template. `text-direction.ts` and
  `define-element.ts` import nothing, `visually-hidden.ts` imports `cx.js`, and `icon.ts` imports
  `lit-html` and `cx.js`, both already in the graph.
- `announce`, `skipLink` and `installUnregisteredElementCheck` are what the scaffold puts on the page
  around its components: a screen-reader message, the link past the navigation and the warning for a
  component nobody registered. Each is a leaf with small helpers behind it. Together they add 1.9 kB to the
  gzipped entry (0.9, 0.4 and 0.6 kB), and a bundle that does not call them has none of it.
- `onRenderError` is where an application hears of a render error that an element contained (ADR-0045 §6).
  Its handlers are in a set under a `Symbol.for` key on `globalThis`, so that `mount()` of
  `@statebloom/testing`, which has no dependency on this package, can fail a test on such an error.

The excluded names and their reasons:

- `upgradeProperties`, `setDefaultDisplay`, `getTagPrefix`, `DEFAULT_TAG_PREFIX` and `iconClass` serve
  hand-written elements and design systems, so they are on `/element`.
- The `MOTION_*` timing tokens are on `/element` too. They live in the dependency-free `motion-tokens.ts`,
  so a native `Element.animate` caller (the virtual list's re-rank slide, `@statebloom/ui`'s drawer) times
  itself by them.
- `unmountAnnouncer` resets the live regions between tests. It is on `/announcer`.
- `MountHost`, `ReactiveController` and `ReactiveControllerHost` belong to the separate behavior-enhancement
  path (`/controllers`), with `MountHostFlushLoopError`, which only `MountHost` throws. `DefineViewHost`
  extends `ReactiveControllerHost`, so its members stay callable from a `state()` factory, and code that
  declares a controller of its own imports that entry. The type of the `scheduler` option,
  `UpdateScheduler`, is there too, beside the other host that takes one.
- `FormAssociation` and `FormViewHost`, which the types of `defineView` mention, are on `/forms` with the
  `formValue()` that makes the one and gives a component the other.
- `AnchorController` loads a package, so it has an entry of its own (`/anchor`).
- Forms, overlays, the in-page primitives, table, virtual list, async work, latency budget and context are
  separate concerns, each with its own subpath.
- Instrumentation, the profiler and hot reload are the work of tools (`/dev`). A page without a bundler
  would fetch them to no use.

Two subpaths repeat names of the root. `/signals` is the reactivity core for code that must not load the
renderer, such as a store or a worker, and `defineView` is of no use without signals. `/announcer` is what
`@statebloom/ui` loads to speak one message, and `announce()` is what an application calls most.

## virtual-list.ts

Without an explicit `viewportHeight`, `createVirtualList` observes its container with a
`ResizeObserver` and re-slices the rows and re-requests the window when the container's height
changes, the same `followViewport` step a scroll runs. It acts on a height change only, so the
callback a browser delivers right after `observe()` does not emit the initial `onWindowChange`
window, which the host owns at mount. An explicit `viewportHeight` is fixed, and only the width of the
container counts then. Where `ResizeObserver` is missing, the list re-slices on the next scroll.

A container with no height (`clientHeight` 0: hidden, or not yet laid out) gives nothing to size a
slice by. `computeRenderRange` then sizes the viewport as `UNMEASURED_VIEWPORT_ROWS` (20) rows, so
the render is bounded at 20 rows plus overscan each side plus one. Rendering the whole data window
instead would build one host and one effect per row for an in-memory result of any size. Twenty
rows fills a typical first paint, so a list shown in an environment without `ResizeObserver` is not
blank until the first scroll. Pool hosts beyond a later, smaller slice are hidden, as after a
scroll-driven shrink.

The preview key of `keymap` opens on key down, so a hold shows the preview without a delay; the
release then decides whether the press was a tap (stay open) or a hold (close). A press on an open
preview closes it on release either way. The list owns the open state because tap and hold need it,
and `closePreview()` keeps it in step with a host that dismisses its own preview. The release is
matched by `KeyboardEvent.code`, since `key` changes when Shift goes up first. A blur ends the press
because the key up would go to another element.

`multiselectable` is the one switch for selecting several rows, with or without a `keymap`. An earlier rule
read it from `keymap` and `onSelectionChange`, so adding a listener changed the keys of the grid, and an
element, whose listeners it cannot see, could not follow it.

## virtual-list-header.ts, virtual-list-selection-column.ts

The list has the keys of the header row, for `createTable` too, since the header of a list can hold a
checkbox. Each header that can be operated is registered with what a press does, and one set of keys
moves among them. `createTable` reaches the registry through `createList`, which is not exported.

`aria-activedescendant` names the checkbox in the header and not its cell, because the cell has no
checked state for a screen reader to say.

The boxes show the selection and hold none. A box is set as a property after its row rendered: a
template would compare with the value it wrote last, and miss that the user has changed the box since.

The header is checked only for a select-all without exceptions, or when every row is loaded and
selected. Comparing the number of selected ids with the row count is wrong while one of those rows has
left the result unseen.

The column has its own track in the row's inline `grid-template-columns`, so the widths an application
gives do not change when it switches the column on.

## virtual-list-columns.ts

The header renders every cell, also when the rows do not. It renders once, and its cells then say where each
column is, how wide, and whether CSS hides it, in both text directions, with gaps and with any track the
application writes. Computing the same from the template would mean a second layout engine. Sort headers, the
keys of the header row and the resize observer need no change either.

The positions are read when a size changed, so a scroll measures nothing. They count from the start of the
row, so a scroll position is compared as a distance, which is the same in both directions.

A body cell is placed in its track with `grid-column`. Hidden columns take no track, so the number is that
among the columns with a box. The cells are keyed by column, so one that stays in the row keeps its element,
with the focus and the text in it, while others come and go. All rows render the same columns, and a row adds
its own active, edited and focused cell.

The columns that every row renders are one signal. A scroll that brings no other column into view changes
nothing, and a new row renders its own cells alone.

A pinned column (`VirtualListColumn.pinned`) sticks with `position: sticky`, so the browser moves it in step with the scroll,
in the header and in rows that a transform places. Only the pinned columns that are declared first stick. The
list could move the others, but then the order on the screen would no longer be that of `aria-colindex`, the
keys and the application's own list. So a late one is reported (SB413) and left in its place.

Gaps and padding belong to the theme, and a cell that passes behind would show in them. The pinned cells
therefore stick side by side at the edge, each a pixel over the one before because widths are rounded, and they
are as high as the row. They come to rest one after the other: until the last one sticks, the cells after it
move along with it, so nothing passes before they have closed up.

They need an opaque background, and a row's own cannot be told from the inside: `inherit` would take a
transparent one, which forced colors leave transparent. So they read the token for that role, `--sb-surface`,
with a system color behind it for a page without the tokens. A row of another color sets the token on itself. A
property of the list's own would be one more public name for a role that has one (ADR-0046, §6).

The room they cover is the grid's `scroll-padding-inline-start`. The browser uses it when it scrolls a focused
control or typed text into view, and the list reads it for the active cell, so the two agree. It is dropped while
a pinned cell itself has focus in it, since the browser takes a sticky cell for one that lies in that padding, and
would scroll to get it out.

The limit of half of the grid is the owner's choice (#662). It is compared with the width of the grid and not
with that of the page, so zoom, a narrow window and a narrow panel need no rule of their own.

## virtual-list-layout.ts, virtual-list-row-height.ts, virtual-list-scroll.ts

Every reader of a height asks one `RowModel`: the visible and the rendered range, the scroll that brings a
row into view, a row's transform and height, the spacer, the slide of a re-rank, Page Down, and the
position `GridView` carries to a new list. `constantRows()` gives all rows the same height, by
multiplying. `growingRows()` has a height for each measured row. `carryOffset()` takes a scroll position from
one model to another as a row and a share of it.

A `rowHeight` in CSS units is written on the header row, which has the height of a row already and sits in
the list's `ResizeObserver` with its cells. No element for measuring is added. The height is rounded up
to a whole pixel, which keeps the offsets exact. A number is not measured.

The browser lays the page out with a new font before the observer runs. With the old spacer, a viewport
that grew or a header that shrank can push a position near the end back, so the list prefers the
position it saw last there. The scroll event of a position pushed back can come before the observer's report,
so a scroll to the end of the range asks for the height too. Any other scroll measures nothing.

A scroll binds rows to hosts only when it brings others into view. The list compares the range and the array
of rows with those it bound last; all that changes under the same rows has a signal, or a measured height
that is written on the hosts at once.

Taller rows can push the row with focus out of the rendered range. It would lose its control or editor,
so the list then keeps as many rows as it had rendered.

Firefox does not compute a length in `lh` again when a web font loads and the font is inherited. The
length is written once more on the document's `loadingdone`. A `FontFace` made from bytes is loaded
before it is added and fires no event, so Firefox follows it only at the next change of style.

A header that would take more than half of the grid does not stick, or a low grid with wrapped labels would
show no row whole. The position counts from the first row in both cases, so for every reader such a header
covers nothing, and the position is below 0 while it is in view. When the grid gets higher or lower, only what
the position counts from changes, and no row moves on the screen. The size is compared where the list reads the
height of the container, so no caller has to remember it. A list at its start stays at its start when the header
gets too high: a reader who made the text larger still sees the header.

Page Down and Page Up read on through a cursor row that is higher than the grid. Page Down was chosen over the
arrow keys, which go from row to row in every grid a screen reader user knows. `aria-activedescendant` does not
change meanwhile. A page repeats up to 64 px of the one before, since a line that the edge cuts is not whole on
either page otherwise.

`ScrollPosition` is how far the rows are scrolled, for every module and for `GridView`. The spacer ends at
4,000,000 px, below what each browser can lay out; the measured limits stand beside the constant. Rows that
are higher together get a position of their own, and `shift`, which is what that position is ahead of
`scrollTop`.

Mapping `scrollTop` to the rows by one factor would be simpler and is wrong: with 5,000,000 rows a notch of
the wheel would skip 120 of them. So a scroll of a few viewport heights moves the position by the same
pixels, and only a longer one, a drag of the scrollbar, maps by the factor. The size of a scroll does not
always tell the two apart. In a high grid a pixel of the scrollbar is less than a few viewport heights, and
in a low grid a fast flick is more. A recent `wheel` or `touchstart` event decides between the two limits.

After steps the scrollbar is not where the position maps to. `scrollTop` and `shift` are corrected together
when nothing has scrolled for a second and no finger is down, which moves no row. A write during a scroll
would end the momentum of a finger. In WebKit it also undoes a turn of the wheel that comes with it: with a
wait of 120 ms, 27 of 120 turns that came 80 to 158 ms after another were lost. A relative write (`scrollBy`)
and a write in an animation frame were tried, and lose turns too. Within four heights of the grid from an end
the wait is still 120 ms, because `scrollTop` could run out there before the rows do. The first and last
1,000,000 px map one to one, so the wheel reaches both ends without a correction. A press compares the list's
position and not `scrollTop`, so a correction does not cancel a tap. The rows are laid out in the same task as
the write: until they are, Firefox finds what is under the mouse at the new `scrollTop` among rows still drawn
for the old one, and the click is lost. Firefox may also draw the rows a fraction of a pixel off after the
write, which puts a mouse at the edge of a row over the next one. So a mouse that did not move, over a list that
did not scroll, is released on the row it pressed, and only another release is hit-tested (#1018).

A press acts on the row that was pressed or on none. Rows that arrive before the release change nothing while
that row stays at its rank. When they move it, or leave its rank without data, the press is dropped: another
row, or none, is under the mouse then, and a click must not open what the user did not aim at.

Up to the limit `scrollTop` is the position, `shift` is 0, and there is no timer and no listener more.
Nothing in `ScrollPosition` assumes rows of one height: it gets the height of all rows as a number.

## shortcuts.ts, shortcut-keys.ts

Keyboard shortcuts of an application (#1015). The application says what a shortcut does and when it is
allowed; this entry has the cases that are easy to get wrong.

- **The list is a function that an effect runs.** WCAG 2.1.4 asks that a shortcut of one character can be
  switched off or changed. With a function, a signal does both, and there is no second way to update a list.
- **One listener on `window`, in the bubble phase.** A widget handles its keys first and calls
  `preventDefault()`, which leaves the shortcut out. Several calls share the listener, so one press runs one
  shortcut: the innermost scope wins, then the first in the list.
- **A shortcut of the page stops at a modal dialog**, one of `DialogElement` (`open-modals.ts`) or one the
  page opened with `showModal()`. For a scope, the dialog has to be outside the scope element and open: Firefox
  and Safari leave the focus on an element of a dialog that closed.
- **A character is matched by `event.key` and ignores Shift, AltGr and Option**, since they are how some layouts
  write it. A digit is matched by `event.code`: on a French layout it needs Shift. A letter is matched by
  `event.key`, and by `event.code` when the key wrote another script. The last letter typed tells whether a
  key that wrote punctuation belongs to such a layout, because Q and W write some on a Hebrew one.
- **`shift` before a character is refused.** `shift+?` would match on some layouts only.
- **A sequence whose start is a shortcut is reported (SB414)**, and does not make the shorter one wait.
- **`shortcutAria()` returns `undefined` for a sequence.** A space in `aria-keyshortcuts` separates two
  shortcuts.

## The slide of a re-rank

`shownStep()` (virtual-list-identity.ts) decides whether rows slide, from the ids on the screen before and after a
delta. The kind of the delta says only how the rows arrived: `<sb-table>` and a store whose window changed its
length send a `reset` for a new order. The comparison reads the rendered rows alone, so its cost does not grow
with the list, and a list without `rowId` does not run it.

More than half of the rows have to be the same. When a page or a filter brings mostly other rows, the few that
stay jump with them, since their movement explains nothing among strangers.

A sort jumps (ADR-0049, §5). Row identity cannot tell it from a re-rank, and a server sends the sorted rows some
time after the header was pressed. So a changed `sort` marks the grid (`awaitsSortedRows`), and the next rows it
receives, whatever they hold, take the mark and jump. A data change that arrives between the two jumps in their
place, and the sorted rows slide; the owner accepted that, because nothing in the rows says what they answer.
The mark belongs to the container, which outlives a table that is created again meanwhile.

From the rendered rows alone, a row that a re-rank brought into view looks like one that was inserted. The size of
the result tells them apart: a re-rank keeps it. That row has no slide of its own. Looking for where it was would read the
whole list, and it would cross the screen too fast to be seen. Nothing slides when the window starts at
another rank, which is a scroll.

A slide belongs to a host at its rank. It ends early when the host shows another row, when a scroll takes the
host to another rank, and when the rows get another height.

## reorderable-rows.ts, virtual-list-reorder.ts

The code is in an entry of its own, switched on with `enableReorderableRows()`, for the reasons given at `growing-rows.ts`
below. It also brings the menu and `@floating-ui/dom`, which neither list reaches. In the lists remain the column and
the calls to what was switched on.

**Why the host of the dragged row leaves the pool.** A rank owns the host `rank % size`. Scrolled fifty rows on, another
rank owns the host in the user's hand, and it would show that row. So the host is taken out, a spare one gets its slot,
and the rank of the lifted row is skipped when rows are bound. It is offset with `translate`, beside the `transform` that
places it. When everything is at rest it goes back to the slot its rank has then, or becomes the spare one.

**Why the capture is on the grid.** Hosts change their place among their siblings as the list scrolls, and a node that
is moved loses the capture.

**Why no slide of the list during a drag.** Rows that are out of their places slide from where they are drawn, which
`reorder-pointer.ts` knows. The list's own slide would start from where the layout had them. A move by the menu or a
key has no lifted row, so there the list slides as for any other re-rank.

**Why the column changes sides.** A mouse is beside the text that is read first. On a touch screen a hand comes from the
right or from below, and covers what lies under it on the way to the far edge; there, the systems put the handle last.
The media query is `(pointer: coarse)`, for the main pointer. The cells are moved and not drawn elsewhere with CSS,
because the arrow keys, `aria-colindex` and what a screen reader reads have to agree with the screen.

**Why the last track is written out.** Equal columns are tracks that the grid layout adds by itself, and those come after
every track of a template. For a column after them, the list writes as many equal tracks as the page shows columns.

**Why `tabindex="-1"` in the template.** A control of a cell is entered with Enter and gets its own focus. A handle is
one button that opens one menu, so Enter opens it from the cell. With a press the focus stays on the grid, and nothing
is lost when the host goes to another row.

**Why the cursor is set when a row leaves the window.** After "Move to bottom" in a window of a larger result, the new
order no longer has the row. The list knows from the held move where it is, goes there, and so asks for its rows.

## growing-rows.ts, virtual-list-growing-model.ts

`rowHeight: 'auto'` is in an entry of its own, which the application imports and switches on with
`enableGrowingRows()`. Few grids use it, and a no-build page fetches every module of the entry it imports, so
code in the list would cost all others about 2.2 kB (gzip). Loading it with `import()` when a grid asks for it
was the other way, and was dropped: the first rows would be drawn with one height and jump. The attribute
works in plain HTML either way, and a page that forgot the call gets rows of one height and a report.

A row is measured each time it comes into a host, also when its height is known. So a kept height only says
where rows out of view lie, and one that is out of date corrects itself. The rows are measured in an effect
that runs after those that render them, because rows assigned in a `batch()` render when it ends.

The model is a binary indexed tree with one number per row. Each entry holds how many of its rows are
measured and the sum of their heights, so a new average for the others changes no entry. Both sums fit the
53 bits of a number up to 1,000,000 rows, which is why there is a limit.

A correction must not move what the user looks at, and must not write `scrollTop`, which would end the
momentum of a finger. So the list keeps a position of its own, as a very long one does: a row in view that
was there before keeps its place, and `shift` takes up the difference. `scrollTop` and the height of the
spacer are brought in line when the scroll has been quiet. A wheel that turns at an end of the range scrolls
nothing, so it does not put this off.

All other rows count with the average, rounded to a whole pixel to keep the rows sharp. Rows that come or go
above the view are told from a new order by two rows in view: when both moved by the same number of ranks, the
list follows them.

The observer callback only corrects places. Rendering other rows there would change sizes it observes, which
browsers report as an error on the page, so that waits for the next frame.

The columns are all rendered. If only those in view were, the height of a row would change while the user
scrolls sideways.

## grid-view.ts

`GridView` is what `<sb-virtual-list>` and `<sb-table>` share: they are declared elements, and this drives the
list inside from their options after each render. A host has the new rows after a change and no delta, so
the delta is derived by comparing the arrays, and only two kinds are used. Rows that keep their ids and ranks
are a `patch`, which touches only the edited rows. Everything else is a `reset`, which already moves the
cursor, selection, editor and focus by id, and slides a re-rank. Naming what moved in the delta would need a
diff of the whole result on every render, and the list only has to know it of the rows on the screen.

`rowId` is required here, although it is optional in `createVirtualList`: without ids every new array
would drop the selection, and a host that renders often would lose it at once.

The list keeps one options object for its life. Its functions read the current options, and the
rendered cells read `columns`, `rowAttrs` and `rowTestId` through signals. A framework that builds its
options in its render function hands over new closures every time; with this, only a new `columns`
array renders cells again.

What the list reads once (the columns and their headers, the keymap) is compared as a string,
and a difference creates the list again from `snapshot()` through the `restore` option. The old rows are
applied first, so the ordinary `reset` rules carry the state to the new ones.

Focus in a cell cannot stay, because its node goes with the old rows. The grid takes it before they are
removed, which also lets a blur handler in the cell run while its row still exists. The same control of the
new cell gets it back in a microtask: inside a `batch()`, which every template event handler is, the new
rows render only when the handler ends.

`selection` and `sort` are states both sides write, as `value` is on a control. The element stores what the
user did before it fires the event, and any write by the host applies. Rows and a selection written together
are shown together, and the report of a selected row that left with the old rows is dropped, because a
listener that stores what it hears would put the old selection back.

The tag and the grid are two nodes. The live region has to sit beside the grid, since a `role="grid"` may
own only rows, and it has to leave the document with the element.

An element that is moved disconnects and connects in one task, so it is destroyed only when a microtask
later it is still out. A scroll position does not survive leaving the document in any engine, so the
element remembers it and sets it again.

## reflect-attribute.ts, late-parts.ts

Both answer how frameworks put an element together. React, Preact and Vue write `value="a"` as a property when
the element has one of that name; a getter without a setter made React throw while rendering
`<sb-radio value="a">` and Vue warn and drop it. A property that takes what an attribute takes
therefore always has a setter. It writes the attribute only where HTML reflects it (`disabled`;
ADR-0041 §2), through `reflect-attribute.ts`; any other setter keeps the value in a field, so
`connectedCallback` must not read the attribute again over it. Svelte looks for accessors on the
prototype and writes a plain field as an attribute, so `placement` on `sb-popover` and on
`sb-tooltip` are accessors.

Angular and the HTML parser insert an element before its children. An element that needs a trigger and a
popup and finds neither waits for the next change to its children, once, and looks again.

## declared-options.ts

`declaredOptions(declaration, Base)` gives declared options to an element that has a base class of its own.
`FormAssociatedElement` is that case: its draft, errors and commit fill one class with private state, so it
cannot become a mixin over `declaredElement()`, and TypeScript could not emit such a mixin's types.

It adds the options, their attributes, the events and `defer-hydration`, and leaves rendering to the base.
Written options reach the subclass once per task, through `optionsChanged()`, which hands them to the
base's `configure()`. The parsing and the reports come from the functions `declared-element.ts` uses. An
option the base has as a member already, such as `disabled`, stays the base's.

## forms/form-control.ts

`formControl(Base)` copies its members from one class onto a class between `Base` and the element. Three
other shapes were considered:

- A base class. The controls already have four different ones (`DeclaredElement`, `CompoundHostElement`,
  `ConfigurationElement`, `FormAssociatedElement`), and `defineView` makes a fifth.
- A class expression inside the function. TypeScript cannot emit its protected members (TS4094), so every
  signature would be written twice, once as a type.
- A helper object the element holds. Each element would still have to write twelve accessors that pass on
  to it.

Copying leaves out a member that `Base` has. A declared element keeps its own `name` and `disabled`
options, with their attributes and their render, and the mixin does not have to know about declarations.

The mixin holds no value. A slider's value is a number or a pair, a date picker's a string or a range,
and each constrains it in its own way, so the element has the accessors and says what it submits. The
element calls `syncForm()` where its value changes. A `formdata` listener would have to follow the
element from form to form, and would leave out the validity and the stored state.

There are two hooks for a native control inside. `authoredControl` owns everything, also the submission.
`validatedControl` is one the element rendered, such as the `<input required>` of `sb-input`. The browser
validates that input as a member of the form in any case. If the element reported the same failure as
well, a form would list it twice and point at the element first, which has no focus of its own.

A stored state carries the tag and the name of its element. In Firefox a page with three switches and
some inputs that a script rendered gave one switch the state of an input after Back, and the
state of another switch would have been taken for its own. A state with another owner is
ignored, so the element shows its default. An empty choice is stored as text and never as `null`,
because Chromium does not run the restore callback for `null` (#631).

## forms/form-value.ts

`formAssociated: true` would need `defineView` to import the form code, and a page that loads the root
entry from an import map fetches the static graph of that entry without tree shaking. So the option takes a
value from `/forms` that brings the code with it. `defineView` hands it the class it generated and
registers the class it returns, which costs the root entry one optional call.
`src/subpath-graph.node.test.ts` keeps `src/forms/` out of the graph of the root entry.

The returned class extends the generated one and not the reverse. The generated class has its
lifecycle in module functions that know nothing about forms, and a base class below it could not see the
attributes or the inputs change without a hook in every view.

`state()` finds the value on `host.field`, beside `host.emit` and `host.cssStates`. The other place
considered was `inputs.value`. Inputs are what the host of the element writes, and have no way to report
an edit.

A write updates the signals, the form value and the validity inside one `batch()`. An effect alone would
be too late: the lit-html event handlers of this package are batched, and a field that chose a value in
one would fire `change` before its form value was right. The constraint is a `computed`, so asking for
it on each write runs the author's function once. Writes to the inputs of the element go through the same
path, because a constraint usually reads one, such as `max`.

A violation names its anchor by a selector. An element would be read while the constraint is computed,
before the render that creates or replaces it.

The `input` and `change` of the rendered control are stopped below the host by a listener that is added
while the event travels down. A listener on the host itself would run after one the page added before
the upgrade, so that page would hear both events.

## shadow.ts

`shadow` takes a value for the reason `formAssociated` does: a page that loads the root entry from an import
map fetches its whole graph, so a flag would bring this module to every page. The class `shadowRoot()`
returns extends the generated one and changes two things. Its constructor attaches the root and marks the
children as captured, which turns off the parser wait and the capture without a branch in the lifecycle.
Its `deriveState()` adopts the styles, because that is the one step a hot update repeats. The generated class
renders into `el.shadowRoot ?? el`. With the loop in `defineView` that added 19 bytes to the root entry,
from 20,358 to 20,377 (minified and gzipped), and this entry is 408.

`content` could have been left empty, with a diagnostic for a template that still reads it. As a slot it
makes the option the whole fix that SB313 names.

The stylesheets are parsed on the first connect and not in `shadowRoot()`, so that a module with text styles
loads in Node. They are kept by their text: the utility sheet of a page is over 100 kB, and each component of
an application would otherwise parse its own copy. An element that moves to another document (a popup
window) loses adopted sheets, because the platform binds a constructed sheet to one document.

The field code reads the control, the focus and the source of an event from the shadow root when there is
one. An event that comes out of a shadow root has the element as its target, so `takeLabelClick` and the
listener that ends the inner `input` look at the first node of `composedPath()`.

## captured-children-check.ts

A host fails in two ways, and neither a wrapper around the DOM methods nor a `MutationObserver` sees both. A
call that names a moved child throws and changes nothing, so an observer has no record of it. `before()` and
`remove()` on the child itself are not methods of the element, so a wrapper on its prototype does not see
them.

The commits of the view are kept out by emptying the observer around each one. An async directive writes
outside a commit, so the rest goes by what lit-html does: it removes one node at a time, puts a marker on
both sides of each captured node, and never leaves its last marker without a next node. The records say
enough to tell the two apart without knowing the host.

An observer exists only for an element whose template reads `inputs.content`. Another one has not said that it
takes children, and browser extensions add nodes to any element.

## forms/field-array.ts

`fieldArray()` covers the add/remove repeated field groups pattern, such as a task form's list of checkpoints or a project form's list of collaborators. It does not own the array's data. That data stays where the draft-to-commit model of `FormAssociatedElement` puts per-field data: in the concrete form's `Draft`. The primitive holds no array of its own to mutate, so a form wires `onAdd` and `onRemove` straight to its own protected `updateDraft`.

Row ids are indexed (`checklist-item-${index}`) so each row's `field()` stays uniquely addressable. `aria-describedby` and error ids are derived from that `id` by `fieldA11y` in field.ts, so two rows never collide as long as the caller derives the id from the row's current index.

Keyboard and focus for the Add and Remove controls come from real `<button type="button">` elements, so the primitive needs no roving tabindex or custom key handling. Moving focus after a change is the one thing it does itself: a removed row takes its focused Remove button with it, which would leave focus on `<body>`. The click handlers therefore queue a microtask that, once the caller's `onRemove`/`onAdd` has re-rendered, focuses the next row's Remove button (the previous row's after the last row, Add after the only row) or the new row's first control. Rows and buttons carry `data-field-array-*` attributes for this lookup, and only direct children of the fieldset are read, so a nested field array in a row is not matched.

The primitive reuses the sibling `formClasses.button`, `buttonOutline`, `buttonGhost` and `label` token strings rather than defining new styling. The built-in copy defaults ('Add' and `Remove item N`) are calm, neutral and non-coercive, following the project taxonomy.

## overlays/command.ts

The module is the generic half of a command palette. An application keeps its command registry, its `formatShortcut(spec, isMac)` platform formatting, its i18n copy and its query debounce on its own side, and composes `<sb-command>` or `mountCommand()` for everything else. A host supplies each item as a label and already-formatted shortcut text, and runs what `item-activate` names.

The input carries `label` as its `aria-label`, the same string the results grid uses. A combobox and its popup sharing one accessible name is a normal ARIA pattern, and it avoids a separate option. `placeholder` alone is not enough: HTML-AAM accepts it as a last-resort name, so axe passes it, but it stops contributing once the field has a value, which is the entire interaction after the first keystroke.

The results popup is a grid rather than a listbox for two reasons. Grid is a legitimate WAI-ARIA APG combobox popup type (the pattern permits `listbox`, `grid`, `tree` or `dialog`), and it is the right one here: each row carries more than one meaningful piece of content, a label and a keyboard shortcut or group, which is the condition under which APG points at `grid`. Because a combobox popup is taken to be a listbox unless the input says otherwise, the input sets `aria-haspopup="grid"`, and `aria-expanded` follows whether the grid is shown (it is hidden when nothing matches). Switching to listbox would also change what assistive technology announces for existing consumers, and `command.a11y.test.ts` pins the grid semantics. Keeping focus in the input, with active-descendant rather than roving tabindex, is what lets the user keep typing.

The active descendant waits for the user. The first result is highlighted from the start and Enter runs it, but `aria-activedescendant` appears only once the user has typed, pressed an arrow key or moved the pointer over a row, and goes again when the field loses focus. With it present on focus, NVDA and VoiceOver go straight to the first cell and never say that they are in a field to type in (#452). The APG pattern for a combobox with a grid popup sets it when the user moves into the popup, too.

Filtering is a caller-supplied hook. The default matcher uses case-insensitive substring matching over `label` and `keywords` joined into one haystack, with no fuzzy matching. Taking the matcher as a hook lets a host keep its own matching semantics and lets callers choose fuzzy matching without a breaking change to every consumer.

The live region stays local and bypasses the shared announcer. The shared `announce()` mounts its regions on `document.body`; this region lives inside the element, and a test finds it by querying `[role="status"]` inside the element. It is also the better fit: the text is a continuously updating status for the currently rendered list ("Results: 3"), owned by and co-located with the widget. The shared announcer instead de-duplicates transient cross-source announcements of discrete events.

Each row's button carries `data-highlighted` and `data-disabled` (ADR-0008 §2), the names the combobox and menu rows use. There is no `data-selected`: the highlight is the only state besides availability, and `aria-selected` repeats it for assistive technology. The shipped classes stay, so a consumer that restyles keys off the attributes and nobody's existing rendering changes.

## overlays/context-menu.ts

`ContextMenuElement` and `MenuElement` follow the same WAI-ARIA APG Menu Button contract: `aria-haspopup="menu"` and `aria-expanded` on the trigger where its role allows them, `role="menu"` content, roving-tabindex `role="menuitem"` children, Escape, outside-click and Tab dismissal, and activation that runs the item, closes, and restores focus. The deltas from `MenuElement` are the open trigger (`contextmenu`, a click, a touch or pen long press and the keyboard equivalents), the anchor reference (a point for right-click, the trigger box for keyboard), and trigger focusability (the trigger is a target area that need not be a button). The light-DOM contract has the same shape as `<sb-menu>` with different attribute names, so one page can host a dropdown and a context menu without collision.

Trigger role. `role="button"` is written only on a plain trigger: an element HTML gives no role or `generic` (`<div>`, `<span>`, `<canvas>`), with no `role` attribute and no control inside. A button's children are presentational, so on a card the role could hide the links and buttons in it, and on a `<tr>` it would replace the row semantics (WCAG 1.3.1 and 4.1.2). Every other trigger keeps its role and children and only becomes focusable; the pointer, long-press and keyboard paths, Enter and Space included, are the same on it. A custom element counts as not plain, because it may set its role through `ElementInternals`, which cannot be read from outside. Controls can arrive after connect (a nested custom element upgrades, a view re-renders), so a `MutationObserver` on a plain trigger adds or removes the role as they come and go; a `WeakSet` records which roles the element wrote, so it never removes the author's.

`aria-haspopup` and `aria-expanded` are written only on a role that supports both; on a generic element or a list item they are invalid and assistive technology may ignore them. `combobox`, `treeitem` and `row` are left out although ARIA allows `aria-expanded` there: on those it describes the listbox or the child rows, and stays the author's. `data-context-menu-state="open"` or `"closed"` is on every trigger (not `data-state`, which the author may use on a row), so a style does not depend on the role. It is the hook of every open trigger (ADR-0008); a row that an author also marks for selection needs another attribute for that.

A trigger that keeps its role does not say that it has a menu, so it should have a visible menu button that calls `show()`. The element does not generate one: its place, look and label are the author's.

Link trigger. A trigger that is a link (`a[href]`, `area[href]` or `role="link"`) keeps its activation: click and Enter follow it, and Space is left to the browser, as the APG link pattern has only Enter activate. Its menu opens from the context-menu gestures (right-click, long press, the ContextMenu key, Shift+F10) and `show()`, as the browser's own menu does on a link. Opening on click as well would navigate under an open menu. The click that ends a long press which opened the menu is cancelled, so the press does not also navigate.

Pointer and touch access. A click on a trigger that is not a link opens the menu, anchored at the pointer, as a button's would. A press on the trigger while the menu is open closes it on `pointerdown` through the outside-press dismissal, and the click that follows is swallowed, so the trigger toggles instead of closing and reopening. iOS Safari sends no `contextmenu` on a long press, so a touch or pen contact held 500 ms without moving more than 10 CSS px opens the menu at the contact point; lifting the finger, a larger move or `pointercancel` cancels it, and the click that ends a long press that opened the menu is swallowed. A mouse button held down does nothing. A click or press on a control nested in the trigger (a button in a row) belongs to that control; a `<label>` counts, as HTML's interactive content does, because clicking it operates its control. Ctrl+click is left to the `contextmenu` event macOS sends with it.

From code. `show(point?)` and `close()` are the pair every overlay element names its open and dismiss methods (`show`, because the private `open` flag has that name). `show(point)` anchors at viewport coordinates and `show()` at the trigger's box, as the keyboard paths do; on an open menu it closes without restoring focus and reopens, so it repositions. Whichever control called, focus goes back to the element's trigger, the element that carries `aria-controls` and the open state.

Keyboard access. A right-click-only affordance is a WCAG 2.1.1 keyboard failure, because there is otherwise no path to a context menu without a pointer. Windows and Linux keyboards carry a dedicated physical ContextMenu key (`KeyboardEvent.key === 'ContextMenu'`); `Shift+F10` is the near-universal software equivalent, works on keyboards without the dedicated key, and is what most desktop apps document. Real Chromium and Firefox also synthesize a native `contextmenu` event for these two key combinations, as if the mouse had right-clicked near the focused element. The element does not special-case that synthesis: `onContextMenu` tolerates being invoked while already open, closing and reopening at the new reference and never leaving a stale menu at a different position, so a browser that fires both a keydown and a synthesized `contextmenu` for one keypress just repositions harmlessly to a near-identical anchor. jsdom and happy-dom never perform that synthesis, so the unit suite exercises the keyboard path through keydown alone; `onTriggerKeydown` is not redundant with `onContextMenu` even though a real browser sometimes fires both.

Anchoring. A dropdown menu anchors to its trigger element; a context menu anchors to the pointer's coordinates. `AnchorController` is the single import site for `@floating-ui/dom` (`design-system-authoring.md` §5b): no primitive may import `computePosition` or `autoUpdate` directly, so hand-rolling `position: fixed` at the click coordinates is not an option. It would also lose `flip`/`shift` viewport-collision handling, which right-click positions need more than a trigger-anchored dropdown does, since a click near the viewport edge is common while a trigger's own box rarely sits flush against it. floating-ui's idiom for positioning against a point is a virtual element: a plain object exposing `getBoundingClientRect()` (https://floating-ui.com/docs/virtual-elements), which `computePosition` and `autoUpdate` accept natively (`ReferenceElement = Element | VirtualElement`). `AnchorControllerOptions.reference` therefore accepts `() => (HTMLElement | VirtualElement) | null`, and the element picks the shape per open. The controller's middleware has no branch on reference shape, so `flip` and `shift` keep the menu inside the viewport for a pointer anchor too. The keyboard paths have no pointer position, so the focused element's box is the standard fallback, the same anchor a dropdown menu uses.

Trigger focusability. A dropdown trigger is normally a real `<button>`; a context-menu trigger is conceptually the target area (a table row, a canvas, a card), which is often not a native interactive element. The Shift+F10 and ContextMenu-key path needs DOM focus on something to receive the keydown, so the target must be focusable. An already-focusable trigger, a real button or one the caller gave a tabindex, is left untouched. `aria-controls`, and `aria-haspopup` and `aria-expanded` where the role allows them, go on that same element rather than a wrapping container because it is the one focusable target-area node; splitting the ARIA state onto a non-focusable ancestor would disconnect it from the element that receives focus and the keydown. `MenuElement` applies the same reasoning to its button trigger.

Disabled items are enforced by the shared behavior in `menu-tree.ts`: Enter and Space never activate a disabled item, a pointer click on one is stopped in the capture phase before the caller's handler, and it stays in the roving-tabindex sequence (present, inspectable, inert), like `CommandItem.disabled` in `command.ts`.

Checkable items and type-ahead live in `menu-level.ts`, so all three menus share them. An item the caller marks `role="menuitemcheckbox"` or `role="menuitemradio"` keeps that role (`ensureMenuItemRole` gives every other item `menuitem`), and activating it neither closes the menu nor moves focus to the trigger; `aria-checked` stays the caller's, as `aria-disabled` does. Type-ahead (`MenuTypeAhead`) matches a printable character against the start of each item's label (`aria-label`, else its text without `aria-hidden` children), starting after the current item so a repeated letter cycles; a run of different letters within 700 ms is matched as a prefix. Ctrl, Meta and Alt chords are ignored, and Space still activates. Disabled items are matched too, since they stay in the roving sequence.

No live region. Opening moves real DOM focus onto the first menu item, and a screen reader's own handling of `role="menu"`, `aria-haspopup` and roving focus announces that transition, as with `menu.ts`. A redundant `announce()` call would speak it twice.

## overlays/dismissable-layers.ts

Escape closes the layer that opened last, one per press. Every open `sb-popover`, `sb-tooltip` and menu level (`sb-menu`, `sb-context-menu`, `sb-menubar`) is an entry in one module-level list with one `document` listener. Each used to have a `document` listener of its own, which ran in the order the layers opened, so an outer popover answered before the popover or tooltip in it (#868). A popover that looks for open layers inside itself would also fix those two cases, but it needs a rule for each kind of layer and says nothing about two that are not nested, such as a hovered tooltip beside an open menu.

A layer passes the key on when the focus is in something unrelated, so a search field or a modal dialog on top keeps its Escape. A tooltip never does, because a hovered one must close wherever the focus is (WCAG 1.4.13). Menus and tooltip triggers also hand the key to the list from their own listener, before it bubbles to an element around them that has a use for it, such as a grid. `sb-select` and `sb-combobox` keep the focus in their field and use the key there.

A menu closes when the focus goes to something outside its element, as a popover and a select do (#806). Focus going to nothing or to an element around the menu keeps it open: that is a click on something that takes no focus, or the window losing it. Escape closes such a menu through the list above, since no key reaches its popup then. The handler of an item that opens a dialog or focuses a field moves the focus out itself, so the menu is closed by the time the click reaches it, and it does not take the focus back.

## overlays/menubar.ts

A menubar is a row of top-level commands with roving tabindex across the row and lateral ArrowLeft/ArrowRight traversal between dropdowns while one is open. That lateral traversal is what makes it a single composite widget rather than several independent, adjacent `MenuElement`s.

Where submenu support lives. `menu-tree.ts`, an internal module that `sb-menu`, `sb-context-menu` and `sb-menubar` share: the open-level stack, owner wiring and naming, submenu anchoring, step-out, the in-level keyboard model and the content listeners, over `menu-level.ts`'s single-level pieces. It is parameterised by the item and content selectors, the element whose direction is read, and the root: a popup the element shows and anchors itself (`sb-menu`, `sb-context-menu`), or a row of top items with its own click, hover, key and next-or-previous callbacks (`sb-menubar`). The element keeps its trigger, placement attribute, long press and outside-press dismissal; a submenu is a DOM descendant of the root popup, so the existing `contains` checks still cover it. One listener set sits on the root popup, or the menubar host, and the level is resolved from the event target, because a listener per popup would handle a bubbled event once per level. Every open wires the items it is about to show, so items and submenus rendered after connect work. It is not exported: nothing outside the three elements needs it.

The focus follows an opened popup after 200 ms (#465). VoiceOver with Safari says an owner again about 110 ms after its popup appears (its position changes from "2 of 3" to "2 of 4"), which cut off the opened item every time. `aria-expanded` is not the cause: the repetition came when it never changed, and when it changed up to 250 ms later. An item focused up to 100 ms after the popup appeared was never heard, and one focused after 200 ms always. The item is highlighted at once, so nothing on the screen waits. Until the focus moves the owner holds it, also after a lateral hop in a menubar, and the next key press moves it first and then acts on the highlighted item. After a lateral hop the wait is 400 ms: one popup closes and another opens, VoiceOver repeats both owners, and 200 ms were too short in 2 of 10 tries. A popup opened by the trigger of `sb-menu` or `sb-context-menu` is not affected and takes the focus at once.

Nested menu elements are unsupported (#385). An `sb-menu` in a popup has its trigger outside the outer menu's items, or, with `data-menu-item` on it, a popup both menus claim, since an item owns its next sibling popup. A submenu covers the use, so `sb-menu` warns in development (`nested-menu-check.ts`, SB404) and neither element coordinates with the other.

The DOM contract. An item owns the `[data-menu-content]` that is its next element sibling, as in the APG menu examples: a top-level item (`[data-menubar-item]`) its dropdown, a `[data-menu-item]` inside a popup its submenu. Both shapes are structurally identical, which lets one recursive walk and one keydown model in `menu-tree.ts` handle a menubar dropdown, a dropdown or context menu and an arbitrarily nested submenu the same way, differing only by a `depth` number. A popup inside its owner would be part of the owner's name from content ("File File" while open), and an owner could not be a `<button>`, whose content cannot be interactive; as siblings, the popup is named by `aria-labelledby` pointing at the owner, and any element can be an item. The pair may be wrapped in one element for layout, such as an `<li>`; `menu-tree.ts` gives that wrapper `role="none"` when it has no role, so it does not separate the `menuitem` from its `menu` or `menubar`. Top-level items are the `[data-menubar-item]` elements outside every popup of the menubar. A level's items are every `[data-menu-item]` whose nearest `[data-menu-content]` is that level's, so they may sit in a `role="group"` while a submenu's items, or those of an `sb-menu` inside the popup, stay out. Owned content is found structurally with `item.nextElementSibling` rather than through a separate submenu-trigger attribute, because ownership is exactly "a menu follows this item".

A top item with no popup is a command. Enter and Space call its `click()`, so it runs through the same listeners as a mouse click (the disabled refusal included), once per press: an auto-repeated keydown does nothing. ArrowDown and ArrowUp never activate.

In all three menus one press of Enter or Space acts once (#865). The first keydown opens the menu and moves the focus into it, so the repeats of a held key arrive at the first item and would run it; after an item ran, they arrive at the trigger and would open the menu again. Both ignore a repeated keydown. The arrow keys still repeat.

Why not `RovingTabindexController`. `roving-tabindex-controller.ts` implements the WAI-ARIA Listbox pattern by default, and its role options cover flat sets such as a toolbar. A menubar also needs `aria-expanded` and submenus, which it has no concept of; it does not wrap, while APG menubars do; and it has no hook for opening a menu on arrow-move or for lateral traversal between adjacent open dropdowns, which is the hard part of this primitive. `menu.ts` makes the same call for its single-level roving highlight.

The menubar-distinguishing behavior. With a menu open, ArrowLeft and ArrowRight do not move the roving highlight inside that menu, which is ArrowUp and ArrowDown's job; they close the current top-level dropdown and open the adjacent one, wrapping. APG treats this lateral hop as the point of the composite widget. The rule that resolves the "ArrowRight also opens a submenu" ambiguity at every depth follows the Windows, macOS and GTK convention: the open-direction key opens the highlighted item's submenu when it has one, and only otherwise does depth matter. At depth 0 the key hops laterally; deeper, the open submenu has nowhere further to go. The close-direction key steps out one level and returns focus to the owning item, or hops to the previous top-level menu at depth 0.

RTL. Only the inline axis inverts (`design-system-authoring.md` §5j, rule 4). Direction is resolved per keystroke and never cached, so a runtime `dir` flip or a `dir="ltr"` island takes effect immediately, as in `ui/tabs.ts`. Three things invert together: closed-menubar roving traversal, the lateral hop, and the submenu open and close keys. ArrowUp, ArrowDown, Home and End never invert, because they follow the block axis and reading order. `menubar.rtl.test.ts` asserts the non-inverting keys explicitly, per §5j's warning that an inversion-only suite would pass even if the wrong axis had been flipped.

Submenu placement is a separate, positioning-level RTL decision. `AnchorController`'s `placement` option accepts a getter for values known only after connect, so a direction-aware value is all that is needed, but it is not automatic. floating-ui's `isRTL` platform check mirrors the cross-axis alignment suffix on `top` and `bottom` placements, which is why the top-level `'bottom-start'` needs no RTL handling, as in `menu.ts` and `context-menu.ts`. `'left'` and `'right'` are physical main-axis values floating-ui does not swap: in `@floating-ui/core`'s `computeCoordsFromPlacement`, only the cross-axis code paths read `platform.isRTL`. Choosing the physical side per direction is `menu-tree.ts`'s job.

Disabled items. `aria-disabled` is checked at the single choke point every open path (keyboard, click, hover) funnels through, the `isMenuItemDisabled(owner)` guard in `MenuTree.open`, so a disabled item never opens a submenu it owns. Enter, Space and pointer clicks never activate a disabled leaf item because the capture-phase click listener in `menu-tree.ts` calls `stopPropagation`: capture always reaches an ancestor before its descendant target, so it runs before the item's own bubble-phase listener. A disabled item stays reachable by keyboard, following APG's requirement to keep it discoverable in the tab sequence, as in `MenuElement` and `ContextMenuElement`. When a lateral hop lands on a top-level item that cannot open (it is disabled, or owns no menu), `#openTopMenu` still closes the open menu and focuses that item, so the roving tab stop, the focused element and the open menu never disagree.

No live region. As in `context-menu.ts`, opening and closing moves real DOM focus, and native `role="menu"`, `role="menuitem"`, `aria-expanded` and roving-focus handling announce the transition. There is no discrete, focus-independent event to narrate, unlike `announcer.ts`'s use cases such as a toast or a form error.

Styling. Like `MenuElement` and `ContextMenuElement`, the element renders no markup and ships no default classes. Consumers, the gallery entry among them, supply their own look with the same bridged app-level utility classes (`bg-surface`, `border-border`, `data-[highlighted]:bg-accent-soft` and so on) the menu and context-menu gallery sections use. Appearance keys off the ADR-0008 `data-state` and `data-highlighted` seams the element writes.

## overlays/dialog.ts

Small-viewport containment. The height cap is a height constraint, so it is not gated on a width breakpoint: a viewport that is short but narrow (a phone, a zoomed desktop window, mobile landscape) needs it most, or long dialog content pushes past the bottom of the viewport with no way to reach it. An `inline-start`/`inline-end` drawer is full height, so its cap is `100dvh` itself; the centred surface and the `block-end` sheet stop 2rem and the safe-area insets short of it. Edge drawers also reset the UA's `margin: auto` and the inset opposite their edge (`packages/ui/DESIGN.md`, "drawer.ts").

The cap is an inline `max-height` written through the CSSOM (never a `style` attribute, which a strict `style-src` CSP blocks) rather than Tailwind utility classes, because it composes a `calc()` with the safe-area insets and, for a drawer, a `min()` with the size ceiling. It is a single `dvh` value. An earlier `vh`-then-`dvh` pair never worked as a fallback: the value contains `env()`, and a declaration containing `env()` or `var()` is always valid at parse time, so an engine without `dvh` would reject the second declaration only at computed-value time, after it had already replaced the first, and the dialog would have had no cap at all. The cap is written once per change and skipped on a re-render that leaves it unchanged. `dvh` tracks the actual visible viewport as mobile browser chrome (URL bar, toolbars) shows and hides; plain `vh` on those browsers is pinned to the largest possible viewport and under-reports how much chrome may cover the page, which is backwards for a cap meant to keep content reachable. Subtracting `env(safe-area-inset-*, 0px)` (the explicit 0px fallback is supported since iOS 11.2) keeps the dialog clear of a notch or home indicator in landscape. `dvh` is Baseline widely (low date 2022-12-05), so under ADR-0011 §1 it is adopted directly, with no fallback and no ledger row.

The content region owns scrolling while the `<dialog>` stays fixed. The dialog is a fixed-max-height flex column whose header (title and close, `shrink-0`) never scrolls out of reach, followed by the content region, the one scroll surface, and the `footer`, when there is one, which stays in view too. The region is wider than its content by the room of a focus ring, taken back with a negative margin, so that its `overflow` cuts no ring (#535), and `scroll-padding` keeps that room when focus scrolls to a control. `min-h-0` is required because a flex child's default `min-height: auto` refuses to shrink below its content's natural height, which would push the dialog past its own `max-height` instead of scrolling internally.

A header and footer that leave little room scroll too. A long title or description on a short viewport (400% zoom) would fill the capped dialog and leave the content region no height, with the end of the header cut off. When the region would get less than 96px, `data-dialog-stacked` goes on the dialog and the region: the dialog becomes the only scroller, and the header and footer scroll with the body. While the dialog scrolls, the region is the Tab stop, and its arrow keys scroll the dialog, because `<dialog>` itself must not have a `tabindex`. The test compares header and footer with the height cap, which is the same in both layouts, so the two cannot alternate. A `ResizeObserver` on the dialog, its header and its footer repeats it while the dialog is open. A media query cannot replace it, since it does not know the height of the header.

While the content region scrolls, it is a Tab stop, so it is reachable and scrollable by keyboard (arrow keys, Page Down, Space) even when none of its descendants are focusable: a scrollable region with no focusable content is a keyboard dead end in some browsers, and making the scrolling container itself a tab stop is the SCR29-style technique. While nothing scrolls it has no `tabindex` and no role, where it would be an extra stop that does nothing, and in an alert dialog without a body an empty one. `scroll-stop.ts` watches this, as it does for a popover, so late content, larger text and a smaller window make the stop when they make the region scroll, and a focused region keeps it. It is a Tab stop, so it is one of the stops the focus trap moves through. It is a `role="group"` without a name; `region` would add a landmark inside the dialog. It was labelled by the dialog title until #453: when a dialog opens with the focus inside a named group, VoiceOver with Safari says the group's name and leaves out the dialog's role, title and message, so an alert dialog was heard as a button in a group. Any name does it. An unnamed group and no role at all were both read in full, and NVDA reads the three alike. The initial-focus lookup searches only the region's descendants, excluding the region itself, so it does not change which element receives initial focus.

Finding actual Tab stops. The focus trap's stops and the initial focus come from `tabbable.ts`, shared with `popover.ts`: a broad candidate selector (links, buttons, form controls, `summary`, `[contenteditable]`, `[tabindex]` and the rest), filtered by a test of each element: `tabIndex` of 0 or more (an editing host without a `tabindex` counts as 0), enabled, outside `inert`, and passing `checkVisibility()`. Hidden inputs are excluded. `checkVisibility()` is false inside `hidden`, `display: none`, a closed `<details>` and `visibility: hidden`. A selector cannot see any of those, and a stop that is not a real Tab stop (a combobox's hidden input) would be focused by the trap or, as an end, never reached. `tabOrder` puts them in the browser's sequential order: positive `tabindex` values first, ascending, and a named radio group as one stop (its checked button, or its first going forward and its last going back).

The trap moves focus on every Tab (#232). `#handleKeydown` calls `preventDefault()` on every Tab and Shift+Tab inside the dialog and focuses the next or previous stop in its own list, wrapping at the ends (`nextTabStop`; from an element not in the list, such as a `tabindex="-1"` row, the nearest stop after or before it in document order). An earlier trap intercepted only Tab on the last stop and Shift+Tab on the first and left every other press to the browser, which holds only while the browser's Tab visits the same stops. With macOS keyboard navigation off (the default), Safari's Tab reaches only text fields and lists and Option+Tab reaches every control, so in a dialog of buttons Tab never landed on an end and one press left the dialog. Owning every press makes containment independent of the platform's Tab. The trade-offs: in that Safari mode Tab inside a modal now reaches its buttons and links as Option+Tab does (focus cannot otherwise reach them without a pointer, and an APG modal cycles through all of its controls); Option+Tab is handled the same way; Ctrl+Tab and Cmd+Tab are left to the browser. A press an inner trap already claimed (`defaultPrevented`, such as `<sb-date-picker>`'s calendar inside the dialog, which listens on its own element so it runs first) is left alone. Controls in a shadow root are not stops; nothing in StateBloom renders into one.

Initial focus is the first of these that takes focus: `initialFocus`, an `[autofocus]` element in the dialog, the first Tab stop in the content region if it is in view, or, where that region has none and shows as a whole, the first one in the footer, the close button, and, where a page hides that, the content region while it scrolls. A Tab stop below the fold is passed over (#665): focusing it scrolls, so a long text with one action opened at its end, showing the last lines and a button that agrees. "In view" means all of it shows in every box up to the dialog that cuts off its overflow, a scroller inside the body included. Without `initialFocus` and `[autofocus]` the dialog and region are scrolled to their top first, which matters for an overlay opened a second time. `showModal()` has already focused an `[autofocus]` element, so it is focused again rather than overridden; testing whether the dialog already holds focus would not tell autofocus apart, because `showModal()` always focuses something in the dialog (the close button, first in the header, when nothing has `autofocus`).

A field that restores its caret gets the initial focus two frames later (#461). VoiceOver with Safari left the dialog out when it opened on a field whose `value` property was set, for two reasons. `focus()` puts the caret back where the value left it, and WebKit reports that as a caret move by the user, so VoiceOver says the word at the caret and cuts the dialog off within 10 ms. The browser's own dialog focusing steps place no such caret, but the focus has to move once, and a single focus change that arrives together with the dialog is often lost: the element is not in the accessibility tree yet and VoiceOver stays on the opener. The usual two moves, to the close button and on to the target, hide that for every other target. So for this one the dialog opens at once with nothing focused, and two frames later it closes and opens again in the same task with `autofocus` on the field. On hosted runners VoiceOver read none of 15 openings before and all of 20 after. Rejected, with the openings read: `autofocus` during the first `showModal()` (about half), opening twice in the click task (24 of 35), stepping out of the field and back (none of 35). The cost is the two frames, in which a pressed key other than Escape does nothing, and in Safari a caret at the start of the value, where Safari puts it in any dialog that opens on an `autofocus` field; before, it was at the end. Chromium and Firefox keep it at the end. A field whose text is selected or whose caret was put elsewhere before the dialog opened keeps that, and it and every other target get the focus in the opening task as before.

A field that controls a selected row waits the same two frames (#468). The first row of `sb-command` has `aria-selected="true"` from the start. When the dialog appears, Chrome reports each selected row in it as a new selection, and NVDA answers a selection inside what the focused field controls (`aria-controls`) by dropping its speech and saying the row, so the dialog and the field were never heard. The report and the focus came together; two frames later the report is over. Measured with NVDA and Chrome, five openings each: leaving `aria-selected` or `aria-controls` out until the user moves works too but changes the semantics; setting `aria-selected` later only moves the interruption; restoring `aria-controls` after 250 ms is too early and after 500 ms is not, which is a race. A dialog that StateBloom does not open keeps the interruption.

Focus restore runs once per open: after a close by the user, when `open` is cleared from code, when a required option is taken away and on removal while open: to the element focused before the dialog opened when it is still in the document and takes focus, else to `fallbackFocus()`, else to the main landmark. `fallbackFocus` is a function because the element it names often exists only after the change the dialog made (the row after a deleted one). The main landmark is the default because it puts a screen reader's reading position at the page's content rather than at the top of `<body>`; a `<main>` without a `tabindex` gets `tabindex="-1"` until it loses focus, since removing it while focused would drop focus again, and focus does not scroll it. A close releases the scroll lock before `dialog-close`, so a listener that removes the element does not restore focus from `disconnectedCallback`; the close restores it once the event has been dispatched.

Page scroll lock. A modal `<dialog>` does not stop the page behind it scrolling, so each open overlay holds one count of a lock that writes `overflow: hidden` on the root element; the first holder saves the author's inline value and the last release restores it. Hiding the overflow removes a classic (space-taking) scrollbar, which would widen the page and shift it sideways on every open and close. When the page shows one (`innerWidth` above the root's `clientWidth`), the first holder also writes `scrollbar-gutter: stable` on the root and the last release puts back the author's inline value. The gutter reserves the space for the viewport itself, so in-flow, sticky and `position: fixed` content all stay put. The alternative, a `padding-inline-end` of the measured scrollbar width, keeps in-flow and sticky content still but lets fixed content (a header with `right: 0`) move by the scrollbar's width, since padding on the root does not change the viewport fixed content is placed against. Overlay scrollbars take no space, so nothing is written for them; writing the gutter then would add a gap that was not there. `scrollbar-gutter` is Baseline newly available and sits behind a capability check (`'scrollbarGutter' in style`) with a row in the expiry ledger; an engine without it keeps the shift.

The close button is 32×32 CSS px, never under `--sb-target-min` (44px with a coarse pointer), and has a hover background so the target is visually legible. For SC 1.4.12 Text Spacing the size stays fixed: its content is a single non-whitespace "✕" glyph standing in for an icon, so there is no run of text for a text-spacing override to wrap.

`flex` and `flex-col` are gated behind Tailwind's `open:` variant (`open:flex open:flex-col`, that is `&[open]`). Chromium's UA stylesheet hides an unopened `<dialog>` with a plain `dialog { display: none; }` type-selector rule; any class selector outranks that on specificity and would keep the dialog laid out, and so hit-testable and visible, after `dialog.close()` removes `open`. Scoping the display utilities to `[open]` avoids the specificity fight: while closed, no author rule sets `display`, so the UA's own `dialog[open] { display: block }` and `dialog { display: none; }` pair governs.

Open modal dialogs. A dialog opened with `showModal()` is recorded in `open-modals.ts` after focus is placed in it, and dropped on every close route (its own close, a native close, `open` cleared from code, removal while open) before `dialog-close` and focus restore. The toast stack and the announcer regions follow the topmost entry; see `overlays/toaster.ts`. A native close that lands while a `beforeClose` hook is pending drops the entry at once, since the surface is already hidden, and the hook still completes the close. The second `showModal()` for a field that restores its caret puts the dialog above the toast stack in the top layer without changing which modal is topmost, so `notifyOpenModals(true)` tells the followers and the toaster shows its stack again (#864).

`open` is a state both sides write (ADR-0041 §6). The dialog opens in the first render that has `open`, `heading` and `body`, so an element that is set up before it is inserted opens as it is inserted, which `openDialog()` relies on. Clearing `open` from code closes in the same call, unlike other writes: focus is back when the call returns, and a pending `beforeClose` is dropped. A close by the user keeps `open` true until `beforeClose` has settled, because the dialog is still there and still modal; then it closes the dialog, clears `open`, fires `dialog-close` and restores focus. Focus comes last so that a listener can put the element that `fallbackFocus` names into the page. A disconnected element closes its dialog but keeps `open`, so moving it in the page shows it again.

Motion of a centred dialog (ADR-0049). The element closes its `<dialog>` in full, as it would without an animation, and then shows it again as an `inert` `popover="manual"` that fades out. A hook that holds the dialog open would keep the page inert for the length of the exit. `inert` goes on before `showPopover()`, because the popover focusing steps focus a `<dialog>`. The `open:` variant of the surface classes matches `:popover-open`, so the closed dialog is laid out as before, and the backdrop of a popover never takes a pointer. The exit has no first keyframe: it starts from what shows, and the enter keeps running under it until the exit ends. A second dialog that opens while one fades out skips the fade of its backdrop, or the page would flash between them. The dialog that opens again in place for VoiceOver gets a new `::backdrop`, and Chromium drops the animation of the old one, so the fade is started again where it was. The enter starts after the dialog was measured and focused; what measures it later (`outerHeight()`) reads the layout size, which a transform does not change.

Swiping a drawer away (`swipeable`, `overlays/dialog-swipe.ts`, #1161). The browser's own scrolling is the gesture, so the drawer follows the finger off the main thread, and the hand-over from the content to the drawer is the browser's. The `<dialog>` cannot be the surface then: it fills the viewport, with a scrim, and in it a scroller with two snap points, the stage that holds the surface and an empty one. The empty one is as long as the way the surface goes, and not as the viewport, since the browser turns half way between the two; a low sheet on a tall phone would otherwise be off the screen before it let go of it. An `IntersectionObserver` reports the surface once it has left, and the close goes through `requestClose()` and so through the `cancel` handler, which keeps a `persistent` dialog. `beforeClose` does not run, since there is nothing left to see.

Only a finger may move it. A wheel, PageUp or a screen reader's own scrolling goes on to the scroller at the end of the content too, and would close a drawer that the user only wanted to read. So the scroller has `overflow: hidden` without a touch screen (`any-pointer: coarse`), and a scroll that did not start with a `touchstart` is taken back at once. The structure is settled when the dialog opens: changing it later would render the content again and lose its focus. The scrim follows the `scroll` event and not a scroll-driven animation, which not every supported engine has; the listener is there for the other reason already.

Exit-animation seam. With the `[open]` gating, a synchronous close leaves no paint window in which a closing overlay could animate its exit (the exit-before-unmount contract in design-system-authoring.md §5c). `beforeClose` is opaque because of layering: this package sits below `@statebloom/ui`, so a placement-aware exit animation cannot live here; `openDrawer()` owns its keyframes and its slide in its own layer and hands this element only a promise. The no-hook branch is explicit rather than an unconditional `await` so overlays that do not opt in keep their synchronous close.

## overlays/popover.ts

Before the element is defined. An author can write `popover` and `popovertarget`, and the browser then opens and closes a popover or a menu without us (#1184). On connect the element takes over. It sets `popover="manual"` whatever the author wrote, since with `auto` the browser would close the popup without the menus knowing. Where a click listener opens the popup (the menus, and `sb-popover` in a browser without `command`), it removes `popovertarget`: the two together opened and closed the popup in one press in all three engines. A popup the user had opened stays open, with the focus where it was in it, unless the focus has gone to something outside the element, where it must not be taken from. Changing `popover` closes the popup, so the element opens it again. In `sb-menubar` the focus goes to the first item of that menu. `pre-upgrade.css` does not hide a popup with `popover`, or the one the user opened would stay out of sight for ten seconds.

Scrolling by keyboard. Popover content may hold only text, or text after its last control, so while it scrolls the content is a Tab stop. It already has the `dialog` role and a name, so the stop is announced. The `tabindex` is absent while nothing scrolls, where it would be an extra stop that does nothing, and an author's own `tabindex` is left alone. Content with a `menu`, `listbox`, `grid` or `tree` role gets none: its items take focus and scroll it.

Escape in the content. The trigger gives up `popovertarget` and says collapsed, takes the focus two frames later, and then the content closes, as in `sb-app-shell` (#1038). With the focus moved in the same task, NVDA with Firefox said "expanded" for the closed popover and did not correct it in 19 of 20 tries; in this order it said "collapsed" in 40 of 40 (#1043). NVDA with Chrome and VoiceOver said "collapsed" either way. When the focus is on the trigger already, there is none to move, and the content closes at once.

## overlays/select.ts

Where `ComboboxElement`, the closest analog, is a single stateful element rendering its whole subtree from its own properties, a Select is a family of coordinated parts. The parts and context convention is documented in full in ADR-0010 and design-system-authoring.md §5d.

The trigger shows its label from an open shadow root, the only one in the package (ADR-0017, profile 4). The author's text is the placeholder and has to give way to the label, but an element never changes its author's nodes (ADR-0041 §4), and CSS can hide elements and not text. The shadow root has manual slots for the author's elements and one text node, a copy of the author's text or the label. The text itself is never slotted, because Firefox drops the touch events of a tap on slotted text. The accessibility trees of Chromium, Firefox and WebKit are the same as when the label was written into the light DOM.

The root owns all state: the selected value or values, open, the highlighted value, and the registered item set. The provided context value is a stable handle object whose reactive fields are signals, so the provider hands down one object with no re-notify churn, and each part re-syncs through its own `effect()` reading only the signals it cares about. This is the signals-first reactivity the package uses everywhere; as `context.ts` puts it, signals cover the value-changes-over-time need that `ContextRoot` is otherwise reached for. The parts (`SelectTriggerElement`, `SelectContentElement`, `SelectItemElement`) consume the context through a one-shot `ContextConsumer`, taking the stable handle once on connect.

DOM focus stays on the trigger the whole time, like `ComboboxElement` and the APG Select-Only Combobox pattern, because focus never enters the popover; that is why the active option is tracked with `aria-activedescendant` rather than roving tabindex. `AnchorController` is the single floating-ui site, and the root starts and stops it as the listbox opens and closes.

A disabled option can be highlighted by the keyboard but not selected, the rule every popup list here follows (APG, "Focusability of disabled controls"; design-system-authoring.md §"reach"), so a user can discover the option and hear that it is unavailable. Opening therefore highlights the first selected option even when it is disabled. Type-ahead on a closed single select selects its match, so there alone it passes over disabled options. Tab and Alt+ArrowUp close the list even when the highlighted option cannot be committed.

`asChild` is not supported, a rejected alternative in ADR-0010. In custom elements the part element already is the re-taggable composable unit, so React's "merge props onto an arbitrary child" escape hatch solves a problem light-DOM custom elements do not have.

A multiple select follows native `<select multiple>` form semantics. It builds its own entries, so it reads the host `name` itself: an absent or empty `name` submits nothing, and a renamed `name` or a toggled `multiple` rebuilds the entries at once. Disabling an open select also releases its listeners.

## overlays/toast.ts

Persistence exists because a consequential, recovery-relevant failure must not vanish on the same short auto-dismiss timer as an ordinary success acknowledgement before the user reads or acts on it.

The shape is an explicit `ToastOptions.persistent` boolean. A magic duration such as `{ duration: Infinity }` would obscure the intent. A reader of that call site would have to know the toaster's internals to realize `Infinity` means "never auto-dismiss" rather than "very long", while a named `persistent` field says what it means. Persistence is not a new `ToastType` because it is orthogonal to success and error: a third union member (`'critical'`) would force every switch over `ToastType` to grow a case for a duration concept unrelated to the toast's kind. Leaving `persistent` optional keeps one- and two-argument `toast.success` calls auto-dismissing. An `error` toast and a toast with an `action` also stay until dismissed unless the call sets an explicit `duration`: a user who reaches a toast from the keyboard (F6) or on a touch screen needs time to read it and to reach its action (WCAG 2.2.1). They keep their role-based announcement; the toaster treats them like a persistent toast only for layout, so one that stays does not starve the queue.

`toast.critical()` exists because a raw `{ persistent: true }` option is easy to reach for on a merely annoying error too; a named entry point marks the critical, recovery-relevant failure. The cross-primitive policy is in guides/design-system-authoring.md.

Retraction. A persistent toast must stay until dismissed or until the underlying condition resolves, for example a failed sync recovering on its own, and the second half needs a programmatic path. `emit()` returns the new toast's id, and a second, independent channel carries `toast.retract(id)` calls to the toaster. The element routes a persistent toast's speech through `announce()`, keeping that responsibility and its imports out of the bus.

Buffering. A toast emitted while no toaster is connected (during boot, a route change, or while a toaster is being moved) would otherwise vanish while `emit` still returned an id, and a failure notice such as "Could not save: connection lost" is exactly what the user must see. Later subscribers see only toasts emitted after they subscribe. The buffer is bounded so a page that never mounts a toaster cannot leak, and an entry past the age limit no longer describes what the user is doing. A console warning instead of buffering would reach only a developer, leaving the user without the failure notice.

## overlays/toaster.ts

Speech. Every toast is spoken through `announce()`, once, when it becomes visible: an error assertively, a success politely. A live region inserted together with its text is often silent (WCAG 4.1.3), and a toast is exactly that, a new element carrying its message. The `announce()` regions are in the page before any text is written to them, and the toaster mounts them with `mountAnnouncer()` when it connects, so the first toast does not race the regions' own insertion. A wrapper live region on the stack would also exist ahead of its text, but it would speak the dismiss button and every removal with it, and would leave a paired durable surface to speak the same failure a second time.

One voice per toast. A toast is `role="status"` with `aria-live="off"`, so it can be found in the notifications region and is not a live region. No toast is `role="alert"`: Chromium raises an alert event when an element with that role is inserted, whatever its `aria-live` says (`ui/accessibility/ax_event_generator.cc`), so the toast would be spoken a second time. Severity reaches a screen reader user through the message and its politeness; `data-toast-type` carries it for styles and tests.

Persistent toasts. A persistent toast is meant to be paired with a durable surface, an inline, page or dialog error, that may also call `announce()` with the same text; the cross-source de-dupe collapses the two into one spoken announcement when both use the same politeness. Its message is therefore announced alone. Any other toast with an action is announced with the action's label after the message, since the user would otherwise not learn that there is an Undo to reach with F6. Having every durable surface skip its own `announce()` while a toast with the same text is visible would push that coordination onto every surface author.

Urgency. `announce()`'s own header reserves `assertive` for interrupting conditions and says a durable, re-readable surface plus a polite announcement is usually right. An error toast is spoken assertively all the same, persistent or not, which is the urgency `role="alert"` gave it. The counter-argument is that an error toast does not time out, so nothing is lost by not interrupting; either way, urgency should change for every error toast together. None of this has been verified against real screen readers.

The `duration` attribute. WCAG 2.2.1 lets a time limit stand when the user can turn it off or extend it, and only the application can offer that setting, so the toaster takes one attribute for the toasts that follow its default. `off` is a word, in line with the rule against a magic duration in `overlays/toast.ts`. A toast's own `duration` wins, because its call site knows its message. An error toast and a toast with an action keep no timer whatever the attribute says: a page-wide number must not start a countdown on them. With `off` a plain success never expires either, so it and a toast that stays until dismissed show side by side. A second plain success waits until the first is dismissed, as a second error does.

Repeats and the bound (#759). A retry or poll loop that calls `toast.error('Sync failed')` would fill the queue with toasts that never expire, to be dismissed one at a time. A toast that equals one in the queue joins it, and is not announced again. Equal includes `duration` and `persistent`, so that a toast with a timer never stands in for one that has to stay. One with an action never joins: two "Archived" toasts undo two different things. Every id a call returned retracts the joined toast, because a loop keeps the first id or the last and the user sees one notice. The toaster remembers the last 1,000 such ids and always the first. A repeat gives a toast on screen its full time again only while nothing else waits, or a loop would keep the others from the screen. Distinct messages are capped at the number the bus buffers. A persistent toast is never dropped, since it reports something that still holds.

Focus not obscured. At 320 by 256 CSS px (1280 by 1024 at 400% zoom) a toast at the top can cover a focused button completely (WCAG 2.4.11). Scroll padding on the page is not a fix the toaster can make: which element scrolls is the application's choice, and padding does nothing for a control that cannot scroll away, such as one at the very top of the page. Moving the stack, which is out of flow, changes no layout of the page. It moves once and stays, rather than returning when focus moves on, so it does not jump on every Tab. The trigger is more than half of the control and not all of it, because a sliver of a button does not show which one has focus. Only `:focus-visible` counts: a pointer user's toast stays at the top. An `IntersectionObserver` cut down to the stack's box reports a control that gets under it later, through a scroll or a drawer sliding in, without a listener on every scroll. `toaster.obscured.test.ts` measures this with `elementFromPoint`.

F6. Nothing on screen shows the key. The notifications region carries `aria-keyshortcuts="F6"` for assistive technology that reads it, and the README asks the application to list the key in its own keyboard help.

The English default for aria-labels, or the host-configured provider, resolves through the overlay-messages seam, and registration through `defineToaster` rather than a module-load side effect, the same seam `DialogElement` uses.

Modal dialogs. Under `<body>`, a toast is unusable while `openDialog()` or `openDrawer()` is open. The HTML "blocked by a modal dialog" rule makes everything outside an open modal `<dialog>` inert, so its Undo and Dismiss buttons are dead and the hover and focus pauses cannot engage. The dialog's `::backdrop` paints over it, and Chromium and VoiceOver leave content outside the modal out of the accessibility tree, so no `announce()` speech is heard. That is exactly where `DialogAction.onSelect` tells a caller to report a failed action. Decision: while an `DialogElement` modal is open, the toaster and the `announce()` regions live inside the topmost open modal dialog and return to their original position when none is open. The rejected alternative, a `role="status"` region in each overlay that toast and `announce()` speech route to while it is open, fixes speech only: a sighted user still sees an inert, dimmed toast.

The open signal uses the module-level registry `open-modals.ts`. An `overlay-open` event would miss some state changes. Clearing `open` and removal while open end a modal without `dialog-close`, a listener on `document` misses any event a consumer stops from propagating, and the stack order falls out of the registration order: the topmost modal wins, and closing it hands the stack to the next one down. `DialogElement` drops its entry synchronously on every close route, before it dispatches `dialog-close` or restores focus. Only dialogs opened with `showModal()` count. The non-modal fallback and the non-modal overlays (popover, menu, tooltip) attract nothing, and a modal the page opens itself with `showModal()` is not tracked.

The relocation rule for timers. A relocation is not a disconnect: the callbacks the move runs return at once, so every timer keeps running untouched. Remaining time is unchanged, nothing restarts or extends, and no toast is dropped or shown twice (`toaster.a11y.test.ts`, "toast timers behave per the documented relocation rule"). Hover and focus holds carry over, with one exception: a DOM move drops focus out of the moved subtree, and jsdom (like some engines) fires no `focusout` for it, so a toast that held focus resumes its full duration as if focus had left it. A move by the app is not a relocation and still runs the full disconnect and connect, which re-arms visible timers with their full duration.

Focus. A relocation never calls `focus()`. `DialogElement` records its dialog after placing focus in it and drops the record before restoring focus to the invoker. The stack is appended after the dialog's content, so its buttons are the last stops of the dialog's focus trap and are never the initial focus target.

Removal. When the dialog hosting the stack leaves the document, the stack goes to the next open modal or home: through the overlay's own disconnect when the `<sb-dialog>` is removed, or through the toaster's `disconnectedCallback` when the `<dialog>` alone is removed, since the toaster is still under a parent then. A toaster the app removes stays removed. If its home container left the document too, the toaster ends where it would have without the move: detached and torn down. The announcer regions come back through the same registry change, or on the next `announce()` when the `<dialog>` alone was removed.

Positioning. Inside the dialog, `position: fixed` resolves against the viewport, and the dialog's `overflow: hidden` does not clip a descendant whose containing block is the viewport. A `transform` on the dialog breaks that: the dialog becomes the containing block. `openDrawer()` slides its `<dialog>` with `transform`, and Motion commits the final `translateX(0)`/`translateY(0)` as an inline style; `openDrawer()` drops that property a frame after each slide ends, so a resting drawer is untransformed. While a slide is running the dialog is still transformed, and a fixed stack would ride along in the drawer's top-end corner, over its header and close button. While hosted, the stack is therefore a `popover="manual"` shown in the top layer, where its containing block is the viewport whatever its ancestors' `transform` or `overflow`, painted above the dialog. It stays a DOM descendant of the dialog, which is what keeps it out of the inert set and inside the dialog's accessibility subtree. `manual` means no light dismiss and no other popover closed; no toast carries `autofocus`, so showing it takes no focus. Inline declarations undo the UA `[popover]` rule (`inset: 0`, `margin: auto`, border, padding, `overflow: auto`, `Canvas` colors), and the stack drops the popover again at home. The Popover API is Baseline newly (low date 2025-01-27), so it sits behind a capability check whose fallback is the fixed stack inside the dialog, with ADR-0011 ledger row `popover`, deleted on 2027-07-27.

Motion (ADR-0049). A dismissed toast leaves `toasts` and lit-html's render at once, and the removed element, still whole, goes back into the stack out of the flow while it fades out. The template of a toast holds nothing of the application's, so the element can be kept without anyone noticing. Rendering it as a leaving toast would put a second list beside the queue and make every reader of the stack (focus, F6, the timers, the placement) tell the two apart. `requestRender()` compares the toasts before and after each render, so a toast that expires, is retracted or joins the stack animates like one that is dismissed. A toast that moves again while it moves starts from where it shows.

What the tests verify and what only a browser shows. jsdom has no layout, no inertness, no accessibility tree and no Popover API. `toaster.a11y.test.ts` and `announcer.modal.test.ts` assert the DOM contract: the stack and regions are descendants of the topmost open modal dialog and return to their original position on every close route and on removal, timers follow the relocation rule, focus is untouched, the stack keeps its `fixed` class without the Popover API, and with a stubbed Popover API it is shown as `popover="manual"` with the UA reset and dropped at home. The rest can only be seen in a real browser: that a toast inside the dialog is operable and in the accessibility tree, that the top-layer stack is laid out against the viewport over a drawer's committed `transform`, and that the fallback stack sits inside the drawer. Observed once with Playwright in Chromium, Firefox and WebKit at 1280×800, over a drawer carrying `transform: translateX(0)`: the hosted stack at `left:880 right:1264 top:16`, the same box as at home; the Dismiss button receiving a real click; Chromium's accessibility tree holding the toast's alert node and omitting a `role="status"` outside the dialog; and, with `showPopover` deleted, the fallback stack in the drawer's corner at `left:463 right:847 top:33`. None of this is automated, because no overlay browser spec exists; the harness pattern does, in `packages/ui/src/checkbox.browser.test.ts` and `packages/router/src/navigator.browser.test.ts`.
