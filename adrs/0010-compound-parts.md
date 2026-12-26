# ADR-0010: Native compound parts for compound primitives (StateBloom view layer)

- Status: Accepted
- Date: 2026-07-14
- Amended: 2026-12-25: rewritten as a standalone record; implementation details updated to match the
  shipped code (part state is exposed through `:state()`, and four compound families exist).
- Amended: 2026-12-26: §5's `configuration` setter is replaced by
  [ADR-0041](0041-component-contract.md).
- Scope: how a StateBloom _compound_ primitive (several coordinated elements, such as a trigger, a
  popover and a set of items) is authored and wired.
- Related: ADR-0006 (Reactive Controller protocol and `defineElement`/`tag()` registration), ADR-0008
  (the styling contract for exposing part state), the context protocol in
  `packages/view/src/context.ts` (how a Root hands state to its parts), `AnchorController`,
  `RovingTabindexController`, and Select (the reference implementation).
- Supersedes nothing.

> **One-line rule.** A StateBloom compound primitive is a **family of custom elements**: a Root that
> owns state and provides it over the context protocol, plus coordinated child part elements that
> consume it. The element is the composable unit; there is no `asChild`.

## Context

StateBloom's simple primitives are settled. Stateless ones are template functions that take a config
object (`button()`, `badge()`, `card()`). A primitive that is stateful but single is one custom
element configured through a `configuration` setter (`ComboboxElement`, `SliderElement`). A
**compound** primitive is different: the consumer composes several sub-elements (a trigger, a content
popover, a list of items) that must share state (which item is selected, whether the popover is open,
which item is highlighted) and coordinate keyboard, focus and positioning across the boundaries
between them.

The reference point contributors reach for is Radix UI, whose compound API is
`<Select.Root><Select.Trigger/><Select.Content><Select.Item/></Select.Content></Select.Root>`, with
state shared through React context and an `asChild` prop that merges a part's behavior onto an
arbitrary child element. This ADR answers what the web-native equivalent is, given that StateBloom is
a set of owned custom elements over light DOM with a signals core (ADR-0006) and no React.

Two facts make the answer easier:

1. **The coordinating machinery already exists.** A Root needs a way to pass state down without
   prop drilling (`ContextProvider`/`ContextConsumer`), a keyboard and focus model (roving tabindex,
   or the `aria-activedescendant` model `ComboboxElement` uses) and, for popups, anchored positioning
   (`AnchorController`). This ADR is a **composition convention over existing primitives**. It adds no
   runtime.
2. **A custom element is already a composable unit.** React needs `asChild` because a React component
   renders a fixed DOM element and `asChild` is the escape hatch to swap it. `<sb-select-trigger>`
   already _is_ its own element: the consumer controls its light-DOM content and styles it directly,
   and no wrapper element needs to be merged away.

## Decision

### 1. Compound primitives are native compound parts: a Root and coordinated child elements

A compound primitive ships as a **family of custom elements**:

- a **Root** element that owns all shared state and coordination, and
- one or more **part** elements the consumer nests inside the Root.

The consumer authors them declaratively (`sb` is the default tag prefix, see §4):

```html
<sb-select value="b">
  <sb-select-trigger>Choose…</sb-select-trigger>
  <sb-select-content>
    <sb-select-item value="a">Alpha</sb-select-item>
    <sb-select-item value="b">Beta</sb-select-item>
  </sb-select-content>
</sb-select>
```

This gives Radix's familiar, discoverable, composable shape in the web platform's own units: no
framework, no shadow DOM, and light-DOM children the consumer styles directly.

### 2. The Root provides state over the context protocol; parts consume it

The Root creates one `ContextProvider` over a `createContext` key and hands down a single **stable
handle object** carrying the compound's state **and** the callbacks parts invoke to drive it. Parts
attach a `ContextConsumer` (or use the `consume()` helper) to take that handle.

The fields on the handle that change over time are **signals** (`ReadonlySignal`). This is the
signals-first shape of ADR-0006: because the provided object is stable, the provider never has to
notify again (no fan-out churn, and no re-entrancy hazard from a part registering during the
provider's own notification), and each part subscribes to exactly the state it renders by reading
those signals inside its own `effect()`. A selection change re-runs only the effects that read the
selection; an open or close re-runs only the effects that read `open`.

The handle also exposes stable **callbacks** (in Select: `select(value)`, `setOpen(next)`,
`highlight(value)`, `registerItem(handle)` and others). A part calls these to drive state; it never
mutates Root state directly and never reads a sibling. The context handle is the **only** seam between
Root and parts, which makes each part testable on its own and avoids the tangle of cross-references a
hand-wired version would grow. (Accordion's trigger and panel also find their enclosing item element
through a `data-accordion-item` marker.)

### 3. The Root owns keyboard, focus and positioning; parts own their own DOM

The split is fixed so that compound primitives stay consistent:

- **The Root owns keyboard and focus.** It handles the key events that bubble up from its parts, runs
  the WAI-ARIA APG interaction model and decides where DOM focus lives. A part may handle its own
  activation keys (the Accordion trigger handles Enter and Space). Each primitive picks one focus
  model and **documents which**:
  - `aria-activedescendant` (focus stays put and the active id is pointed at). Select follows
    `ComboboxElement` here, because focus stays on the trigger throughout the popover pattern.
  - Roving tabindex (focus moves onto the active item). RadioGroup and ToggleGroup use it, with their
    own key handling.
  - Every trigger in the tab order, with arrow keys that move focus (Accordion, where each trigger is
    reachable with Tab).
- **The Root owns positioning.** A Root with a popup hosts the `AnchorController`, the package's
  single floating-ui import site, anchoring the content to the trigger and starting and stopping it as
  the popup opens and closes.
- **Each part owns only its own DOM**: its `role`, its `aria-*` and its state exposure (ADR-0008:
  custom states matched with `:state()` for state a custom element owns, `data-*` where the state is
  projected from elsewhere). A trigger sets `aria-haspopup`, `aria-expanded` and `aria-controls` on
  itself; an item sets `role="option"` and `aria-selected`; the content sets `role="listbox"` and
  `aria-multiselectable`. Parts derive all of this reactively from the context signals.

### 4. Prefix-neutral tags; registration through the guarded define path

Part tags are prefix-neutral, as in ADR-0006 §2: a local name resolves to `<prefix>-<localName>`
(`tag('select-trigger')` gives `sb-select-trigger` with the default prefix). Every element registers
through the guarded, idempotent, collision-aware `defineElement`, never a bare
`customElements.define` and never a module side effect, which a bundler's tree-shaking can drop. A
compound primitive registers a _family_ of tags, so its registrar takes a **prefix** and defines all
the parts together: `defineSelect(prefix?)` is the compound counterpart of `defineCombobox(tag?)`.
The consumer calls the registrar; importing the module registers nothing.

### 5. Simpler primitives keep their simpler shapes

This convention is for **compound** primitives only. A stateless primitive stays a template function
(`button()`). A stateful but single primitive stays one element
(`ComboboxElement`, `SliderElement`), set up through its own attributes and properties as
[ADR-0041](0041-component-contract.md) describes; the `configuration` setter it had is removed. A data-driven primitive, where the caller supplies rows as data
and nobody would author them as elements, stays a config-object factory (`createTable`). Adding parts
and context to any of these would be ceremony with no composition to justify it. The dividing line is
whether the consumer must _compose several coordinated sub-elements_.

## The reference implementation: Select

Select was the first primitive built to this convention and is the exemplar. It lives in
`packages/view/src/overlays/select.ts`:

- **`SelectElement`** (Root) owns the open, selection, highlight and registered-item state as signals,
  provides `SELECT_CONTEXT`, implements the APG select-only combobox keyboard model (type-ahead,
  arrows, PageUp/PageDown, Home/End, Enter/Space, Escape, Tab, Alt+Arrow), hosts the
  `AnchorController`, and emits a `change` `CustomEvent`. It supports single and multiple selection
  and is **form-associated**: a single select submits its value under `name`, a multiple select
  submits one `name=value` entry per selected value.
- **`SelectTriggerElement`** has `role="combobox"`, `aria-haspopup="listbox"`, `aria-expanded`,
  `aria-controls` and `aria-activedescendant`. It shows the selected label or its authored placeholder
  text, and a click toggles the list.
- **`SelectContentElement`** has `role="listbox"` (plus `aria-multiselectable` when multiple), is
  positioned by the Root's anchor and hidden when closed. It prevents the default on `mousedown` to
  keep focus on the trigger.
- **`SelectItemElement`** has `role="option"` and `aria-selected`, exposes `:state(selected)`,
  `:state(disabled)` and `data-highlighted`, and registers with the Root so the Root knows the option
  set and order. Click selects; pointer movement highlights.

The shared base `CompoundHostElement` (`packages/view/src/compound-host-element.ts`) lets the Root and
every part host controllers (`ContextProvider`, `ContextConsumer`, `AnchorController`) as any
ADR-0006 host does. It differs from `defineView`, which owns and re-renders the element's light DOM: a
compound Root must not, because the parts _are_ its children. RadioGroup (`radio-group.ts`),
ToggleGroup (`toggle-group.ts`) and Accordion (`accordion.ts`), all in `packages/view/src`, follow the
same convention on this base.

`packages/view/src/overlays/select.a11y.test.ts` covers the context wiring, the keyboard model, single
and multiple selection, form-value contribution, ARIA wiring and isolation between instances. Select
imports only sibling `@statebloom/view` modules and ships no human text.

## Consequences

Positive:

- Compound primitives get the familiar, composable Radix shape with **no new runtime**: it is
  `context.ts`, `AnchorController`, the ADR-0006 host protocol and the ADR-0008 styling contract,
  composed. Later compounds are variations on Select.
- The context handle is the single seam, so each part is testable on its own and the Root's state is
  the one source of truth, with no cross-part references to keep consistent.
- With signals on the handle, each part updates from precisely the state it reads, and the provider
  never notifies again.
- It preserves the owned-element, light-DOM architecture end to end.

Tradeoffs:

- Each primitive has more elements to register (a family of tags), mitigated by the family
  registrar and the guarded define path.
- Connection order matters. In light DOM a Root connects before its parts (tree order), so a part's
  context request is answered on connect. A part that connects first, because its tag was defined
  before its Root's or the Root's provider was attached later, joins the Root once the Root starts
  providing (the `context-provider` announcement, see `context.ts`). A part with no Root ancestor is
  inert, except `sb-toggle`, which is also a complete standalone control.
- Several focus models exist (§3). Each primitive must pick and document one, or consistency erodes.

## Rejected alternatives

- **Slots only (a single element with named `<slot>`s or light-DOM queries, no part elements).**
  Rejected: it collapses the parts back into one element that reaches into its children by query
  selector, which is the tangled, hard-to-test coupling the context seam removes. It also loses
  individually styleable and addressable part elements: the consumer could not put arbitrary
  attributes, handlers or classes on _the trigger_ as a first-class element. Named slots would also
  require shadow DOM, which the headless light-DOM core (ADR-0006) deliberately avoids.
- **`asChild` (merge a part's behavior and props onto a consumer-supplied child).** This is the most
  important rejection. `asChild` solves a problem **custom elements do not have**: a React component
  renders a _fixed_ wrapper element, and `asChild` avoids that extra wrapper by merging props onto the
  child. A custom element is already the element. `<sb-select-trigger>` has no hidden wrapper to
  elide, and the consumer already owns its content and styling. Adding `asChild` would import React's
  prop-merging complexity (ref merging, event-handler composition, the single-child constraint,
  `Slot`/`Slottable` machinery) to solve a problem that does not exist here. The web platform's way to
  compose behavior onto an element is _the element_.
- **Parts and context for the simple primitives too, for uniformity.** Rejected: `button()` has no
  parts to coordinate, so a Root and context would add provider and consumer ceremony with nothing to
  share. The convention is scoped to compound primitives (§5).
- **A separate state-sharing mechanism per primitive.** Rejected: each compound would invent its own
  seam. One documented convention lets later compounds copy the first and lets a consumer learn the
  shape once.
