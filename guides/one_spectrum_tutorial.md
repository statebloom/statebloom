# Tutorial: one component from `defineView` to a controller to an ejected element

> **Builds on:** [ADR-0006](../adrs/0006-reactive-controller-protocol-scoped-registry.md) ·
> **Source of truth:** `examples/devtools-demo/src/member-picker-stage{1,2,3}.ts`
>
> - `member-data.ts` + `member-picker.test.ts` — every code block below is copied verbatim from those
>   files, which are typechecked and unit-tested. Nothing here is freehand markdown.

StateBloom is a frontend runtime and component library: components are standard custom elements,
written in TypeScript, rendered with `lit-html` templates and kept up to date by signals. It has no
virtual DOM, no JSX, no compiler step and no SSR. It is pre-release: every package is versioned
`0.1.0` and marked private, and nothing is on npm yet.

This page is StateBloom's escape hatch. `defineView` is the high-level API, and you can leave it one
component at a time: the last stage below is a hand-written `HTMLElement` subclass that you own line
by line, still using StateBloom's signals and templates. Every stage produces a standard custom
element, so a React or Vue app can render any of them as a plain tag. The element writes only the DOM
inside itself, and its host framework may rerender everything around it without resetting it;
`examples/framework-interop-conformance` checks that against React, Vue, Svelte, Solid and Angular
hosts. [ADR-0017](../adrs/0017-progressive-custom-element-ownership.md) is the background.

StateBloom's low-ceremony `defineView` path and its audited element + `mount*` + eject path are two
ends of **one** spectrum. The way to show that is to watch the **same
component**, unmodified in its essentials, move along that spectrum with no paradigm switch.
This page does that with one component: **a filterable member picker** (a list you type into, with
keyboard navigation), taken through three stages:

1. **`defineView`** — one file, one call, internal state. No controller, no class, no `mount*`.
2. **`defineView` + a controller** — the exact same component hosts a real `RovingTabindexController`.
   Nothing else changes.
3. **Eject** — rewritten as the explicit element + `mount*` + options split for a surface that
   needs an audited input boundary. `signal`, `html`, `render`, `effect`, and the controller all carry
   over verbatim.

All three stages share one data file, so "the same component" is a literal claim about the code:
every stage imports the same `Member[]` and the same `filterMembers()` pure helper from
`examples/devtools-demo/src/member-data.ts`.

```ts
// Shared data for the "one spectrum" tutorial: a single filterable member picker component walks
// through all three authoring stages (`defineView`, `defineView` + a controller, and the ejected
// element + `mount*` + options split), and every stage reads from this same `Member[]` +
// `filterMembers` pair. That is what makes "the same component" a literal claim rather than three
// components that look alike: the data and the filter logic never change, only the authoring shape
// around them.
export interface Member {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

/** Five members — enough to prove filtering narrows a real list without padding the tutorial. */
export const MEMBERS: readonly Member[] = [
  { id: 'member-ada', name: 'Ada Lovelace', role: 'Engineering' },
  { id: 'member-grace', name: 'Grace Hopper', role: 'Engineering' },
  { id: 'member-katherine', name: 'Katherine Johnson', role: 'Design' },
  { id: 'member-margaret', name: 'Margaret Hamilton', role: 'Engineering' },
  { id: 'member-radia', name: 'Radia Perlman', role: 'Product' },
];

/**
 * Pure, case-insensitive substring filter over a member list by name. An empty (or whitespace-only)
 * query returns every member unfiltered. Independent of any UI framework: every stage's
 * `template()` calls this the same way, so the filtering behaviour is never re-derived per stage,
 * only re-rendered.
 */
export function filterMembers(members: readonly Member[], query: string): readonly Member[] {
  const normalized = query.trim().toLowerCase();
  if (normalized === '') {
    return members;
  }
  return members.filter((member) => member.name.toLowerCase().includes(normalized));
}
```

---

## Stage 1 — `defineView`, internal state

`examples/devtools-demo/src/member-picker-stage1.ts`, in full:

```ts
// Stage 1 of the "one spectrum" tutorial: the filterable member picker authored with `defineView`
// and nothing else (one file, one call, internal state). No controller, no custom-element class, no
// `mount*` function. `query` is the only piece of state; the template reads it and re-filters
// `MEMBERS` on every keystroke via the shared, pure `filterMembers` helper.
//
// See `member-picker-stage2.ts` for the only diff this component takes to host a real
// `RovingTabindexController` (attaching a controller changes nothing here: same `state` shape, same
// template body, same event wiring), and `member-picker-stage3.ts` for the eject.
import { defineView, html, signal } from '@statebloom/view';
import { filterMembers, MEMBERS } from './member-data';

export const MEMBER_PICKER_STAGE1_TAG = 'sb-member-picker-stage1';

// Numbers the pickers, so each one's list can point at its own visible name.
let pickerCount = 0;

export function defineMemberPickerStage1(
  tag: `${string}-${string}` = MEMBER_PICKER_STAGE1_TAG
): CustomElementConstructor {
  // `defineView` builds a new class on every call. Without this guard, calling this factory twice
  // (e.g. once per test) would mint two distinct constructors for the same tag and trip
  // `defineElement`'s collision default (which throws in dev/test). Checking first makes repeat
  // calls a true no-op instead of relying on the collision path to discard the second.
  const existing = customElements.get(tag);
  if (existing) return existing;
  return defineView({
    tag,
    state: () => ({
      query: signal(''),
      membersId: `${MEMBER_PICKER_STAGE1_TAG}-members-${++pickerCount}`,
    }),
    template: ({ query, membersId }) => {
      const filtered = filterMembers(MEMBERS, query());
      return html`
        <div data-testid="member-picker">
          <label>
            Filter members
            <input
              data-testid="member-picker-input"
              type="text"
              .value=${query()}
              @input=${(event: Event) => query.set((event.target as HTMLInputElement).value)}
            />
          </label>
          <p id=${membersId}>Members</p>
          <ul aria-labelledby=${membersId} data-testid="member-picker-list">
            ${filtered.map(
              (member) => html`<li data-testid="member-picker-option">${member.name}</li>`
            )}
          </ul>
        </div>
      `;
    },
  });
}
```

`query` is the **only** piece of state that changes. The template reads it, re-derives the filtered
list with the
shared pure `filterMembers()` helper, and writes it back inline from the `<input>`'s `@input` handler —
the Solid-style colocation `defineView` is built around (the signal **is** the write API; no separate
`dispatch`/`api` object to thread through). One file, one call: no custom-element class body, no
`connectedCallback`/`disconnectedCallback`, no `render()` call, no `mount*` function. (The factory's
`customElements.get` check only makes repeat calls safe; it is not lifecycle wiring.)

Every control has a visible name. The `<label>` around the `<input>` names the filter field; a
`placeholder` alone would disappear as soon as the user types. The "Members" text names the list
through `aria-labelledby`, which needs an id, so each instance takes its own from `membersId`: the
component renders into light DOM, where two pickers on one page share one id space.

**Test** (`member-picker.test.ts`, "stage 1" describe block): mounts the element, asserts all five
members render, types `"ada"` into the input, and asserts the list narrows to `Ada Lovelace`. A second
case asserts stage 1 applies **no** `role="listbox"`/`role="option"` attributes — the negative
control the stage 2 test below contrasts against, proving those roles come from the controller and
from nothing already in this template.

---

## Stage 1 → Stage 2: attaching a real controller

```diff
--- member-picker-stage1.ts
+++ member-picker-stage2.ts
@@ -1,21 +1,29 @@
-// Stage 1 of the "one spectrum" tutorial: the filterable member picker authored with `defineView`
-// and nothing else (one file, one call, internal state). No controller, no custom-element class, no
-// `mount*` function. `query` is the only piece of state; the template reads it and re-filters
-// `MEMBERS` on every keystroke via the shared, pure `filterMembers` helper.
+// Stage 2 of the "one spectrum" tutorial: the same member picker as `member-picker-stage1.ts`, with
+// a real `RovingTabindexController` attached, and nothing else changes. `defineView`'s generated
+// element implements `ReactiveControllerHost`, so `state(props, host)` can construct a controller
+// against `host` (the element itself) right there, with no external wiring at the call site that
+// constructs the element (see `define-view-element.ts`'s self-attachment note and
+// `define-view-render.test.ts`'s "lets state() self-attach a controller" case, which this
+// component mirrors).
 //
-// See `member-picker-stage2.ts` for the only diff this component takes to host a real
-// `RovingTabindexController` (attaching a controller changes nothing here: same `state` shape, same
-// template body, same event wiring), and `member-picker-stage3.ts` for the eject.
+// Diff against stage 1, in full:
+//   - `state: () => ({ query, membersId })` becomes `state: (_props, host) => { ...; return { query,
+//     membersId }; }`: the same state shape, plus the controller construction line.
+//   - The template gains two attribute hooks, `data-list` on the `<ul>` and `data-option` on each
+//     `<li>`, for the controller's injected `container`/`items` accessors to find. The controller
+//     then applies `role="listbox"`/`role="option"` and manages `tabindex`/`aria-selected` itself;
+//     nothing in this file sets those attributes by hand.
+//   - Filtering, the input binding, and the rendered markup are otherwise byte-identical to stage 1.
 import { defineView, html, signal } from '@statebloom/view';
+import { RovingTabindexController } from '@statebloom/view/controllers';
 import { filterMembers, MEMBERS } from './member-data';

-export const MEMBER_PICKER_STAGE1_TAG = 'sb-member-picker-stage1';
+export const MEMBER_PICKER_STAGE2_TAG = 'sb-member-picker-stage2';

 // Numbers the pickers, so each one's list can point at its own visible name.
 let pickerCount = 0;

-export function defineMemberPickerStage1(
-  tag: `${string}-${string}` = MEMBER_PICKER_STAGE1_TAG
+export function defineMemberPickerStage2(
+  tag: `${string}-${string}` = MEMBER_PICKER_STAGE2_TAG
 ): CustomElementConstructor {
   // `defineView` builds a new class on every call. Without this guard, calling this factory twice
   // (e.g. once per test) would mint two distinct constructors for the same tag and trip
@@ -25,10 +33,17 @@
   if (existing) return existing;
   return defineView({
     tag,
-    state: () => ({
-      query: signal(''),
-      membersId: `${MEMBER_PICKER_STAGE1_TAG}-members-${++pickerCount}`,
-    }),
+    // `_props` is unused (this component declares no `props`). The second parameter, `host`, is the
+    // hosting mechanism: the element itself, typed `ReactiveControllerHost & HTMLElement`.
+    state: (_props, host) => {
+      const query = signal('');
+      const membersId = `${MEMBER_PICKER_STAGE2_TAG}-members-${++pickerCount}`;
+      new RovingTabindexController(host, {
+        container: () => host.querySelector('[data-list]'),
+        items: () => [...host.querySelectorAll<HTMLElement>('[data-option]')],
+      });
+      return { query, membersId };
+    },
     template: ({ query, membersId }) => {
       const filtered = filterMembers(MEMBERS, query());
       return html`
@@ -43,9 +58,10 @@
             />
           </label>
           <p id=${membersId}>Members</p>
-          <ul aria-labelledby=${membersId} data-testid="member-picker-list">
+          <ul data-list aria-labelledby=${membersId} data-testid="member-picker-list">
             ${filtered.map(
-              (member) => html`<li data-testid="member-picker-option">${member.name}</li>`
+              (member) =>
+                html`<li data-option data-testid="member-picker-option">${member.name}</li>`
             )}
           </ul>
         </div>
```

That is the **entire** functional diff (file-header prose aside): the `state` factory grows a second
parameter, `host` (the element itself, typed `ReactiveControllerHost & HTMLElement`), and constructs
`new RovingTabindexController(host, {...})` right there. `defineView`'s generated element
**implements `ReactiveControllerHost`**, so a primitive can self-attach its own controller from
inside `state()`, with **no external wiring at the call site** that constructs the element
(`document.createElement(tag)` is unchanged between stages 1 and 2; see `define-view.ts`'s
"SELF-ATTACHMENT" design note and `define-view.test.ts`'s "lets state() self-attach a controller"
case, which this component mirrors).

The template's only change is two attribute hooks — `data-list` on the `<ul>`, `data-option` on each
`<li>` — for the controller's injected `container`/`items` accessors to find. The controller then
applies `role="listbox"`/`role="option"` and manages `tabindex`/`aria-selected` **itself**; nothing in
this file sets those attributes by hand. Filtering, the input binding, and the rendered markup are
otherwise byte-identical to stage 1.

**Test** (`member-picker.test.ts`, "stage 2" describe block): the same render/filter assertions as
stage 1 (the visible behavior is unchanged), plus two controller-specific assertions that stage 1's
test does **not** make: the list carries `role="listbox"`, every option carries `role="option"` with
`tabindex="0"`/`aria-selected="true"` on the first item and `tabindex="-1"`/`aria-selected="false"`
on the rest (the roving-tabindex initial state), and an `ArrowDown` `keydown` on the list moves the
active `tabindex` to the second option. That is the same behavior
`roving-tabindex-controller.a11y.test.ts` asserts on the controller in isolation, exercised here
through a real consumer.

---

## Stage 2 → Stage 3: the eject

Stage 3 is a rewrite rather than a diff against stage 2, so the full file follows.

Full file, `examples/devtools-demo/src/member-picker-stage3.ts`:

```ts
// Stage 3 of the "one spectrum" tutorial: the eject. Rewritten as the explicit element + `mount*` +
// options split (the shape `ToasterElement.ts` + `mountToaster.ts` use), for a surface whose
// input (which members to show, what selecting one means) needs to cross an audited boundary
// instead of staying internal state.
//
// `signal`, `html`, `render`, `effect`, and `RovingTabindexController`, with the same `container`/
// `items` accessors as `member-picker-stage2.ts`, carry over verbatim; that identity is the point
// of the stage. The one addition is `onActivate`: Enter and Space on the focused option select it, so
// the `@click` that stage 3 adds for `onSelect` has a keyboard path. The option also carries
// `role="option"` in the template, which the controller sets at runtime too: the
// `click-on-non-interactive` lint rule cannot see what a controller adds, so without it the `<li>`
// reads as a bare static element with a click handler.
//
// The one thing stage 2 got for free that this class must supply by hand:
// `RovingTabindexController`'s constructor requires a real `ReactiveControllerHost` (it calls
// `host.addController(this)` unconditionally), and a plain `HTMLElement` subclass is not one.
// `defineView` generates a `ReactiveControllerHost` implementation as part of the element it
// builds; ejecting means this class must provide that host itself. Rather than hand-writing a
// second `addController`/`hostConnected` fan-out (duplicating `defineView`'s internal one), this
// composes the headless `MountHost` (the same `ReactiveControllerHost` every owned `mount*`
// controller in the app uses) purely to satisfy the controller's lifecycle hooks; painting stays
// driven by this element's own `effect`, like `defineView`'s internal render effect.
import { effect, html, render, signal, type Dispose } from '@statebloom/view';
import { MountHost, RovingTabindexController } from '@statebloom/view/controllers';
import { filterMembers, type Member } from './member-data';

export const MEMBER_PICKER_STAGE3_TAG = 'app-member-picker';

// Numbers the pickers, so each one's list can point at its own visible name.
let pickerCount = 0;

/**
 * The audited input this ejected element takes: which members to show, and what a selection means.
 * Crossing this handshake (`el.options = {...}`) is the one new concept stage 3 introduces:
 * `defineView`'s internal-state path (stages 1-2) never needed an input channel at all.
 */
export interface MemberPickerConfig {
  readonly members: readonly Member[];
  readonly onSelect: (member: Member) => void;
}

// The explicit custom-element class.
export class MemberPickerElement extends HTMLElement {
  private readonly query = signal(''); // same primitive as stages 1-2
  private readonly membersId = `${MEMBER_PICKER_STAGE3_TAG}-members-${++pickerCount}`;
  private config: MemberPickerConfig | undefined;
  private dispose: Dispose | undefined;
  private readonly host = new MountHost(() => {});

  /** The options setter (the audited input handshake). */
  set options(config: MemberPickerConfig) {
    this.config = config;
    this.requestRender();
  }

  connectedCallback(): void {
    // Connect the host before anything is attached to it. With zero controllers this fans out to
    // nothing, but it flips `connected`, so a controller added after this point gets its
    // `hostConnected` acquire edge immediately from `addController`, once real DOM exists (see the
    // ordering note below).
    this.host.connect();
    // The same effect→render wiring as `defineView`'s internal render effect: reads `this.query()`
    // (subscribing) and repaints whenever it or `options` changes. Runs synchronously here,
    // so real light-DOM children exist by the time the controller below reads them.
    this.dispose = effect(() => this.requestRender());
    // The same controller and the same container/items accessors as stage 2; only the host it
    // attaches to differs (the composed `MountHost` above, not a `defineView`-generated element).
    // Constructed after the render above (unlike stage 2's self-attach in `state()`) because this
    // class's `hostConnected` fan-out is driven by `addController`, not a framework-managed order,
    // and the roles/tabindex `RovingTabindexController` applies on acquire need the `[data-list]`/
    // `[data-option]` nodes to be in the DOM already.
    new RovingTabindexController(this.host, {
      container: () => this.querySelector('[data-list]'),
      items: () => [...this.querySelectorAll<HTMLElement>('[data-option]')],
      // Enter and Space on the focused option select it, the keyboard counterpart of the click
      // handler in the template; both go through `select`.
      onActivate: (index) => this.select(index),
    });
  }

  disconnectedCallback(): void {
    this.dispose?.();
    this.dispose = undefined;
    this.host.disconnect();
  }

  /** The members the list currently shows, in order. */
  private visibleMembers(): readonly Member[] {
    return this.config === undefined ? [] : filterMembers(this.config.members, this.query());
  }

  /** Report the member at `index` of the visible list as selected. */
  private select(index: number): void {
    const member = this.visibleMembers()[index];
    if (member) this.config?.onSelect(member);
  }

  private readonly requestRender = (): void => {
    const filtered = this.visibleMembers();
    render(
      html`
        <div data-testid="member-picker">
          <label>
            Filter members
            <input
              data-testid="member-picker-input"
              type="text"
              .value=${this.query()}
              @input=${(event: Event) => this.query.set((event.target as HTMLInputElement).value)}
            />
          </label>
          <p id=${this.membersId}>Members</p>
          <ul data-list aria-labelledby=${this.membersId} data-testid="member-picker-list">
            ${filtered.map(
              (member, index) =>
                html`<li
                  data-option
                  data-testid="member-picker-option"
                  role="option"
                  @click=${() => this.select(index)}
                >
                  ${member.name}
                </li>`
            )}
          </ul>
        </div>
      `,
      this
    );
  };
}

if (!customElements.get(MEMBER_PICKER_STAGE3_TAG)) {
  customElements.define(MEMBER_PICKER_STAGE3_TAG, MemberPickerElement);
}

// The mount* façade.
export function mountMemberPicker(container: HTMLElement, config: MemberPickerConfig): Dispose {
  const el = document.createElement(MEMBER_PICKER_STAGE3_TAG) as MemberPickerElement;
  el.options = config;
  container.append(el);
  return () => {
    el.remove();
  };
}
```

### What carries over from stage 2 unchanged

- `signal('')` — the exact same reactive primitive, still the write API for the query text.
- The `` html`...` `` template body: the `<label>`/`<input>`/`<ul>`/`<li>` markup, the visible names
  and the `.value`/`@input` bindings are unchanged from stage 2 (only `query()` becomes
  `this.query()`, `membersId` becomes `this.membersId`, and each option gains an
  `@click` for the audited `onSelect` and a static `role="option"`; see "What stage 3 adds").
- `render(...)` targeting `this` — the light-DOM, no-shadow-root rendering model is identical.
- `effect(() => this.requestRender())` — the same "read a signal inside a re-render callback"
  subscription idiom `defineView`'s own internals use, hand-written here instead of generated.
- **`new RovingTabindexController(this.host, { container: () => this.querySelector('[data-list]'),
  items: () => [...this.querySelectorAll<HTMLElement>('[data-option]')] })`** — byte-identical
  `container`/`items` accessors to stage 2's (`host.querySelector(...)` there is now
  `this.querySelector(...)` here, because `this` — the element — plays the same structural role
  `host` did in stage 2's `state()`). The controller itself is unchanged; stage 3 passes it one more
  option, `onActivate`, described below.

### What stage 3 adds

Stage 3 adds three things that were not choices in stages 1-2. All three are real costs of the audited
boundary:

1. **The options handshake.** `defineView`'s internal-state path has no input
   channel; ejecting for an audited surface means the caller hands in `{ members, onSelect }`
   through an explicit `el.options = {...}` setter, rather than the component owning fixed
   internal data.
2. **Supplying the `ReactiveControllerHost`.** `RovingTabindexController`'s constructor calls
   `host.addController(this)` unconditionally, so it requires a real `ReactiveControllerHost`. A
   plain `HTMLElement` subclass is not one. `defineView` handles this by generating a
   `ReactiveControllerHost` implementation as part of the element it builds (see `define-view.ts`'s
   `DefinedView` class). Ejecting means this class must supply that host itself. Rather than
   hand-writing a second `addController`/`hostConnected` fan-out (duplicating `defineView`'s own
   internal one), `MemberPickerElement` composes the headless `MountHost`, the same
   `ReactiveControllerHost` every `mount*` controller in the app uses (`reactive-controller.ts`),
   purely to satisfy the controller's lifecycle hooks, while painting stays driven by this element's
   own `effect`, matching `defineView`'s internal render effect. This is the one piece of lifecycle
   wiring the spectrum's low-ceremony end hides and its audited end must show; it reuses `MountHost`
   rather than reinventing it.
3. **Selecting an option.** Stages 1-2 have nothing to select; stage 3 reports a choice through
   `onSelect`. A click on an `<li>` alone would leave keyboard users, whom the picker's arrow-key
   navigation serves, unable to choose. The controller's `onActivate` option calls the same
   `select(index)` on Enter and Space. `select` reads the filtered list, so the member chosen is the one
   shown at that position, whatever its index in the full member list. The `<li>` also carries
   `role="option"` in the template (the controller sets the same role at runtime): the
   `click-on-non-interactive` lint rule reads only the template, and it reports a `@click` on a bare
   `<li>`.

**Test** (`member-picker.test.ts`, "stage 3" describe block): the same render/filter assertions as
stages 1-2, the same `role="listbox"`/`role="option"`/`tabindex` assertions as stage 2
(`RovingTabindexController` behaves identically through the composed `MountHost`), a click-driven
assertion that `onSelect` fires with the clicked `Member` (the options handshake carries data
across the boundary), keyboard cases that Enter and Space on the focused option call `onSelect` with the
member shown there, in the filtered list and once per press, and a teardown case asserting that `mountMemberPicker`'s returned disposer
removes the element.

---

## When to use which stage

Neither end is preferred in general. It is a spectrum with a decision point:

- **Default to `defineView`** (stage 1, optionally + a controller as stage 2 shows) for a
  self-contained unit whose state is entirely internal, or whose only external inputs are simple
  `props` values. One file, one call, no lifecycle wiring to review.
- **Eject to the explicit element + `mount*` + options split** (stage 3) once a component's
  _inputs cross a boundary that needs auditing_ — a callback contract (`onSelect`), a data shape a
  reviewer needs to see named and typed at a call site, or a surface complex enough that separating
  "what this component needs" (`MemberPickerConfig`) from "how it renders" earns its own review
  attention. The signal to look for is not line count but whether an `el.options = {...}`
  boundary makes the component's contract easier to review than reading a closure.

Both ends read, test, and behave the same way because they share the same runtime primitives; moving
between them is a rewrite of lifecycle wiring, never a framework swap.

### The full input spectrum

The member-picker's stage 1/2/3 boundary above is one axis (internal state vs. audited eject). A
second, orthogonal axis governs _how a value crosses into a component at all_ — five points, from
lowest to highest ceremony:

1. **Attributes (`props`)** — serializable, reflected, coercible primitives only
   (`string | number | boolean`). Observed, kebab-cased in the DOM. Reach for this when the value is
   simple enough to legitimately live in an HTML attribute (a count, a label, a flag).
2. **Rich properties (`properties`)** — typed objects, arrays, callbacks, and
   [`Renderable`](../packages/view/src/define-view.ts) content, declared beside `props` in
   the same `defineView({...})` call. Property-only: never an observed attribute, never coerced or
   stringified, and updates dedupe by `Object.is` (the signal default), so writing the same reference
   is a no-op and a new reference re-renders. This is the channel for "a data shape too rich for an
   attribute, but not rich enough to justify ejecting": many callback-contract and renderable-content
   cases can stay on `defineView` instead of moving to stage 3. `BulkActionToolbarElement`
   is the production
   reference for this: six individually typed `properties` entries (`labels`, `members`,
   `projects`, `selectedIds` as arrays/objects, and `onBulkUpdate`, `onClearSelection` as callbacks)
   instead of a single `el.options = {...}` setter on a hand-written element.
3. **Events (`CustomEvent`)** — the bubbling, composed DOM boundary a component uses to notify
   ancestors it doesn't know about, as opposed to a `properties` callback aimed at the specific caller
   that mounted it (see the callback-vs-event decision in
   [`statebloom_runtime_authoring_contract.md`](./statebloom_runtime_authoring_contract.md)).
4. **Controllers** — for cross-cutting _behavior_/lifecycle (stage 2's
   `RovingTabindexController`). Controllers never carry input values: a controller is how a component
   acquires a capability.
5. **Eject cases** — with `properties` covering rich inputs, stage 3 is for: a contract complex
   enough that a named options type reviewed at a call site is clearer than either a closure
   or a flat set of `properties` entries; a component that must extend a specific base class, which
   `defineView`'s generated element cannot do (it does not expose one); or server rendering, which
   `defineView` does not do. A shadow root is no reason: `defineView` has the `shadow` option for it.

**Referential stability.** Because rich `properties` dedupe by `Object.is`, pass _stable_ references
for logically unchanged inputs (a memoized array/object; a fresh literal recomputed every render defeats the dedupe)
to avoid needless re-renders. An options object, by contrast, is usually re-allocated on every
parent update and cannot skip a re-render at all. Do not hand-roll deep equality or a custom `equals`
to chase this: use the render profiler to find out whether a component is over-rendering before
optimizing for it, and use `defineView`'s `schedule` option to coalesce commits on high-frequency
surfaces. The profiler is the feedback lever.

**Authoring gotcha.** A `properties` (or `props`) name must not collide with a built-in `HTMLElement`
member (`slot`, `id`, `title`, `hidden`, and similar), nor with `defineView`'s own reserved
`inputs.content` field (the fixed, always-present slot for captured light-DOM children). This
paragraph is the canonical description of the rule; `define-view.ts`'s `RESERVED_VIEW_FIELDS` guard
and its `define-view.test.ts` coverage are its executable form. `defineView` rejects a colliding
`props`/`properties` name at **definition time**, throwing an `Error` before the element is
registered; it does not silently shadow the native property. Pick a distinct name such as `label`, never
`slot` or `content`.

---

## What each stage costs

Counted from the real files (imports through the closing brace; file-header comment blocks excluded,
in the same way for every stage). `member-data.ts` (28 authoring LOC) is shared infrastructure, counted once for all
stages.

|                                      | Stage 1 — `defineView`                       | Stage 2 — `defineView` + controller                                                                                            | Stage 3 — eject                                                                                                                                           |
| ------------------------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File                                 | `member-picker-stage1.ts`                    | `member-picker-stage2.ts`                                                                                                      | `member-picker-stage3.ts`                                                                                                                                 |
| Files / units                        | 1                                            | 1                                                                                                                              | 3 (element class, `customElements.define` guard, `mount*` façade) — 1 file                                                                                |
| Authoring LOC                        | ~39                                          | ~45 (+6 over stage 1)                                                                                                          | ~92                                                                                                                                                       |
| Lifecycle wiring written by hand     | none                                         | none (controller self-attaches via `host`)                                                                                     | connect/disconnect, `MountHost` composition, render-effect wiring, `customElements.define` guard                                                          |
| New concepts vs. the prior stage     | `defineView`, `signal`, `html` (3, baseline) | `host` param + controller self-attach (2 new: "controller hosting," `RovingTabindexController`'s own container/items contract) | `ReactiveControllerHost` requirement + `MountHost` composition, `connectedCallback`/`disconnectedCallback`, `options` setter, `mount*` convention (4 new) |
| Controller identical to prior stage? | n/a (none attached)                          | n/a (first attach)                                                                                                             | **yes** — same constructor call shape, same `container`/`items` accessors                                                                                 |

The stage 1 → 2 delta is the smallest possible: **+6 LOC**, zero new lifecycle concepts, because
`defineView` absorbs the controller-hosting machinery. The stage 2 → 3 delta is the real cost of
ejecting: LOC roughly **2×**, and the author needs the full custom-element lifecycle plus
`ReactiveControllerHost`/`MountHost`, while the state primitive, the template, the event wiring, and
the controller usage are unchanged. That is the concrete shape of "one spectrum":
the cost that changes is lifecycle ceremony, while the mental model of state/rendering/behavior stays the same.

---

## Where this fits

- [`design_system_authoring.md` §5](./design_system_authoring.md#5-one-reactive-authoring-path-adr-0006)
  and [§9 "Coming from React"](./design_system_authoring.md#9-coming-from-react-the-reorientation-map)
  link here as the worked proof of the spectrum claim.
- The component gallery links here from its header.
