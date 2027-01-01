# ADR-0045: Own signals, lit-html templates, no compiler, and updates that finish at once

- Status: Accepted
- Date: 2026-12-28
- Amended: 2027-01-01 (#702: §5 has the `watch()` directive, which binds one signal to one place; the owner
  decided to build it after the first measured run, #433)
- Scope: how `@statebloom/view` turns state into DOM.
- Related: [ADR-0006](0006-reactive-controller-protocol-scoped-registry.md) (controllers),
  [ADR-0017](0017-progressive-custom-element-ownership.md) (ownership and the light DOM) and the
  [runtime authoring contract](../guides/runtime-authoring-contract.md) §1 (the timing in detail).

> **One-line rule.** State lives in StateBloom's own signals. A template is a `lit-html` template that reads
> them. When `set()` returns, the DOM is up to date. No build step is needed.

## Context

The renderer has to suit elements that run inside other frameworks, in pages with and without a bundler, on
screens with large tables. Four questions follow: whose signals, whose templates, whether to compile, and when
the DOM changes. Each answer is visible in every component anyone writes, so changing one later means
changing them all.

## Decision

### 1. The signals are StateBloom's own

`packages/view/src/signals.ts` has the core, with no dependency. A signal is read by calling it, `count()`, and
written with `count.set(next)`. A derived value is recomputed only when it is read and something it read has
changed, so no reader sees a mixture of old and new.

Owning the core is what makes the diagnostics possible. StateBloom can tell a signal that was read outside a
template from one that was read inside it, and say so with a code. It also lets the devtools show the graph.

### 2. The templates are lit-html

`html`, `svg` and the directives come from `lit-html`, re-exported so that an application has one import.
It is small, it works from a tagged template in a plain browser, and many people have tested it for years.
StateBloom adds to it: `render()` groups the writes of one event handler, guards URLs and script sinks, and
`keyedRepeat` keeps that grouping inside a list.

`lit-html` is a dependency and part of what a user sees, since its values pass through `html`. A major version
of it that changes a template is a breaking change of `@statebloom/view`.

### 3. There is no compiler

A component is a call of `defineView()` in ordinary TypeScript. It runs from an import map as well as from a
bundler, and `packages/create-statebloom/template/no-build.html` is the proof that CI runs. Tools may add
speed or checks to a build. None may be required for a component to work.

### 4. A write is finished when it returns

`set()` runs every effect that depends on the signal before it returns, renders included. The next line can
measure the element, move the focus or read the DOM. `batch()` groups several writes, and `render()` does so
for the handlers of a template.

A component can pass its own `schedule` to put off the DOM write to a frame. The template still runs at once,
because reading the signals is what keeps it subscribed.

### 5. A signal re-runs the template of its element, unless `watch()` binds it

The documentation has to say it this way. An element has one effect. When a
signal that its template read changes, the whole `template()` runs again, and `lit-html` writes only the
bindings whose value changed. In the benchmark with 1,000 rows, selecting a row runs one template, builds
1,000 row templates and writes two attributes (`benchmarks/baselines/counts.json`).

So the dependency graph is fine-grained and the DOM update is per element. An author makes updates smaller by
making elements smaller, or with the virtual list, or with `watch()`.

**`${watch(count)}` binds one signal to one place** (owner, 2026-12-27 and 2027-01-01, #702). Its change writes that
place and runs no template, neither that of the element nor that of a list item. It works in every position
that takes a value, and the value means what it means without it:

- The script guard of `render()` checks each value it writes.
- An error belongs to the element (§6): the element renders again, fails and shows its fallback. Where no
  `defineView` element renders, it reaches the writer.
- A write waits for the element's `schedule`, when it has one.
- The subscription ends when its place is removed or the element leaves the document.

`watch()` is a choice for a place that changes often in a large template, and not the normal form. Each binding
has an effect of its own, which costs time when the row is created and removed and memory while it exists. A
plain binding costs nothing of that, and running a template again is cheap. In the benchmark with 1,000 rows,
with the label and the class of each row in signals, selecting a row took about a twentieth of the time.
Creating the rows took about a tenth longer, and the page held half as much memory again (`pnpm bench:ab`, 2027-01-01, in the
pull request of #702). One `computed()` per row that compares itself with the selection was slower than the plain
template, because a selection evaluates all of them.

The form is a named directive. `${count}` without a call stays an error (SB201). It could become valid later without
breaking anything, and taking it back would break code.

**How often `template()` runs is not promised** (owner, 2026-12-29, #1021). `template()` has no side effects:
it reads and returns markup, and writes no signal, changes no DOM, starts no request and counts nothing. Code
must not depend on how often it runs, so that a later version may update more of the bindings by themselves
without breaking an application. Work that follows a change goes in an `effect()` or an
event handler.

A development diagnostic could detect a part of this. A signal write during `template()` is visible to the
signal runtime, which would only have to know that a template is running. Today a write of a signal that the
same template read throws `ReactiveCycleError`, and any other write is silent. Other side effects, such as a
counter, a request or a DOM write, cannot be detected: running each template twice in development would make
some of them visible and would report none. No diagnostic exists, and none is decided.

### 6. An error in a template stays in its element

When a `template()` or `state()` throws, the element contains the error. It renders the `fallback` that its
`defineView()` names, or nothing. The error goes to `console.error` with a code and to the handler that the
application gave to `onRenderError()`. `set()` returns, the other elements that read the signal are updated, and
the next change of something the template read tries again.

One row with unexpected data must not stop the code that delivered it, such as a synced batch. Only the renderer
knows which element failed, so only it can contain the error and name the element.

An error of a controller during an update is contained in the same way, since it runs in the same `set()`. After a
`state()` that threw, a change of an input or a new connect runs `state()` again.

A contained error may never be silent. `mount()` of `@statebloom/testing` and `statebloom-verify` fail on one.

### 7. `state()` owns the effects it creates

An `effect()` created while the `state()` of an element runs belongs to that element (owner, 2026-12-30, #995). It
stops at the terminal teardown, together with what `host.addDisposer()` holds: at the end of the microtask in which
the element was removed. A move is a removal and an insertion within one microtask, so it stops nothing. A
`state()` that throws stops the effects it had created. Development and production do the same.

An effect is owned by what runs when it is created. That was already the rule for an effect inside another effect,
and `state()` was the exception: there, an effect ran until somebody stopped it. Over a signal that outlives the
element, such as a shared store, each element that came and went left one more effect behind, and nothing on the
page showed it. The common case now needs no code.

`unowned()` is the way out. An effect inside another effect, or in a controller's `hostConnected`, keeps its own
rule. An effect created after `state()` returned, in an event handler or after an `await`, has no owner.
`host.addDisposer()` stays for everything that is not an effect, such as a timer.

Two costs are accepted:

- Shared code that is first run inside a `state()`, such as a store created on first use, must create its effects in
  `unowned()`. Otherwise they stop with the element that happened to be first.
- An element that is removed and inserted again later does not start them again, because `state()` runs once. That is
  how `host.addDisposer()` works too. Work that has to resume belongs in a controller.

### 8. An async result carries its status

`createAsyncResource()` has a `status` signal: an `AsyncState` of `@statebloom/core`, a union of six kinds
(owner, 2026-12-30, #998).

| `kind`       | A request | Carries                             |
| ------------ | --------- | ----------------------------------- |
| `idle`       | never ran |                                     |
| `loading`    | runs      |                                     |
| `refreshing` | runs      | `data` of the last success          |
| `success`    | succeeded | `data`                              |
| `error`      | failed    | `error`                             |
| `stale`      | failed    | `error`, `data` of the last success |

`data`, `loading` and `error` stay and mean what they did. They are written together with `status`, so no reader
sees them disagree. A template that combined the three by hand had no name for "refreshing" or for "failed, with older
data", and one that read `data()` alone never showed a failure. A `switch` on `kind` names every case, and
TypeScript reports a missing one.

A request that succeeded with `undefined` has data. A superseding run changes nothing until it settles, and
`dispose()` changes nothing at all.

This adds no async value to the signal graph. A request settles in an ordinary write, so §4 holds for it. The
reads of the local store do not change.

`@statebloom/view` takes the type from `@statebloom/core`, with `import type`. That makes core a declared
dependency of it, since the published types name it, and adds no code to an entry point or to the no-build bundle.
`@statebloom/view/async` re-exports the type (ADR-0044 §2.3), as `/virtual-list` does `ProjectionDelta`.

## Consequences

- StateBloom maintains a reactive core, with the property tests that takes.
- A loop of writes shows up in the call that started it, with a stack that leads to it.
- A handler that writes many signals outside a template handler has to use `batch()`, or each write renders.
- Signals from another library do not drive a template. When signals become part of JavaScript, this record is
  reopened; the calls `get()` and `set()` were chosen to be close to that proposal.
- Claims about speed say "per element", or "per binding" for `watch()`, and name a measurement.

## Rejected alternatives

- **Every `${count()}` updates its own place.** A template reads a value, so lit-html cannot see which signal it came
  from. That takes a compiler (§3), or the bare `${count}` that SB201 refuses.
- **Telling every directive of an element that it left the document**, which lit-html offers and would also end a
  `watch()`. Each `ref` would lose its element whenever the element is moved or removed.
- **A complete framework underneath, such as Solid.** It brings a compiler and a component model that only its
  own components can use. The product here is the custom element.
- **Lit's `LitElement`.** It has a base class and reactive properties, and renders on a later microtask.
  Signals would be a second system beside its own. Controllers follow its protocol all the same (ADR-0006).
- **Signals from Preact or the TC39 polyfill.** Both work. The diagnostics, the graph in the devtools and the
  grouping in `render()` need hooks that neither offers, and the proposal can still change.
- **A template language of our own.** The largest part of the work, for the least gain.
- **Errors that leave through `set()`.** The writer learns of the error, and seldom knows anything about the element
  that threw. A setting to choose between the two would make every component author plan for both.
- **Only reporting an effect that outlives its element.** A development check (SB215) and a lint rule did this for a
  day, before the first release. Every author still had to write `host.addDisposer(effect(...))`, and the message came
  only after an element was removed in development. The code SB215 is retired and is not used again.
- **`status` with the four kinds that `AsyncState` had, and optional data.** A refresh and a failure with older data
  would still have no name, so the mistakes that the union is there for stay possible.
- **Only `data`, `loading` and `error`, with the combinations documented.** Nothing checks that a template handles
  them all.
- **Async values in the signal graph, as in Solid 2.0.** Less code in a template. It changes what a computed value
  is, and a value that is pending works against a write that has reached the DOM when `set()` returns (§4).
- **A second union in `@statebloom/view`.** `AsyncState` existed, and an application would have two for one question.
- **Updates on a microtask.** It groups writes without `batch()`. In exchange, code that measures or moves the
  focus after a write has to wait, and a mistake there shows up as a flicker.
