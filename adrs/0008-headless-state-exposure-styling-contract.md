# ADR-0008: Headless state-exposure styling contract (`data-*` attributes and `:state()`)

- Status: Accepted
- Date: 2026-07-03
- Amended: 2026-08-03: `data-invalid` became the one authored styling hook for validity (§5).
- Amended: 2026-08-04: custom elements moved their own state from `data-*` to `:state()` (§6), and
  turning plain children into custom elements was declined (§7).
- Amended: 2026-12-25: rewritten as one standalone record, with facts about code and tests
  corrected. No decision changed.
- Amended: 2026-12-25: `sb-command` rows and `RovingTabindexController` items expose `data-*` hooks
  (§7).
- Amended: 2026-12-25: form hosts and `sb-resizable` moved their state to custom states (§6), and
  `data-filtered` and `data-toast-persistent` became bare presence attributes (§2).
- Amended: 2026-12-25: ARIA attributes may be styled only where the application writes them as the
  input (§9). The class functions that styled others moved to `data-*` hooks.
- Scope: how a StateBloom primitive exposes UI state (selected, open, disabled, invalid and so on)
  so that a consumer can style it.
- Related: ADR-0006 (Reactive Controller protocol, the behavior half of the same primitives),
  ADR-0010 (compound parts, which expose their state under this contract), ADR-0011 (the Baseline
  support floor, whose §2 exception covers `:state()`).
- Supersedes nothing.

> **One-line rule.** Expose each unit of UI state on the DOM node that has it. If that node is a
> custom element exposing its own state, use a custom state, styled `:state(name)`. Otherwise use a
> `data-*` attribute, styled `[data-selected]` or `data-[selected]:…`. Validity is always
> `data-invalid`. ARIA attributes are emitted alongside for assistive technology and are not styled,
> except the few the application itself writes as the input (§9).

## Context

StateBloom's headless primitives own keyboard interaction, ARIA semantics, and focus and selection
state. They leave the look to the consumer. `@statebloom/ui` is a styled reference layer on top.

When this ADR was written, no convention said how a primitive hands its state to a consumer's
stylesheet, so each primitive could invent its own signal. The virtual list had done so. It set
`aria-selected` on each row and toggled bare `.selected` and `.cursor` classes. A search of the
application StateBloom was extracted from (2026-07-03) found no CSS or template that styled either
class. Selection and the keyboard cursor reached assistive technology but were invisible on screen.

Two things were needed: one documented convention for every primitive, and a visible selection and
cursor in the grid under that convention.

Two later findings refined the convention:

- **Validity had several possible hooks.** Some controls styled `data-invalid` while the date picker
  styled `aria-[invalid=true]:`. That variant stops matching when validity is reflected through
  `ElementInternals`, which writes no DOM attribute (§5).
- **Anyone can write an attribute.** A consumer script, a broad `querySelectorAll` sweep or a
  userscript can set `data-selected` on an unselected option. The option then paints as selected
  while the element's real state says otherwise, and the element cannot tell (§6).

## Decision

### 1. State is exposed on the node that has it

A primitive exposes each unit of interactive UI state on the specific element that has the state:
the row, the option, the trigger. It does not put it on a distant ancestor.

The primitive decides which hooks exist and when they are present. The consumer decides what they
look like. A headless primitive ships no color, and a consumer reads the hook and never re-derives
the state.

The kind of node decides the channel:

| The node carrying the state                                                     | Channel            | Section |
| ------------------------------------------------------------------------------- | ------------------ | ------- |
| A custom element exposing its own state                                         | `:state(name)`     | §6      |
| Anything else: a templated child, a consumer-authored node, a generated element | `data-*` attribute | §2      |
| Any node, for validity                                                          | `data-invalid`     | §5      |

Attributes can be styled with plain CSS or Tailwind variants, so consumers are not tied to a styling
toolchain:

```css
[role='row'][data-selected] {
  background: var(--sb-accent-soft);
}
```

```html
<div class="data-[selected]:bg-accent-soft data-[state=open]:shadow-overlay">…</div>
```

### 2. `data-*` attributes have two shapes

- **Boolean state is a bare presence attribute**: `data-selected`, `data-cursor`, `data-disabled`.
  It is present when true and absent when false. Never write `data-selected="false"`, because
  `[data-selected]` still matches it. Emit it with `element.toggleAttribute('data-selected', on)`,
  or with `?data-selected=${on}` in a lit template.
- **State with exclusive values is one valued `data-state` attribute**: `data-state="open"` or
  `"closed"`; `"checked"`, `"unchecked"` or `"indeterminate"`. Style it with `[data-state='open']`
  or `data-[state=open]:…`. Use it instead of several mutually exclusive booleans, so the DOM cannot
  represent an impossible combination.

This is the split Radix uses (bare `data-disabled` and `data-highlighted`, valued `data-state`), so
it is already familiar to consumers of headless libraries.

### 3. The virtual list keeps its `.selected` and `.cursor` classes

The row classes that existed before this ADR stay, next to the `data-*` attributes. Keeping them
avoids breaking a consumer that already styles them. They are not part of the contract, and they can
be removed once nothing depends on them.

### 4. The contract applied to the virtual list

`packages/view/src/virtual-list-rows.ts` sets both attributes on each pooled `role="row"` element, next to
`aria-selected` and the two classes:

```ts
host.toggleAttribute('data-selected', selected);
host.toggleAttribute('data-cursor', cursor);
```

`cursor` is true on exactly the roving cursor row. `selected` is membership of the selection. When
the selection is empty it normally falls back to the cursor row, so a single-select grid still marks
the focused row. The fallback is off when the keymap keeps an explicit selection, and after a data
change empties the selection until the next selection gesture. `aria-selected` uses the same value.

The list ships no look for either state. The gallery shows a reference treatment in
`examples/gallery/src/gallery.css`, built from design tokens: a background tint and an edge bar for a
selected row, an inset outline for the cursor row. The two are visible independently, because a row
can be selected, hold the cursor, do both or do neither.

A pressed row is the exception to "no look" (#1157). It is not state the primitive holds, so it has no
attribute: each data row, and each sortable header cell of the table, carries classes that tint it while
`:active`, with an outline under forced colors. They are painted with the `@statebloom/ui` stylesheet or
a Tailwind build that reads `@statebloom/view`, and do nothing otherwise. `:active` matches every
ancestor of what is pressed, so the selector leaves out a press on a control inside the row, not every
press on a descendant. No `touchstart` listener is added for it.

### 5. Validity: `data-invalid` is the styling hook

The bare presence attribute `data-invalid` is the single authored styling hook for validity that the
consumer declares. Each of the other validity channels has one job:

| Channel                  | Written by    | Purpose                                                         | Style against it?             |
| ------------------------ | ------------- | --------------------------------------------------------------- | ----------------------------- |
| `data-invalid`           | the primitive | The authored styling hook for consumer-declared validity        | Yes                           |
| `aria-invalid` attribute | the primitive | Accessibility tree                                              | Never                         |
| `internals.ariaInvalid`  | the primitive | The same semantic for the accessibility tree, with no attribute | Not possible                  |
| `:user-invalid`          | the browser   | Native constraint validity after the user has interacted        | Yes, for a different question |

**Why `aria-invalid` is never styled.** `ElementInternals.ariaInvalid` changes the accessibility
tree without writing a DOM attribute, so an `aria-[invalid=true]:` utility stops matching while the
control still announces correctly. That includes the forced-colors treatment. Under forced colors
the danger border color becomes the ordinary border color, and only the dashed border style
still marks the invalid control. Losing it is a correctness bug that nobody sees in a normal theme.

**Where it is written.** Every `@statebloom/ui` control with an `invalid` option (`sb-input`,
`sb-textarea`, `sb-otp-input`, `sb-file-input`, `sb-number-input`, `sb-checkbox`, `sb-switch` and `sb-date-picker`) toggles
`data-invalid` on its host, so `sb-input[data-invalid]` and `sb-date-picker[data-invalid]` are one
uniform selector. The checkbox, switch and date picker also set it on the inner control that has the
state, such as one endpoint field of a date range.

**One derivation.** Derive `aria-invalid` and `data-invalid` from the same boolean in the same
render, so they cannot drift. The picker-only trigger of `sb-date-picker` is the exception to
emitting both: it is a button, a role that does not support `aria-invalid`, so it carries
`data-invalid` and its description says that it is invalid.

**`:user-invalid` answers a different question.** The browser matches it only after the user has
interacted with a control that fails native validation, which suits "do not flag a field the user has
not reached". `data-invalid` is the application or a server saying that a value is wrong, possibly
before any interaction and for a reason no native constraint expresses. A component may use both.
Neither replaces the other. For example, the raw number and select fields of `sb-declarative-form`
paint their border with a `user-invalid:` utility. The form base class mirrors each field's message
into `setCustomValidity`, so that selector and `aria-invalid` follow the same record of issues.

**Why not `:state(invalid)`.** The decision on 2026-08-03 gave four reasons:

1. No custom-state support existed in the repository yet.
2. `:state()` was Baseline `newly`, so ADR-0011 §2 asked for a fallback and an expiry date, while an
   attribute needs neither.
3. Tailwind has no built-in variant for `:state()`, while `data-[invalid]:` works as it is.
4. jsdom, where the component tests ran, cannot verify `:state()` and fails silently (§8).

The first, second and fourth no longer apply: §6 shipped, `:state()` has been Baseline `widely`
since 2026-11-17, and component tests run in real browsers. The third still costs one declaration
per state in `packages/ui/variants.css`. The move to custom states on 2026-08-04 left this decision
unchanged. The boundary in §7 also bears on it: the inner controls that carry validity are native
elements, which cannot hold a custom state, so `data-invalid` works on both the host and the control
and `:state(invalid)` would not. Changing the hook needs a new decision.

**Enforcement.** A broken rule here is invisible in ordinary use, so a guard checks it.
`pnpm run check:aria-styling` (§9) fails on an `aria-[invalid…` variant or an `[aria-invalid…`
selector wherever it stands, and no exception can permit one. It ignores the `aria-invalid` attribute
itself. The date-picker suites also assert that `data-invalid` is present when invalid and absent
when valid, and that the class strings use `data-[invalid]:` and never `aria-[invalid`.

This section changes only which hook a style uses. A form's `fieldErrorId` stays independent of
validity, so `aria-describedby` can be added and removed as a field fails and recovers. A control
without validity, such as `sb-slider`, gains none from this rule.

### 6. A custom element exposes its own state as a custom state

When the node that has the state is a custom element, its state goes on `ElementInternals.states`
and is styled `:state(name)`. No `data-*` copy of that state is kept.

These elements and bases, all in `packages/view/src`, expose custom states:

| Element                                         | Default tag                               | Custom states                     |
| ----------------------------------------------- | ----------------------------------------- | --------------------------------- |
| `FormAssociatedElement`, for each subclass      | `sb-input` and the other form elements    | `loading`, `readonly`, `dirty`    |
| `ResizableElement`                              | `sb-resizable`                            | `collapsed`, `horizontal`         |
| `RadioElement`                                  | `sb-radio`                                | `checked`, `disabled`             |
| `ToggleElement`, standalone or in a group       | `sb-toggle`                               | `on`, `disabled`                  |
| `AccordionItemElement`, `AccordionPanelElement` | `sb-accordion-item`, `sb-accordion-panel` | `open`                            |
| `AccordionTriggerElement`                       | `sb-accordion-trigger`                    | `open`, `disabled`                |
| `SelectTriggerElement`                          | `sb-select-trigger`                       | `open`, `disabled`, `placeholder` |
| `SelectContentElement`                          | `sb-select-content`                       | `open`                            |
| `SelectItemElement`                             | `sb-select-item`                          | `selected`, `disabled`            |

They write through the `CustomStates` class (`packages/view/src/custom-states.ts`). A component made
with `defineView` declares its states in `cssStates` and writes them with `host.cssStates.set()`,
which uses the same class.

**No fallback and no mirror.** With a selector such as `:is(:state(selected), [data-selected])`, a
forged `data-selected` would still change the rendering, which is the defect this section removes.
ADR-0011 §2 records why `:state()` could ship without a fallback while it was Baseline `newly`. When
the attributes were deleted, StateBloom had no published consumers, so nothing needed a deprecation
period.

**What "cannot be forged" covers.** Writing an attribute cannot set or clear a custom state. The
public reader is `hasCustomState(name)`, and there is no public writer. This is not a security
boundary: the writer is `protected` in TypeScript only, so untyped code that deliberately reaches
into the element can still call it.

**Custom states are presence only.** A `CSSStateSet` is a set of strings, so there is no
`:state(x=y)` and the valued shape of §2 has no equivalent. Name only the true side, `open` or `on`,
and let the base rule style the other. Declaring both `open` and `closed` would allow both to be
absent at once, the kind of impossible combination §2 avoids. `packages/ui/variants.css` therefore
has a `state-open` variant and no `state-closed`.

**ARIA stays on the element.** axe-core, Playwright's locators and assistive technology do not read
custom states. The elements above keep writing their role and ARIA state as DOM attributes too.

### 7. The boundary is permanent

`attachInternals()` throws `NotSupportedError` on anything that is not a custom element, and much of
StateBloom's state sits on such nodes. For them the `data-*` contract of §2 is the settled shape:

- **Templated children.** `sb-switch`, `sb-tabs`, `sb-checkbox`, `sb-slider`, `sb-date-picker` and
  `sb-progress` are custom elements, but their state belongs to the `<button>`, `<label>`, `<span>`
  and other elements they render. `sb-combobox` options are the same.
- **Consumer-authored nodes.** The menu, menubar, context-menu, popover and tooltip elements write
  to nodes the consumer wrote, such as `[data-menu-content]`.
- **Generated nodes.** The virtual list creates its rows with `document.createElement('div')`.
  `sb-command` renders a `<button>` for each result, which carries `data-highlighted` and
  `data-disabled`.
- **Items of a controller.** `RovingTabindexController` puts `data-highlighted` on the active one
  of the items its host hands it, whatever their role.
- **`data-highlighted`, even on `sb-select-item`.** It is the root's roving highlight projected onto
  an option. Menu items and combobox options use the same selector and cannot hold a custom state,
  so moving it for select alone would split one styling vocabulary in two.

Moving child state onto the custom-element host does not work. A host has one state set, while tabs,
a date picker and a virtual list each have many independently stateful children.
`sb-tabs:state(selected)` cannot say which tab.

A contributor adding a primitive asks one question: is the node that has this state a custom
element? If it is, use `:state()`. If it is not, use `data-*`.

#### Making those children custom elements is declined

Decided 2026-08-04: declined outright. `@statebloom/ui`'s templated children do not become
custom elements in order to gain `:state()`.

- **No concrete need.** The bar for this change was a real bug report caused by a forged attribute,
  or a security-review finding. Neither existed.
- **High cost.** Plain templated nodes would become registered elements with their own lifecycle,
  registration and tests, and the rendered DOM of six components would change.
- **It would hide state from the test tools.** This is the deciding reason. Playwright's role engine
  is a DOM-based ARIA implementation injected into the page. It does not query the browser's
  accessibility tree. Measured on 2026-08-04 with Playwright 1.58.2 and Chromium 145.0.7632.6,
  Chromium's accessibility tree honored `ElementInternals` reflection and Playwright did not see it.
  That is a property of the tool, so a Baseline milestone does not fix it. No test in this repository
  pins the measurement. `pnpm check:gallery` runs axe-core and its rendered checks by finding
  elements through their DOM roles and attributes, and moving state off the DOM would blind them.

The elements in §6 were different: they were already custom elements, and their ARIA state stays on
readable attributes, so moving their styling hook cost no verification.

The remaining risk is that a consumer can forge `data-selected` on a templated button. The whole DOM
has always been writable by page code, and these nodes belong to the styled reference layer, whose
markup a consumer can replace outright.

Reopen this only with new evidence:

- a real bug report in which a forged `data-*` attribute on a plain child caused wrong behavior that
  a user could see;
- a security-review finding that names this vector; or
- a complaint from a published consumer who did not cause the forgery.

Two things are not sufficient. A change in the Baseline status of `:state()` is one, since
availability was never the obstacle. The other is the hope that Playwright's `getByRole()` will read
internals. Measure that again before relying on it either way.

### 8. How state is tested

`:state()` cannot be tested in jsdom, and the failure is silent. In jsdom 29,
`ElementInternals.states` does not exist and `el.matches(':state(open)')` returns `false` without
throwing. An assertion that a state does not match therefore passes whatever the element does.

The `*.test.ts` files of `@statebloom/view` and `@statebloom/ui` run in Vitest Browser Mode, in
Chromium, Firefox and WebKit by default (`vitest.browser-mode.ts`). The coverage is split:

- **The channel.** `packages/view/src/custom-states.test.ts` sets and clears a state and asserts
  `el.matches(':state(open)')` in each engine.
- **Each element.** The element suites assert `hasCustomState(name)`, the element's own record of
  what it set. `packages/view/src/radio-group.a11y.test.ts` also writes and removes `data-*`
  attributes from outside, expects the state to stay as it was, and checks that no attribute mirrors
  the state.
- **The look.** `pnpm check:gallery` compares screenshots of elements with and without a state's
  styling under forced colors, in Chromium and Firefox. Its list includes checked radios, pressed
  toggles, selected options and invalid fields.
- **Attributes.** Suites for `data-*` hooks assert presence and absence, as
  `packages/view/src/virtual-list.selection.test.ts` does for `data-selected` and `data-cursor`.

To test a new `:state()` hook, use `matches()` in a `*.test.ts` file of either package, or in another
real-browser test.

### 9. ARIA is styled only where the application writes it

Decided 2026-12-25. This section covers `packages/ui` and `packages/view`.

State that the library writes gets a `data-*` hook (or a custom state, §6) next to its ARIA
attribute, and the library's own classes style the hook. An ARIA attribute may be styled only where
the application writes it as the input, so that the look and the behavior share one attribute and a
second one could disagree with it. These are all the cases:

| Attribute                       | On                     | Styled in                   |
| ------------------------------- | ---------------------- | --------------------------- |
| `aria-disabled`                 | menu and menubar items | `packages/ui/src/menu.ts`   |
| `aria-pressed`, `aria-disabled` | buttons                | `packages/ui/src/button.ts` |

The application writes `aria-disabled` on its own menu item, and the element reads it to refuse
activation. It writes `aria-pressed` on a button through the `attrs` option, and both attributes on a
button of its own that it styles with `buttonClass()`.

`button()` also writes `aria-disabled` itself while `loading`, and shares the class with the buttons
an application writes.

The hooks that stand beside an ARIA attribute the library writes on a plain node:

| Node                                                          | Hook                                            | ARIA beside it         |
| ------------------------------------------------------------- | ----------------------------------------------- | ---------------------- |
| Menu and popover triggers, menubar item, submenu owner        | `data-state="open"` or `"closed"`               | `aria-expanded`        |
| Context menu trigger                                          | `data-context-menu-state="open"` or `"closed"`  | `aria-expanded`        |
| Menu item that owns a submenu                                 | `data-submenu`                                  | `aria-haspopup="menu"` |
| Resizable handle                                              | `data-orientation="vertical"` or `"horizontal"` | `aria-orientation`     |
| Resizable step button at its bound                            | `data-disabled`                                 | `aria-disabled`        |
| Pagination: Previous on the first page, Next on the last page | `data-disabled`                                 | `aria-disabled`        |
| Pagination: the current page                                  | `data-current`                                  | `aria-current="page"`  |
| Combobox option that is disabled                              | `data-disabled`                                 | `aria-disabled`        |

`data-disabled` on a step button says that the button is at its bound. An `aria-disabled` the
application wrote on its own step button is left alone and has no look.

**Enforcement.** `pnpm run check:aria-styling` runs in CI and in `pnpm check`. It scans the `.ts`,
`.tsx` and `.css` files of `packages/ui` and `packages/view/src`, the generated `styles.css` included.
It fails on a Tailwind variant such as `aria-expanded:`, `aria-[haspopup=menu]:` or
`group-aria-expanded:`, on an arbitrary variant such as `[&[aria-expanded=true]]:`, and on an
`[aria-…]` selector in CSS. It ignores comments, test files and selectors passed to a DOM query, and
it fails when it finds no files to scan. Its list of exceptions names the file and the attribute, and
holds the two rows of the first table. `pnpm run test:guards` plants violations and expects the
failure. A new exception needs a row here.

## Consequences

Positive:

- Every primitive has one documented way to expose state, and the reference layer and third-party
  consumers share it.
- The virtual list's selection and cursor can be styled, and both are asserted by tests.
- Attributes work in plain CSS and in Tailwind with no setup.
- An attribute written by page code cannot make a custom element from §6 paint a state it does not
  have.
- Validity keeps its visible treatment, including under forced colors, whichever way the
  accessibility semantic is reflected.

Tradeoffs:

- There are two channels, so an author must check what kind of node has the state, and a consumer
  must look up which hook an element offers. The styling-hook tables in the `@statebloom/ui` and
  `@statebloom/view` READMEs are generated from the source.
- Tailwind consumers must import `packages/ui/variants.css`, or declare the variants themselves,
  before a `state-*` utility compiles.
- Rows of the virtual list carry both attributes and the older classes until the classes are removed.
- `data-*` attributes are global. A selector should be specific, `[role='row'][data-selected]`
  instead of a bare `[data-selected]`, or it can match another primitive on the page.
- State on plain nodes remains forgeable. §7 accepts this.

New primitives follow this contract from the start. They do not invent their own signal, and a
headless primitive does not ship a look.

## Rejected alternatives

- **`data-selected="true"` and `"false"` for booleans.** `[data-selected]` matches an element whose
  value is `"false"`, so a stringly boolean selects the wrong elements without an error. Presence
  makes "absent" mean "false".
- **Classes as the contract.** Classes work, but consumers of headless libraries expect `data-*`, and
  Tailwind's `data-[…]` variant exists for it. Standardizing on classes would make StateBloom unusual
  for no benefit.
- **One `data-state` for the grid row**, such as `data-state="selected cursor"`. Selection and cursor
  are independent, so they are two booleans. `data-state` is for exclusive values.
- **ARIA attributes as the styling contract.** ARIA is an accessibility contract. Styling off it ties
  the look to assistive-technology semantics, and it fails for state with no ARIA equivalent, such as
  a cursor that is distinct from the selection. §5 shows a case where it breaks outright, and §9 the
  few attributes that are styled because the application writes them.
- **`:state(invalid)` for validity.** See §5.
- **Keeping `data-*` as a mirror or fallback of `:state()`.** It brings back the forgery that §6
  removes.
- **Putting child state on the custom-element host.** One state set cannot describe many children.
  See §7.
- **Turning templated children into custom elements.** Declined in §7.
