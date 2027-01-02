# ADR-0017: Progressive custom-element ownership contract

- Status: Accepted
- Date: 2026-08-21
- Amended: 2026-12-25: rewritten as a standalone record and checked against the current code. The
  four profiles and the one-writer rule are unchanged.
- Amended: 2026-12-26: [ADR-0041](0041-component-contract.md) §4 adds a fifth profile for published
  elements: the author keeps the children, and the element adds only its own classes, ids and nodes.
- Amended: 2026-12-27: `<sb-select-trigger>` is the first shipped element of profile 4 (#629).
- Amended: 2026-12-27: an optional stylesheet covers the time before an element is defined (#568).
- Amended: 2026-12-27: `defineView` has a `shadow` option for profile 4, with the rules for styles, labels
  and ARIA references at the boundary, and development reports a host that changes captured children
  (#572).
- Scope: which DOM regions StateBloom owns, and when, in each of the four ways to author a component.
  One shipped element uses the fourth, Shadow DOM.
- Related: [ADR-0006](./0006-reactive-controller-protocol-scoped-registry.md) (the Reactive
  Controller protocol, which profile 3 uses), [ADR-0010](./0010-compound-parts.md) (light DOM for
  compound primitives, which is why profile 4 is the exception), and
  [the runtime authoring contract](../guides/runtime-authoring-contract.md) §2 (callback
  properties and `CustomEvent`).
- Supersedes nothing.

> **One-line rule.** At any moment exactly one party, StateBloom or the host, owns write access to a
> given DOM region. StateBloom states which region it owns in each profile. A host that writes into a
> region StateBloom owns is outside this contract.

## Context

StateBloom has several mechanisms for adopting custom elements progressively:

- `defineView` renders light DOM and owns the subtree it produces.
- `inputs.content` captures the child nodes written between an element's tags, once, and moves them
  into the template without cloning them.
- `props` are attribute-backed primitives and `properties` are property-only rich values. Both keep an
  assignment made before the element is upgraded.
- `MountHost` and the `ReactiveController` protocol attach behavior and produce no DOM.
- The conformance matrix in `examples/framework-interop-conformance` runs one StateBloom element
  inside several host frameworks.

Before this ADR, the ownership rules behind these mechanisms were spread over source comments,
migration pages and tests. An adopter could plausibly let a host framework and StateBloom both change
the same children or attributes, mistake `inputs.content` for a live `<slot>`, or add a
`MutationObserver` to track children, which contradicts the one-time capture that `inputs.content`
deliberately uses.

This ADR adds no renderer, lifecycle, state channel or component API. It makes the behavior of the
existing mechanisms a normative contract and states its limits.

## Decision: four ownership profiles

The author of a component picks one profile. The guarantees below hold only while the component
follows it. For example, a `defineView` element whose `state()` also creates or removes DOM nodes that
its template does not render is outside the contract.

### Profile 1: Self-rendering view

`defineView` (`packages/view/src/define-view.ts`) owns the whole DOM subtree that `template()`
produces inside the custom element it registers. The consumer owns the host element itself: its tag,
the values of its declared `props` and `properties`, and its place in the document. The consumer never
owns the rendered descendants.

**Minimal example**, the counter from the `create-statebloom` scaffold
(`packages/create-statebloom/template/src/hello-counter.ts`):

```ts
import { defineView, html, signal } from '@statebloom/view';

export const HELLO_COUNTER_TAG = 'sb-hello-counter';

export const HelloCounter = defineView({
  tag: HELLO_COUNTER_TAG,
  state: () => ({ count: signal(0) }),
  template: ({ count }) => html`
    <button type="button" @click=${() => count.set(count() + 1)}>count is ${count()}</button>
  `,
});
```

**Ownership by lifecycle phase** (the functions named are in
`packages/view/src/define-view-element.ts`):

- **Before registration.** StateBloom owns nothing. An element with the unregistered tag is a plain
  `HTMLElement` (see "No-JS / pre-upgrade behavior, and its honest limits" below).
- **First connect** (`connectedCallback`, `connectView`). `state()` runs once (`deriveState`), the
  render effect is installed (`installRenderEffect`), and the output of `template()` is committed into
  the host element itself through the package's batching `render()` (`packages/view/src/render.ts`).
  There is no shadow root. If the HTML parser is still building the element, all of this waits until
  the parser has passed its end tag (`isBeingParsed`, `waitForParser`).
- **After a render.** StateBloom owns every node the last `template()` evaluation produced inside the
  host. A host framework must not change those nodes (see "What a host framework may safely rerender"
  below).
- **Disconnect** (`disconnectedCallback`, `disconnectView`). The render effect is disposed at once.
  Disposers registered with `host.addDisposer`, and those of the effects that `state()` created
  ([ADR-0045](0045-rendering-and-reactivity.md) §7), run once, at the end of the microtask in which the
  element was disconnected, and are skipped if the element is connected again by then
  (`scheduleTerminalTeardown`). The delay exists because a DOM move, such as a new parent or a keyed
  reorder, is a disconnect followed immediately by a reconnect.
- **Reconnect.** The state survives: `state()` does not run again once it has returned. The render
  effect belongs to one connection, so each connect installs a new one over the same state. Disposers
  that already ran are not registered again. A disposer registered after the reconnect waits for the
  next removal. The design comment above `terminalTeardownQueued` explains this ownership interval,
  and `define-view-cleanup.test.ts` pins it.
- **Hot reload (development only).** A compatible edit disposes the old render effect, runs the old
  disposers once, and installs the new state and template
  (`define-view-cleanup.test.ts`, "an HMR rebuild tears down the old generation of disposers exactly
  once and does not leak the new one"). The hook that drives this, `hmrHook` in
  `define-view-hooks.ts`, is `null` until a development tool installs it, and a production build
  compiles the hot-reload steps out (`define-view-hmr.prod-bundle.node.test.ts`).

### Profile 2: Content-projecting view

This is profile 1 for an element that also accepts child nodes written by an author or a server. The
element captures them **exactly once**, on its first connect, and exposes them as `inputs.content`
(`captureContent` in `define-view-element.ts`). Capture **moves** the nodes: it stores
`Array.from(el.childNodes)` and then calls `el.replaceChildren()`. The original nodes keep their
identity, listeners, ARIA attributes, ids and any custom elements among them. The consumer owns the
markup until the moment of capture. After that StateBloom owns the captured nodes, and the template
decides whether and where they appear.

**Minimal example:**

```ts
import { defineView, html } from '@statebloom/view';

defineView({
  tag: 'sb-user-card',
  state: () => ({}),
  template: (_state, { content }) => html`<div class="card">${content}</div>`,
});
```

```html
<sb-user-card><button>Edit</button></sb-user-card>
```

**Ownership by lifecycle phase**, in addition to profile 1. The quoted tests are in
`define-view-content.test.ts` unless another file is named.

- **First connect.** The children belong to the consumer until `connectView` calls `captureContent`,
  which happens before `state()` and before the first render.
- **The capture is a snapshot.** A later change to the element's own children (`appendChild`,
  `innerHTML =`) does not reach the template, and `inputs.content` stays the original nodes ("does
  not observe a child mutation after connect"). Development reports the first one (SB313,
  `captured-children-check.ts`). An element without children captures an empty array,
  which renders as nothing ("renders empty content as nothing when there is no original content").
- **Conditional rendering.** `inputs.content` is an array of live nodes, so a template may stop
  rendering it and render it again later, and the same nodes return ("keeps the projected nodes when
  the template stops rendering content and renders it again").
- **Reconnect.** The capture does not run again. Captured nodes that the template rendered are
  ordinary descendants of the host and move with it ("keeps the projected content across a
  disconnect/reconnect without re-capturing or duplicating it").
- **Hot reload.** The captured nodes are stored on the element, separately from the definition that is
  swapped. The new template renders the same nodes. Capturing again would find only rendered output
  ("an HMR swap re-renders using the SAME already-captured content, without re-capturing").
- **Focus.** Moving a focused node blurs it. If a captured node had focus, `connectView` restores the
  focus after the first render, provided the render put the node back into the element.
- **Reserved name.** Declaring `content` in `props` or `properties` throws at definition time
  (`assertInputChannels` in `define-view-definition.ts`; the tests "throws at definition time when a
  props key is "content"" and the same for `properties`).
- **Composition.** `inputs.content` works beside a reactive `Renderable` property in one template
  ("composes inputs.content with a rich Renderable property in the same template"). A nested
  `defineView` element keeps rendering itself after it is moved
  (`define-view-content.nested.test.ts`). The move is a normal DOM move, so a nested custom element
  that was already connected gets its `disconnectedCallback` and `connectedCallback` again.

**If content must change after connect, this profile is the wrong tool.** Where a host owns the children
and changes them, use the `shadow` option (profile 4). Where the content comes from JavaScript, declare a
`properties` entry typed `Renderable` instead. It is interpolated in the same way, is reactive, and can be written from
JavaScript at any time. The [Content & Slots page](../site/src/pages/content-projection.astro) has a
worked example.

### Profile 3: Behavior enhancement / controller

The consumer builds and owns a DOM structure, and StateBloom attaches behavior to it through the
`ReactiveController` protocol of ADR-0006. StateBloom must not render or move that structure.

`MountHost` (`packages/view/src/reactive-controller.ts`) creates no DOM. Its constructor takes a
caller-supplied `render: () => void` callback, and the class only schedules updates and calls
`hostConnected`, `hostUpdate`, `hostUpdated` and `hostDisconnected` on its attached controllers. The
`ReactiveController` interface consists of those four optional callbacks.

**Minimal example:**

```ts
import { MountHost, RovingTabindexController } from '@statebloom/view/controllers';

const listbox = document.querySelector<HTMLElement>('#my-listbox')!; // the consumer's DOM
const host = new MountHost(() => {}); // renders nothing
new RovingTabindexController(host, {
  container: () => listbox,
  items: () => Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]')),
});
host.connect();
// Later: host.disconnect() removes the controller's listeners.
```

The controller listens for keys and focus on the container and writes `role`, `tabindex` and
`aria-selected`. It never creates, moves or removes a node.

**Ownership by lifecycle phase.** The host object decides when each phase happens. That is a
`MountHost` the caller connects and disconnects, or a class that implements `ReactiveControllerHost`.
StateBloom contributes the lifecycle callbacks and the scheduling of `requestUpdate`.

A controller can also be attached to a `defineView` element, through the `host` argument of
`state(inputs, host)`. That component is still profile 1, because its template renders the structure.
The same holds for stage 3 of the [tutorial](../guides/one-spectrum-tutorial.md): its
`MemberPickerElement` attaches a controller through a `MountHost` but calls `render()` into itself, so
it is profile 1 with the lifecycle wiring written by hand. Profile 3 covers only DOM that the
component neither creates nor replaces.

### Profile 4: Encapsulated exception

Shadow DOM is an **opt-in** choice for a component whose children a host must be able to change, or that
needs its styles and structure apart from the page. It is never the default. One shipped StateBloom
element uses it.

**`<sb-select-trigger>`** shows the selected label where its author wrote the placeholder. ADR-0041 §4
forbids changing that text, and CSS cannot hide a text node. So the trigger has an open shadow root with
manual slots: the author's elements show through two slots, and a text node between them holds the label
or a copy of the author's text. The boundary is narrow. The role, the ARIA attributes, the focus and the
form side stay on the tag, so no ARIA reference crosses into the shadow root, and it has no style, so page
styles and a strict `style-src` policy work as before. `textContent` of the trigger stays the
placeholder. Every other published element renders into the light DOM.

**The `shadow` option of `defineView`** is for the authors of application components. It changes no
published element: the reasons ADR-0041 §4 gives against slots for the catalog still hold.

**Minimal example:**

```ts
import { defineView, html } from '@statebloom/view';
import { shadowRoot } from '@statebloom/view/shadow';

defineView({
  tag: 'my-panel',
  shadow: shadowRoot({ styles: ':host { display: block }' }),
  state: () => ({}),
  template: () =>
    html`<header><slot name="title"></slot></header>
      <slot></slot>`,
});
```

A hand-written element may call `this.attachShadow(...)` itself, under the same ownership rules.

What was decided about the option, and why:

- **It takes a value, not `true`.** `shadowRoot()` brings its code with it, as `formValue()` does, so a view
  without the option costs one property read per commit.
- **The root is open.** The snapshots and the focus helpers of `@statebloom/testing`,
  `statebloom-verify`, axe-core, browser tests and dev tools read an open root. A closed one hides the
  template from them and protects nothing, since page scripts can replace `attachShadow`.
- **`delegatesFocus` is off unless the author asks for it**, as on the platform. With it, a click on any
  part that takes no focus moves the focus to the first control. A form-associated view does not need it:
  its `focus()` and its label reach the control already.
- **`inputs.content` is a `<slot>` without a name**, so a template written for profile 2 keeps working
  when the option is added.
- **The element attaches its root in the constructor and does not wait for the parser**, because it takes
  no children. `state()` can therefore run before there are any; `slotchange` tells when they come.
- **Server markup is replaced, not adopted.** `defineView` has no hydration. A server may send a
  declarative open root to show something early. `attachShadow()` empties that root, and the view renders
  into it. When the tag is defined before the parser reaches the element, the root exists already, and
  the parser leaves the `<template>` as an inert child. The light DOM children are never touched, so a
  framework that hydrates them finds what its server sent.

#### Styles at the boundary

- **Styles of the component** are the `styles` option: text, a `CSSStyleSheet` or a list. They become
  `adoptedStyleSheets`, which `style-src 'self'` and Trusted Types allow. A `<style>` element or a `style`
  attribute in the template would be blocked.
- **Tokens** are custom properties and inherit into the shadow tree, with the theme.
- **Rules of the page do not reach the template**, utility classes and the `class` override contract
  included. An author who wants the utilities passes the stylesheet of the page to `styles`; views with
  the same text share one parsed sheet. `@property` and `@font-face` rules count only in the document, so
  the page keeps the sheet too.
- **From outside** a page styles the tag, a part the template names with `part`, and the states of ADR-0008
  as `my-panel:state(open)`. Inside, the same state is `:host(:state(open))`.
- **Forced colors** apply inside. A page rule for that mode does not, so the component brings its own.
- **The children** are styled by the page. `::slotted()` in the component sets defaults the page overrides.

#### Labels and ARIA references at the boundary

An id is looked up in one tree. What an application can rely on in Chromium, Firefox and WebKit, checked on
2026-12-27 by `shadow.browser.test.ts`:

| From     | To                   | By id | By element property (`ariaLabelledByElements` and the like) |
| -------- | -------------------- | ----- | ----------------------------------------------------------- |
| Template | The same template    | Yes   | Yes                                                         |
| A child  | A child, or the page | Yes   | Yes; slots change nothing                                   |
| Template | The page or a child  | No    | Yes: the platform allows a reference to an enclosing tree   |
| The page | Template             | No    | No: the property reads back empty                           |

The element properties are Baseline newly available since April 2025, below the floor of ADR-0011, so
StateBloom uses none of them for an author. In Chromium the test reads the resulting name from the accessibility
tree. Firefox and WebKit give their tree to no test, so there it reads the reference back.
`ShadowRoot.referenceTarget`, which would let the page point at a node inside, exists only in Chromium.

What an author does instead:

- **A `<label>` outside a form-associated view** names the element. Its text arrives as
  `host.field.label().text`, which the template puts on the control as `aria-label`. `ids` is absent, since an
  id of the page means nothing inside. A click on the label focuses the control.
- **A name or a description** comes as text in a prop.
- **A label and its control as children in slots** stay connected, because both are in the light DOM.
- **A reference from the page** points at the element, which carries the role and the state
  (`host.ariaDefaults`), as `<sb-select-trigger>` does.

**The form side.** The element submits, resets and validates, and the browser shows its message at the
control inside. The form does not see that control: Enter in it and a submit button in the template submit
nothing, so the component calls `host.form.requestSubmit()`.

**Ownership.** The component owns everything inside the shadow root. The consumer owns the element's
light-DOM children, which a real `<slot>` projects with native, live slot behavior. The one-time
capture of `inputs.content` does not apply. **Use this profile only for children that must stay live, or
for style or structure isolation that light DOM cannot give.**

## The one-writer rule (normative, applies to every profile)

After an element connects, each DOM region under it has exactly one writer:

- **Rendered output of profiles 1 and 2**, including the place where `inputs.content` appears:
  StateBloom is the only writer. A host framework's rerender must not reach into this region.
- **The children of a profile 2 element before capture**: the consumer is the only writer until the
  capture transfers ownership to StateBloom. At no time do both write to the same nodes.
- **The enhanced DOM of profile 3**: the consumer is the only writer of structure, which means
  creating, removing and reordering nodes. The controller writes only the annotations it is
  documented to manage, such as focus, `role`, `tabindex` and ARIA attributes, or inline position
  styles in the case of `AnchorController`. It never writes structure.
- **The shadow tree of profile 4**: the component is the only writer inside the shadow root, and the
  consumer is the only writer of the light-DOM children, as with any shadow DOM component.

Breaking the rule, for example when a host changes StateBloom's rendered output or a `defineView`
template moves the structure a profile 3 controller enhances, voids every guarantee in this document.
Nothing enforces the rule at run time. Development reports one case, a host that changes the children a
profile 2 element has captured (SB313), once per component. The consumer has to uphold the rest, in the
same way that React expects code holding a ref to leave the DOM that React manages alone.

## Attribute-backed props vs. rich property-only inputs

`defineView` has two input channels, declared side by side in one call (`DefineViewOptions` in
`packages/view/src/define-view-types.ts`):

- **`props`**: each entry becomes an observed attribute (the kebab-cased name unless the declaration
  sets another), a settable property and a read-tracked signal. Values are strings, numbers or
  booleans. Writing the property does not write the attribute unless the declaration sets
  `reflect: true`.
- **`properties`**: each entry becomes a settable property backed by a signal. It is never an
  attribute and is never converted. Updates are deduplicated with `Object.is`. Objects, arrays,
  callbacks and `Renderable` content use this channel.

A name declared in both channels throws at definition time. The table for choosing a channel is under
"Attributes and properties" on the
[Defining components page](../site/src/pages/defining-components.astro).

## Pre-upgrade property replay

An element can exist before its class is registered, and code can assign a property (`el.foo = x`) in
that time. The assignment creates an own property on the instance, which would hide the class's
accessor after the browser upgrades the element.

`defineView` handles both channels in the same way (`installInputAccessors` and `createInputSignal` in
`define-view-inputs.ts`). For each declared input the constructor checks `Object.hasOwn(el, key)`,
deletes the own property (`takeOwnProperty` in `upgrade-properties.ts`) and uses its value as the
signal's initial value. The accessors live on the prototype (`installInputPrototypeAccessors`), so
later assignments reach the signal.

- The replayed value is not written to an attribute, even for a prop with `reflect: true`. It is an
  initial signal value and does not pass through the setter.
- If the markup also sets the attribute for that key, the property wins, because the assignment is
  newer than the markup. `skipUpgradeAttributeReplay` ignores the attribute callback that the browser
  delivers during the upgrade. Later attribute writes work as usual.

`define-view-inputs.test.ts` covers `props` ("preserves a prop value assigned before the element is
upgraded"), `properties` ("replays a rich property assigned BEFORE upgrade") and reconnects
("preserves rich-property values across disconnect and reconnect").
`define-view-inputs.upgrade.test.ts` covers the precedence over the attribute.

The hand-written elements give the same guarantee with `upgradeProperties`
(`packages/view/src/upgrade-properties.ts`), which deletes the own property and assigns the value again
through the setter. In the compound family this covers `RadioGroupElement.value`,
`ToggleGroupElement.value` and `values`, `ToggleElement.pressed`, `AccordionElement.value` and
`values`, and `ResizableElement.value`. The replayed value wins over the matching attribute, emits no
`change`, and leaves later assignments working. A `ToggleElement` inside a group ignores a replayed
`pressed`, as it ignores any `pressed` write, because the group holds that state. The "a property
assigned before the tag is defined" suites in `accordion.lifecycle.test.ts`,
`radio-group.lifecycle.test.ts`, `resizable.lifecycle.test.ts` and `toggle-group.lifecycle.test.ts`
cover these.

## Callback-property vs. genuine DOM-event boundary

The [runtime authoring contract](../guides/runtime-authoring-contract.md) §2 makes this
decision for the whole repository, and this ADR follows it. Typed **callback properties**, declared
under `properties`, are the convention when both sides run in StateBloom. `props` hold only primitives,
so they cannot carry a callback. A callback that crosses a host boundary also ships a declared
`CustomEvent`, emitted from the same place with the same detail. "Host-boundary findings from the
conformance matrix" below shows why both are needed.

## What a host framework may safely rerender

A host framework may rerender **around** a StateBloom element. It may evaluate its own view again and
write new values to the element's public properties and attributes. Those writes go through
`defineView`'s accessors, which schedule a StateBloom render, so they respect the one-writer rule.

A host must **not** rerender **into** the element by replacing or patching nodes that the element's
`template()` produced or the children it captured. A host that has to change the children needs an element
with the `shadow` option, whose children stay the host's.

Embedding an element in a host once does not prove this rule. An earlier proof of concept mounted a
StateBloom element in a React component, but it never rerendered the parent after mount and never
wrote a value from the element back into React state. It showed that the rule can be satisfied, and
said nothing about a host that reconciles the same element again. The conformance matrix covers both
cases (see "Test coverage mapping, and what happy-dom cannot prove").

## No-JS / pre-upgrade behavior, and its honest limits

Until a `defineView` module loads and registers its tag, an element with that tag is a plain
`HTMLElement`. It has no behavior and shows only the children written in the markup: an unregistered
`<sb-user-card>` shows its `<button>Edit</button>` without the card around it.

The attribute form of a published element shows nothing in this state, so a page that must work
without scripts uses the authored form of
[ADR-0041](0041-component-contract.md) §4. StateBloom renders on the client and requires JavaScript.

### The pre-upgrade stylesheet

`@statebloom/ui/pre-upgrade.css`, and `@statebloom/view/pre-upgrade.css` for an application that uses
only that package, are optional stylesheets for this state. They follow these rules:

- Every selector contains `:not(:defined)`, so no rule applies to a defined element. An element that
  waits under `defer-hydration` is defined, so it gets no rule.
- Every rule is inside `@media (scripting: enabled)`. With JavaScript off, the page is plain HTML.
- Every instance written in HTML, with its content in the markup, is held to the layout-shift limit
  below. Space comes from the tag, its attributes, the author's `<label>` and the spacing tokens, and
  free text held in an attribute (`heading`, `description`, `message`) is drawn by a pseudo-element, so
  it wraps as it will. Only content that a script sets (lists, rows, templates) is left alone: CSS cannot
  know it, a comment in `src/pre-upgrade.ts` of each package says which, and the README lists the kinds
  and how a page reserves their space itself. No new public way to reserve a size on such an element was
  added. Widths that decide a layout are container queries on the element. The reservations are in the
  `statebloom.base` cascade layer with no specificity, so any rule of the application wins. They describe
  the sizes of `@statebloom/ui/styles.css`; an application that restyles an element's size overrides
  the reservation too.
- What the element will not show is hidden so that it does not flash: the content of a popup the author
  wrote (menu, menubar, context menu, popover, tooltip or select; one with a `popover` attribute is left to the
  browser, which hides it and can open it already, #1184), the links of a narrow app shell, the
  panels of an accordion item written without `open` (CSS cannot compare an accordion's `value` with an
  item's, so the item says that it starts open; a panel authored `hidden` would stay unreadable with
  JavaScript off, #1174). No other
  authored control or text is hidden. It is hidden by a CSS animation that ends after ten seconds, so a
  page whose module never arrives shows the content again instead of losing it.
- There is no inline style, so the sheet works under `style-src 'self'`.

The shipped sheet names the `sb-` tags. An application that calls `setTagPrefix()` writes its
own file at build time with `preUpgradeCss(prefix)` from `@statebloom/ui/pre-upgrade` or
`@statebloom/view/pre-upgrade`; a stylesheet cannot match a tag prefix it was not given. An element
registered under a tag of its own gets no rule.

`src/pre-upgrade.node.test.ts` of `@statebloom/ui` holds the tables to both element manifests, so a
new element needs rules or a reason for none, and checks that the two `.css` files are what the
functions write. `src/pre-upgrade.browser.test.ts` loads the component gallery with its definitions
held back and requires, in all three engines, that no section changes height by more than 8 CSS px
when they arrive. It leaves out only the instances whose content a script set, found by the property,
and adds the HTML form of each kind the gallery fills by script.

The `create-statebloom` scaffold does not use the sheet. Its `index.html` says when the app cannot
run: a `<noscript>` message, and a message that `public/load-failure.js` shows when the module does
not load or throws before the app has mounted.

## Why this is not SSR hydration

StateBloom does not match server-rendered markup of a component's own view against a client render.
The render effect produces an element's output from scratch on its first connect, whatever markup was
there before. The capture in profile 2 applies only to **content the consumer wrote between the
tags**. If a server renders a component's internal output between its tags, the element treats that
markup as content.

The page for React developers tells adopters the same: StateBloom "does not render on a server and has
no hydration" ([Client-rendered islands](../site/src/pages/coming-from-react.astro), `#no-ssr`). The
[tutorial](../guides/one-spectrum-tutorial.md) lists server rendering among the reasons to write an
element by hand instead of using `defineView`.

## Non-goals

This ADR does not promise the following, and StateBloom does not implement them:

- **SSR or hydration.** See the previous section.
- **Live child binding in the light DOM.** `inputs.content` is captured once by design. `defineView` does
  use a `MutationObserver` while the document is loading, but only to learn that the parser has passed an
  element's end tag before the capture, and in development to report a change (SB313). Live children and
  named zones are what the `shadow` option is for.
- **A server-patch protocol.** There is no format or mechanism for a server to push DOM patches into a
  region StateBloom renders.
- **Shadow DOM by default.** Profile 4 is the explicit exception. The other profiles use light DOM.

## Test coverage mapping, and what happy-dom cannot prove

The `define-view*.test.ts` and `*.lifecycle.test.ts` files cited above run in Chromium, Firefox and
WebKit through Vitest Browser Mode (`vitest.browser-mode.ts`). The exceptions are the files whose name
ends in `.node.test.ts`, which run in Node.

happy-dom, a simulated DOM, still runs one leg of the interop matrix and the tests of some other
packages. It is good enough to check DOM structure, node identity, attribute and property values, and
callback calls. It is **not** accepted as proof of the following:

- **Custom-element upgrade timing and order.** happy-dom 21 calls `connectedCallback` twice when it
  upgrades an element on connect, upgrades nested instances of one tag from the inside out, and
  connects the children of an appended subtree before its root. CONTRIBUTING.md ("Choosing a test
  environment") lists these departures, and `packages/view/src/happy-dom-departures.jsdom.test.ts` pins
  them.
- **Real keyboard input and focus**, such as Enter activating a native button.
- **Anything painted**, such as how an element looks before its upgrade.
- **Shadow DOM and slot projection** for profile 4.

Two real-browser suites cover what a unit test cannot set up. CI runs both in Chromium, Firefox and
WebKit on every pull request:

- **`pnpm check:native-upgrade-conformance`** (`scripts/check-native-upgrade-conformance.mjs`) loads a static page
  whose elements the HTML parser created, and imports the defining module after a delay. It checks
  that the upgrade keeps the element, its properties and its projected children, that cleanup runs
  once, and that a focused child keeps its focus through the capture and still responds to a real
  Enter key. It also records that a nested, already connected custom element runs `connectedCallback`
  a second time when it is captured and rendered.
- **`pnpm check:framework-interop-conformance`** (`scripts/check-framework-interop-conformance.mjs`) runs the
  specification in `examples/framework-interop-conformance/src/spec/conformance-spec.ts` against React
  19, Vue 3, Svelte 5, Solid 1.9, Angular 22, Lit 3 and Preact 11, with plain DOM as the control. The
  cases include a host rerender that must not reset the element's own state, a changed key that must
  replace the element, and a round trip (element callback, host state, element input) that must settle
  within a fixed bound and must not emit again when the host writes back an equal value. The same
  specification runs under happy-dom with the unit tests, except for the two cases marked
  `requires: 'real-browser'`. Angular runs only with its JIT compiler, because its AOT compiler needs a
  TypeScript version this repository does not use.

Not proven by a test:

- The Tab key entering and leaving a set managed by `RovingTabindexController`, and its visible focus.
  `roving-tabindex-controller.a11y.test.ts` runs in real browsers and presses real arrow, Home, End and
  typing keys, but does not press Tab.
- Capture when the definition is registered before a real parser reaches the element.
  `define-view-content.test.ts` simulates that order, and the native-upgrade suite covers only late
  definition.
- How an element looks before its upgrade without the pre-upgrade stylesheet.
- The accessible name that a reference out of a shadow root gives in Firefox and WebKit.

Profile 4 is covered by `shadow.test.ts` and `shadow.browser.test.ts` in the three engines, by a row of
`packages/ui/src/form-control.conformance.test.ts`, and by `live-children.test.ts` of the interop example, in
which each of the eight hosts adds, moves and removes the children.

### Host-boundary findings from the conformance matrix

These results are measured by the matrix. Its
[README](../examples/framework-interop-conformance/README.md) lists the exact versions and the full
tables.

- **Most hosts do not deliver a callback property whose name starts with `on`.** React 19 and Svelte 5
  turn `onCountChange` into a listener for `CountChange`. Vue 3 listens for `count-change`. Solid and
  Preact listen for `countchange`. Angular rejects `[onCountChange]` with NG0306, and the
  `(CountChange)` binding its message suggests loses the callback silently. Lit delivers the callback,
  because its `.onCountChange` syntax is a property binding.

  This is why §2 of the runtime authoring contract requires both channels at a host boundary: the
  callback property and a declared `CustomEvent`. The host's listener then has an event to receive.
  For a callback property without a paired event, the fallback is the host's own way to write a
  property, such as Vue's `.` prefix, Solid's `prop:` prefix, or an element reference in React,
  Svelte, Preact and Angular.

- **Boundary events have kebab-case names.** This is the only shape every host can subscribe to.
  Svelte and Angular both reject a name with a colon at compile time. The name is common to all hosts
  but the binding is not: React and Svelte write `oncount-change`, Vue writes `@count-change`, and
  Angular writes `(count-change)`. An Angular component that uses a StateBloom tag also needs
  `CUSTOM_ELEMENTS_SCHEMA`.
- **Before the tag is defined, React, Vue, Svelte and Preact write attributes.** A rich object is then
  turned into a string and lost, unless the host assigns it through an element reference or, in Vue,
  the `.` prefix. That assignment is the case "Pre-upgrade property replay" handles. Solid, Angular and
  Lit write properties before the definition too, so nothing is lost.
- **A framework's conditional block creates a new element.** The reconnect behavior described in
  profiles 1 and 2 applies only when the same node is inserted again, which none of the tested
  frameworks does for a conditional block.
- **A development warning reports the lost callback.** `defineView` warns (SB301) when a listener is
  attached for a name that a host derives from a callback property and the property still has its
  default value. It knows the React and Svelte, Vue, and lowercase forms.

## Consequences

Positive:

- Adopters and contributors have one document for the ownership contract.
- The one-writer rule gives the conformance matrix a stated rule to test.
- Profile 4 has defined limits before any component needs it.

Tradeoffs:

- The one-writer rule is a contract without run-time enforcement. Development detects a host that changes
  captured children and nothing else. Detecting every write into StateBloom's output would need new
  runtime machinery, such as freezing rendered subtrees, which this ADR does not propose.
- A component of profile 4 gives up what the light DOM has for free: page styles, ids that cross, and
  controls the form can see. The rules above say what an author does instead.

## Rejected alternatives

- **One "hydration-compatible" profile instead of four.** It would either claim an SSR reconciliation
  that StateBloom does not do, or make every consumer learn the most complex model for the common
  self-rendering case.
- **Enforcing ownership at run time, for example by freezing rendered DOM.** This is a separate
  engineering proposal with its own performance costs and escape hatches. Documenting the existing
  contract does not require it.
- **Treating one element embedded in React as proof of the general rule.** A mount without a host
  rerender or a write-back leaves the hard cases untested. "What a host framework may safely rerender"
  gives the details.
