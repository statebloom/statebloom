# Design System: Authoring Experience (North Star)

> **Builds on:** [ADR-0006](../adrs/0006-reactive-controller-protocol-scoped-registry.md) and the
> `data-*` state contract
> ([ADR-0008](../adrs/0008-headless-state-exposure-styling-contract.md))

This document is the **authoring guide** for the design system: the one target that tokens, primitives,
floating primitives, and UI-state primitives are built to, so they share one API shape instead of drifting into
many locally reasonable but globally inconsistent ones. The concrete token names, values, and file locations are
in [`design_system_tokens.md`](./design_system_tokens.md).

## The thesis

> Consistency across _every_ aspect (naming, call-form, variants, state, file layout, tests) is what makes the
> system obvious. **Obvious is what gets adopted.**

The single strongest proof that we got this right: **adopting a primitive is a net deletion.** Migrating a
surface should _remove_ code (the ad-hoc `BTN_*`/`CARD_*` constant soup) and replace it with a shorter, more
legible call. If adopting a primitive costs more than hand-rolling one, the system has failed, however good
each piece is in isolation.

## Design tenets for the extracted layer: simplicity & compatibility

The extracted (StateBloom) layer exists to be **adopted**, and it is governed by two tenets: **simplicity** and
**compatibility**. Every generic-layer decision in this doc is downstream of them; when a choice is unclear, take
the simpler, more compatible option.

- **Simplicity**: the smallest API and mental model that does the job. Template functions over classes; one
  call-form; three orthogonal prop axes instead of a config object; `defineView` as the low-ceremony default
  (**3 concepts instead of 7**, per the POC); no bespoke abstraction a newcomer must learn first; a minimal dependency
  footprint. Every concept added to the core must earn its keep.
- **Compatibility**: maximal fit with the web platform and the market's _existing_ mental models. Plain DOM +
  `data-*` state and standard ARIA; form-association via ElementInternals; **light DOM** (no Shadow walls) so any
  consumer's CSS or utility framework reaches in; Tailwind v4 conventions; **industry-norm tones**;
  `@floating-ui/dom` → CSS Anchor Positioning; output usable from React / Vue / vanilla alike. Compatibility also
  means **carrying no opinion the consumer didn't ask for**, which is the whole reason the host app's tone philosophy
  stays in the styled layer (§6) and out of the core.

These two tenets _are_ the rationale for the two-layer split below, the industry-norm tone vocabulary, the
light-DOM model, and the template-function call-form. If a future proposal complicates the core or reduces
platform/market compatibility "to be more powerful," that is the signal to push it up into the styled layer
instead.

## Two layers (read this before §1)

The design system spans two layers, and the boundary between them is load-bearing (it is the generic-versus-app
coupling boundary, applied to visuals):

- **Generic layer (StateBloom-bound).** The primitives, their call-form, their state contract, and their
  **semantic vocabulary** must be _market-normal_; an external consumer adopting the headless runtime should
  find exactly the conventions they already know from Radix / shadcn / Ark. This layer carries **industry-norm
  tones** (`success` / `warning` / `destructive` / `info` / `neutral`) and carries no application's philosophy.
- **The application's styled layer (policy on top).** An application's own design philosophy (for example
  _signals over verdicts_, where color draws attention without judging) is a **usage policy and a theme**, layered onto
  the generic primitives. It is **not** a renamed API and it does **not** live in the reusable core.

Concretely: the primitive _offers_ `tone: 'destructive'`; an application's product UI can _choose not to_ paint
status signals with verdict tones, preferring `neutral` plus its own `attention`/`change` accents (see §6).
Bake one application's ethics into StateBloom and every consumer inherits an opinion they didn't ask for.

---

## 1. The naming spine (the core exercise)

The vocabulary is fixed **once**, here, and reused verbatim across tokens, factories, options, and state. A name
learned in one primitive transfers to every other. This table is **binding on every primitive**; a
synonym (`type` for `variant`, a bespoke `.is-open` class instead of `data-state`) is off-grammar and gets
corrected in review.

| Axis                      | Layer        | Convention                                                                         | Shared vocabulary                                                                                                                                     |
| ------------------------- | ------------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Primitive factory**     | generic      | lowerCamel noun; options-first, content-last: `fn(opts, ...children)`              | `button` · `card` · `badge` · `input` · `spinner` · `skeleton` · `emptyState` · `errorState` · `tooltip` · `menu` · `combobox`                        |
| **`variant`**             | generic      | visual weight; same words everywhere                                               | `primary` · `outline` · `ghost` · `subtle`                                                                                                            |
| **`size`**                | generic      | one scale everywhere                                                               | `sm` · `md` · `lg`                                                                                                                                    |
| **`tone`**                | generic      | semantic intent: **industry norm** (matches Radix/shadcn/Material)                 | `neutral` · `info` · `success` · `warning` · `destructive`                                                                                            |
| **App accents**           | the host app | non-verdict emphasis, app-only, added via theme: **never** in the generic core     | `attention` · `change`                                                                                                                                |
| **Tokens**                | generic      | Tailwind v4 `@theme` custom properties (token name **is** the utility name), OKLCH | `--text-*` / `--space-*` scales; `--color-{tone}-*` (`success`/`warning`/`destructive`/`info`/`neutral`); `--color-accent-*` for the brand affordance |
| **State**                 | generic      | `data-*` attributes (ADR-0008), styled via arbitrary variants                      | `data-state` · `data-selected` · `data-cursor` · `data-disabled` · `data-loading` · `data-tone`                                                       |
| **Reactive behavior**     | generic      | `XxxController` (ADR-0006), one import site per external dep                       | `AnchorController` · `RovingTabindexController` · `ClickOutsideController`                                                                            |
| **File / test / gallery** | generic      | one shape per primitive                                                            | `src/ui/<name>.ts` + `<name>.a11y.test.ts` + one gallery entry                                                                                        |

**Why `variant`/`size`/`tone` are three orthogonal axes (there is no single `kind` prop):** they answer three different
questions: _how heavy does this look_ (`variant`), _how big_ (`size`), _what does it semantically say_
(`tone`), and compose independently (a filled destructive button is `variant:'primary', tone:'destructive'`).
Collapsing them into one enum is the exact combinatorial mess this system exists to prevent.

**An axis that is not weight, size or intent gets its own name.** `variant` means only the four
weights above and `size` only the `sm`/`md`/`lg` scale. A choice of markup arrangement is `layout`
(`checkbox`'s `inline`/`card`, `errorState`'s `page`/`banner`), and a choice of outline is `shape`
(`skeleton`'s `text`/`block`/`circle`). A primitive may use fewer steps of the size scale
(`emptyState` has `sm` and `lg`) or extend it outward (`OverlaySize` adds `xl` for `dialog` and
`drawer`, `icon()` adds `xs`), but a step keeps its name and its meaning: `md` is never renamed and
`sm` is always the smaller one. The form controls share one `size` scale: `input` and
`selectTriggerClass()` are 32px (`sm`), 40px (`md`) and 48px (`lg`) tall, and `textarea` takes the
same padding and type size per step with a taller starting height.

---

## 2. The CSS substrate (what everything sits on)

The host app uses **Tailwind v4**, logical properties, and a light-DOM (no Shadow DOM, no `::part`) model: the same
open, consumer-styles-everything substrate as shadcn/Radix. The system commits to these modern-CSS foundations so
the generic layer is portable and the styled layer is overridable without specificity wars:

1. **Token↔utility bridge via `@theme` (Tailwind v4).** Every §1 token is declared in an `@theme` block so the
   **token name is the utility name**: `--color-success-soft` → `bg-success-soft`/`text-success-soft`,
   `--spacing` → `p-2`, `--text-lg` → `text-lg`. This is the concrete mechanism that makes the naming spine real in CSS. The arbitrary
   form `bg-[color:var(--accent-strong)]` resolves to the same property and remains valid.
2. **OKLCH color tokens.** Tokens are authored in OKLCH (Tailwind v4's default color space) for perceptual
   uniformity and clean dark-mode / theme derivation.
3. **Explicit cascade layers.** One ordered `@layer` declaration governs precedence so consumer overrides always
   win without `!important`. An application can declare its own list, such as
   `@layer tokens, base, primitives, app, overrides;`, in its stylesheet; `@statebloom/ui` does not ship
   one. What it ships is the no-build island
   stylesheet's `@layer theme, statebloom.base, statebloom.components;`, with every utility in
   `statebloom.components`, so an adopter's unlayered CSS beats it in any load order. An adopter running
   their own Tailwind build gets Tailwind's `theme, base, components, utilities` and no StateBloom layer.
   This is the cascade half of the [override contract](#the-override-contract-the-escape-hatch); the
   class-string half is `tailwind-merge` merging a primitive's `class` passthrough last.
4. **Container queries for primitives.** A `card`/`combobox` responds to _its
   container_ (`@container`) and ignores the viewport, so a primitive behaves correctly wherever it's placed: essential for a reusable
   StateBloom component. In `pagination.ts`, below a container-width threshold the numbered page range is
   replaced by a compact "Page N of M" text so Previous/Next/current-page context never overflows, regardless of
   viewport size or where the caller places the component.
5. **Logical properties only** (`padding-inline`, `inset-block-start`, `ms-*`/`me-*`) in the primitive layer.
   This is what the right-to-left posture in §5j is built on.

**Why logical properties from the start.** The primitives are **StateBloom-bound** (they leave this repo and
get adopted elsewhere), and retrofitting logical properties after the fact means re-touching every primitive's
markup _and_ its visual-regression baselines (gallery, a11y snapshots) one by one, after the call sites have
multiplied. Paying the near-zero logical-properties cost once, up front, is cheaper than paying it later at many
times the surface area.

---

## 3. One call-form (stateless primitives: decision D2)

Stateless visual primitives are **lit-html template functions**, options-first, content-last. Identical shape
for every one, emitting `@theme`-bridged utilities:

```ts
button({ variant: 'primary', size: 'sm', on: { click: save } }, 'Save plan');
badge({ tone: 'info' }, '3 pending');
button({ variant: 'primary', tone: 'destructive', on: { click: del } }, 'Delete project'); // generic layer HAS destructive
card({ tone: 'neutral' }, html`<h3 class="text-lg">Frequency-selective pan</h3>`);
```

Template functions (not custom elements) for the stateless case because they tree-shake cleanly, carry no
registration lifecycle, and move into the StateBloom styled-layer package unchanged. A primitive that
is genuinely stateful (e.g. `input`, on the `FormAssociatedElement` / ElementInternals base) is an
element only. Elements register via ADR-0006's guarded/prefixed path, never a bare
`customElements.define`.

Every template function also ships an element that renders it, in the same module, so that a page or
framework without lit templates can use the component (`<sb-button>` for `button()`). Extend
`TemplateElement`, or `ConfigurationElement` when the content is arbitrary children, from
`packages/ui/src/configuration-element.ts`, and call the template function; write no markup in the
element. `packages/ui/DESIGN.md`, "configuration-element.ts", has the rules for children, callbacks and
events. In a lit template, keep using the function: it has no registration and no extra node.

### Adoption is a deletion

Adopting a primitive should remove code. A surface that hand-rolls its button styling as local class constants:

```ts
// before — local class constants, tokens hand-inlined as arbitrary values
const BTN_PRIMARY = `${BTN_BASE} bg-[color:var(--accent-strong)] text-[color:var(--accent-contrast)] hover:bg-[color:var(--accent-strong-hover)] ${BTN_SM}`;
html`<button class=${BTN_PRIMARY} @click=${save}>Save</button>`;

// after — the constants are gone; the primitive owns the tokens, utilities are @theme-bridged
html`${button({ variant: 'primary', size: 'sm', on: { click: save } }, 'Save')}`;
```

Net change per site: **the constants go, the tokens-in-template coupling goes, one legible call remains.**

### The override contract (the escape hatch)

Every stateless primitive (and the stateful `input`) takes a **`class` passthrough**, and this is the
one sanctioned way to bend a primitive at a call site. It is a genuine contract, not just a string
append:

- The passthrough is merged **last, through `tailwind-merge`** (via `cn`, exported from `@statebloom/ui`; the host loads `@statebloom/ui/merge` once at boot; without it `cn` is a plain join and no `tailwind-merge` bytes ship), so a conflicting
  consumer utility **deterministically beats** the primitive's own default: `button({ class: 'px-8' })`
  drops the built-in `px-4`, rather than emitting both and leaving the winner to fragile generated-CSS
  source order. Non-conflicting extras are simply appended.
- That class-string merge is the whole guarantee for an adopter running their own Tailwind build, and it
  holds under three conditions. The merge entry is loaded (without it both classes stay and CSS source
  order picks the winner). The consumer class compiles to a rule: a Tailwind build scanning the adopter's
  sources generates it, but the island stylesheet (`styles.css`) is a closed set of the classes the
  primitives use, so there a `class: 'px-10'` adds nothing. And the default it replaces is not keyed to a
  state: `tailwind-merge` replaces `bg-surface` with a consumer `bg-accent-soft`, but a
  `data-[state=checked]:bg-…` default (specificity 0-2-0) still beats a plain consumer class (0-1-0)
  while the state holds, so override it with the same variant (`data-[state=checked]:bg-…`). The host
  app, the reference consumer, additionally declares `@layer tokens, base, primitives, app, overrides`
  (`overrides` last, §2 tenet 3); a scaffolded project declares no layers of its own.
- The island stylesheet's override path is plain CSS. Its utilities sit in `@layer
  statebloom.components`, so any unlayered adopter rule on a hook the primitive renders (its element
  name, a `data-*` attribute, a `:state()`, or the adopter's own class passed through `class`) wins,
  whatever its specificity and whatever the load order. `packages/ui/README.md`, "Overriding the island
  with plain CSS", lists the hooks.
- It is an _instance_ escape hatch. It is **out of scope** for the design-token guardrail
  (`pnpm run check:design-tokens`), which flags only shared `BTN_*/CARD_*/BADGE_*` token-constant
  hardcoding (the anti-pattern §3 replaces) and raw palette colours (`bg-red-500`: banned, even inside an
  override). Standard, arbitrary (`bg-[color:var(--token)]`), and semantic utilities passed as `class` are
  fine.
- Need more than an override? Fork the primitive: copy its small template function. That is the last
  resort.

Enforced by `packages/ui/src/override-contract.node.test.ts` (conflict resolution with the merge entry
loaded, no `!important`), `packages/ui/src/override-cascade.browser.test.ts` (an unlayered adopter rule
beats the island stylesheet in both load orders), `pnpm run check:design-tokens` (guardrail scope) and
each primitive's `*.a11y.test.ts`. No test in this repository checks a consumer's own `@layer` order.

This `class` passthrough bends one primitive at one call site. To recolor the whole theme instead
(which tokens a `@statebloom/ui` adopter overrides, or how to add a registered theme inside this app),
see the custom-theme authoring recipe.

### Form ergonomics: error summary & field arrays

`field()` (§3, above) gives one control its own inline error. Two more primitives, both in
`packages/view/src/forms/` alongside `field()`/`FormAssociatedElement`, cover the two patterns a
hand-rolled form would otherwise reinvent on top of that: a form-level error summary, and add/remove
repeated field groups. Both are zero-coupling stateless template functions (they import only `lit-html`;
a layering check keeps app packages out), the same shape as every other primitive in this section.

**Error summary: the second error channel.** `FormAssociatedElement.applyValidationIssues`
maps every Zod issue to its field, not just the first (`fieldError(field)`/`isFieldInvalid` read them
one at a time). `fieldErrorEntries()` (protected) is the flat-array view of that same map, and
`formErrorSummary({ errors, id?, title? })` (`form-error-summary.ts`) is what turns it into one
`role="alert"` list a keyboard/screen-reader user can act on immediately, instead of hunting field by
field:

```ts
protected template() {
  return html`
    <form @submit=${this.handleSubmit}>
      ${formErrorSummary({
        id: 'task-form-errors',
        errors: this.fieldErrorEntries().map(({ field, message }) => ({
          fieldId: field,
          label: this.fieldLabel(field),
          message,
        })),
      })}
      ${field({ id: 'task-form-title', label: 'Title', error: this.fieldError('title') }, ...)}
      ...
    </form>
  `;
}
```

Each entry renders as a plain `<a href="#fieldId">`; native browser fragment navigation, so clicking
(or pressing Enter on) an entry moves focus straight to the control carrying that `id`, the same `id`
`field()` assigned it. No click handler is wired by the caller; the anchor tag is the mechanism. The
container itself carries `tabindex="-1"` so a submit handler can also call
`this.querySelector('#task-form-errors')?.focus()` to move focus there directly after a failed submit.
Renders `nothing` when `errors` is empty, so it's safe to include unconditionally in a template.

**Field arrays: draft-array wiring.** `fieldArray({ legend, items, renderItem, onAdd, onRemove, ... })`
(`field-array.ts`) renders the add/remove chrome (`<fieldset>`/`<legend>`, one row per item, a Remove
button per row, one Add button) but owns none of the array's data. A form wires it straight to its own
`Draft` via `updateDraft`, the same draft→commit model every other field uses:

```ts
interface ChecklistDraft {
  items: readonly string[];
}

fieldArray({
  legend: 'Checklist items',
  items: this.draft.items,
  onAdd: () => this.updateDraft({ items: [...this.draft.items, ''] }),
  onRemove: (index) => this.updateDraft({ items: this.draft.items.filter((_, i) => i !== index) }),
  renderItem: (value, index) =>
    field(
      { id: `checklist-item-${index}`, label: `Item ${index + 1}` },
      (b) =>
        html`<input
          id=${b.id}
          .value=${value}
          @input=${(e: Event) => {
            const next = [...this.draft.items];
            next[index] = (e.currentTarget as HTMLInputElement).value;
            this.updateDraft({ items: next });
          }}
        />`
    ),
});
```

The row's `id`/`name` must be derived from its current `index` (`checklist-item-${index}` above); that
is what keeps each row's `field()` (its help/error ids, its `aria-describedby` chain) uniquely
addressable as rows are added and removed. Keyboard access to Add/Remove needs no extra wiring: they are
real `<button type="button">` elements, so Tab order and activation come free from the browser. Focus
follows the list: after Remove, focus moves to the Remove button of the row that took the removed
row's place (the previous row's when the last row went, Add when none is left); after Add it moves
to the first control of the new last row, provided `onAdd` appended one. To localize the Remove
button, pass `removeText` (its visible text, "Remove" by default) together with a `removeLabel` that
contains it, so speech input can target the button by what it shows.

Both primitives are exported from the `@statebloom/view/forms` barrel.

### Input hint & browser-assistance metadata

`Input` (`@statebloom/ui/input`) is the one primitive that owns its own label/hint/error markup directly
(§3's D2 exception: a real custom element), so it has its own small
version of `field()`'s hint+error composition rather than being wrapped by `field()` itself:

- **`hint`**: persistent help text, always visible regardless of `invalid`. Renders as its own `<p>`
  directly below the `<input>`, above any `errorMessage` `<p>`: same relative order `field()` already
  uses for `help`/`error`.
- **Composed `aria-describedby`**: `composeDescribedBy(...ids)` (`@statebloom/ui`'s `aria.ts`, exported
  from the package barrel) filters absent candidates and joins the rest with a space, **preserving
  caller order**, returning `undefined` (never `''`) when nothing survives. `input.ts` calls it with
  the hint id first and the error id second, the same ordering convention
  `packages/view/src/forms/field.ts`'s `fieldA11y()` uses for `field()` (help before error):
  the hint explains the constraint, the error reports the current violation of it. Neither source ever
  silently replaces the other, both render, and both ids are chained. Reuse this helper for any primitive
  with the same hint+error shape (textarea, input-group) rather than re-deriving it per control.
- **Browser-assistance attributes**: `autocomplete` (`AutocompleteToken`, the whole WHATWG autofill
  grammar, shared by every control that takes it: WCAG 2.2 SC 1.3.5 applies to any field about the
  user), `inputMode` (`InputMode`, the full WHATWG `inputmode` enum; small enough to type
  exhaustively), and `enterKeyHint` (`InputEnterKeyHint`, the full WHATWG `enterkeyhint` enum) are
  forwarded verbatim to the native `autocomplete`/`inputmode`/`enterkeyhint` attributes. All three
  are **closed types**; there is deliberately no `...rest`/`Record<string, string>` escape hatch onto
  the native element.
  `pattern`/`maxlength` are not forwarded: they are validation-shaped, and validation is a schema-contract concern that the primitive does not
  re-open natively.

---

## 4. One state idiom

A headless primitive **never ships a hardcoded selected/open/disabled look.** It exposes state as `data-*`
attributes; the consumer styles them with arbitrary variants over `@theme` utilities. One idiom, everywhere:

```ts
// a grid row: role/aria state and data-* state emitted together
html`<div
  role="option"
  data-selected=${selected}
  data-cursor=${isCursor}
  class="p-2 data-[selected]:bg-accent-soft data-[cursor]:ring-1 data-[cursor]:ring-accent-strong"
>
  ${label}
</div>`;
```

The state a screen reader consumes (`role`, `aria-selected`) and the state CSS consumes (`data-*`) are emitted
**together** by the primitive, so they can't drift: a selection that is announced but invisible, or visible but
unannounced, cannot happen.

### Reference recipe: `tabClass` (TAB1)

`sb-tabs` (`ui/tabs.ts`) is the same shape: a headless `role="tablist"`/`role="tab"` strip that ships
**no default look at all**: every consumer supplies its own tab styling, keyed off the `data-selected`/
`aria-selected` pair the primitive emits together. Without a documented reference, each consumer would
reinvent a near-identical but subtly different tab strip. This recipe is the canonical, token-only starting
point:

```ts
const trackClass = 'flex bg-surface-muted rounded p-1';
const tabClass = (selected: boolean) =>
  cx(
    'rounded px-3 py-1.5 text-sm font-medium transition-colors',
    selected ? 'bg-surface shadow-raised' : 'text-text-muted hover:text-app-fg'
  );

html`<div role="tablist" class=${trackClass}>
  ${tabs.map(
    (tab) =>
      html`<button
        role="tab"
        aria-selected=${tab.id === activeId}
        data-selected=${tab.id === activeId}
        class=${tabClass(tab.id === activeId)}
      >
        ${tab.label}
      </button>`
  )}
</div>`;
```

Uses only `@theme`-bridged tokens (`bg-surface-muted`/`bg-surface`/`shadow-raised`/`text-text-muted`, the last
citing the actual bridged utility name for the `--color-text-muted` token (not the shorthand "muted" wording)
plus the `data-[selected]:`/`aria-selected` idiom above) no new tokens, no primitive-owned styling. A selected
tab reads as a raised, surface-colored chip (`shadow-raised`, the `raised` elevation tier); an inactive tab is
plain muted text that brightens on hover; the same low-emphasis-vs-emphasis language `button.ts`'s `ghost`/
`ghost`-adjacent variants use elsewhere in this design system.

---

### 4b. Notification persistence is explicit, never a magic duration

`overlays/toast.ts` is the reference case for a cross-primitive rule: **when a primitive distinguishes
"transient" from "must stay until resolved," that distinction is a named, explicit field, never a sentinel
duration value.** A call such as `toast.error(message, { duration: Infinity })` would force a reader of the
call site to know the primitive's internals to decode what `Infinity` means. `ToastOptions.persistent?: boolean`
(plus the `toast.critical()` sugar for the common "error + persistent" pairing) says what it means without
decoding a number, and defaults to auto-dismiss for a plain success toast. An `error` toast and a toast with an
`action` stay until dismissed unless the call sets an explicit `duration`. The toaster's own `duration`
attribute follows the same rule: `duration="off"` turns the plain success toast's timer off.

The same policy generalizes: a persistent notification must (1) never start whatever timer the
transient case uses (not even one with an enormous value), (2) always keep an accessible
dismissal mechanism (a persistent state is not a trap), and (3) offer a programmatic path to clear
itself once its underlying condition resolves, for the case where the user never has to click
anything (`toast.retract(id)`, keyed off the id its emitter returns). A primitive that needs the same
"does this line disappear on its own?" axis should reach for this same shape (an explicit boolean/enum
field plus a programmatic-clear path) rather than a duration hack.

Persistence is also explicitly **not** a full substitute for a durable surface: a critical,
recovery-relevant failure should have an inline/page/dialog representation of its own (an
`errorState()` banner, a dialog, a field error) with a persistent toast supplementing it and never
replacing it; see `site/src/pages/announcements.astro`'s "Toasts and errors that stay" section (`#notification-policy`) for the
consumer-facing version of this guidance, and packages/view/DESIGN.md (`overlays/toast.ts`, `overlays/toaster-element.ts`)
for the full design rationale, including how the toast's own announcement avoids
double-speaking a paired durable surface.

---

## 5. One reactive-authoring path (ADR-0006)

Two ends of **one** spectrum (per the `defineView` POC verdict):

**Low-ceremony default: `defineView`** for a self-contained stateful unit. One file, one call, no lifecycle
wiring:

```ts
export const defineMemberPicker = (tag = 'app-member-picker') =>
  defineView({
    tag,
    state: () => ({ query: signal(''), open: signal(false) }),
    template: ({ query, open }) => html`
      ${input({ value: query(), onInput: (v) => query.set(v), placeholder: 'Filter members…' })}
      ${open() ? renderResults(query()) : nothing}
    `,
  });
```

**Eject path**: the explicit `element + mount* + el.configuration` split for a surface that needs auditing.
Same `signal`/`html`/`render`/`effect` primitives, so a view authored low-ceremony can be rewritten as the
audited split with **no paradigm switch**. Floating behavior stays on-grammar: `tooltip`, `menu`,
`combobox` all anchor through one `AnchorController` (single `@floating-ui/dom` import site), and CSS
Anchor Positioning can replace the engine inside that controller.

**Worked example:** [`one_spectrum_tutorial.md`](./one_spectrum_tutorial.md) walks one real component
(a filterable member picker, close kin to the `defineMemberPicker` sketch above) through all three stages
(`defineView` → `defineView` + a real `RovingTabindexController` → the eject), with inter-stage diffs and an
honest-cost table, every sample extracted from a typechecked, unit-tested example package.

> **Controllers on `defineView`:** generated elements are `ReactiveControllerHost`s and accept external
> inputs through `props`/`properties`. `AnchorController` attaches to any host (`hostDisconnected` releases
> the subscription) **and** works standalone (`host: null`) for the plain behavioral floating elements that
> are not themselves hosts. See §5b for the floating primitives.

---

## 5b. Floating primitives: one positioning engine (D6)

Every primitive that floats over the page (popover, tooltip, menu, combobox) anchors its floating
element through **one owned controller**, `AnchorController` (`packages/view/src/anchor-controller.ts`),
which is the **single import site** for `@floating-ui/dom` in the whole codebase. No primitive imports
floating-ui directly: the type surface (`Placement`) is re-exported from `@statebloom/view` too. When CSS
Anchor Positioning ships across the browser matrix, the swap happens inside that one file and no
primitive changes (decision D6). The alternatives are worse: an owned mini-engine is months of edge cases
for no differentiation, and anchor-positioning-first means broken popovers for Firefox users of a
correctness-pitched library.

`AnchorController` is a `ReactiveController` (ADR-0006): attach it to a host and `hostDisconnected`
releases the scroll/resize subscription automatically; or use it standalone (`host: null`) from a plain
behavioral element and drive `start()`/`stop()` yourself. It gives every floating primitive collision-aware
anchoring: `flip` (move to the opposite side on viewport overflow), `shift` (slide along the cross-axis
to stay visible), a height limit (an element taller than the space beside its anchor scrolls), and
`autoUpdate` (reposition on scroll/resize).

The shipped primitives (all headless-first, styled by the consumer off the §4 `data-*` seams). The
Tag column is each primitive's StateBloom **default** (`*_DEFAULT_TAG`, ADR-0006 §2). An application
registers each under that same `sb-*` tag (ADR-0012: `sb-*` for library elements, `app-*` only for
the application's own), e.g. `defineTooltip('sb-tooltip')`; the public component gallery presents the
same defaults:

| Primitive | Tag           | Pattern (WAI-ARIA APG)        | State seams                                                 |
| --------- | ------------- | ----------------------------- | ----------------------------------------------------------- |
| Popover   | `sb-popover`  | non-modal disclosure          | `data-state="open\|closed"` on content                      |
| Tooltip   | `sb-tooltip`  | Tooltip (hover **and** focus) | `data-state`; `[data-placement]` for arrow styling          |
| Menu      | `sb-menu`     | Menu Button (roving menuitem) | `data-state`; `data-highlighted` on the active item         |
| Combobox  | `sb-combobox` | Combobox, list autocomplete   | `data-state`; `data-highlighted`/`data-selected` on options |

The tooltip is deliberately keyboard-reachable (shows on focus, not just hover) so shortcut hints work
without a mouse. The combobox keeps focus in the input and tracks the active option with
`aria-activedescendant` (not roving tabindex), which is what lets the user keep typing to filter.

**Tooltip hover/dismiss contract (WCAG 2.2 SC 1.4.13 Hoverable).** SC 1.4.13 requires that
"if pointer hover can trigger the additional content, then the pointer can be moved over the
additional content without the additional content disappearing." `TooltipElement` satisfies this by
listening for `pointerenter`/`pointerleave` on **both** the trigger and the content:
leaving either one schedules a close after a short, named grace period
(`HOVER_CLOSE_GRACE_MS` in `tooltip-element.ts`, 200ms) rather than closing immediately, so the
pointer has time to cross the `AnchorController`'s 6px anchor gap onto the content; re-entering either
element cancels the pending close.

SC 1.4.13 also requires that the content stays visible until "the hover or focus trigger is removed,
the user dismisses it, or its information is no longer valid" (Persistent). So focus and hover each
keep the tooltip open: a pointer passing over a focused trigger does not close it, and a `blur` while
the pointer is over the trigger or the content does not either. It closes once neither holds. A
`blur` with no pointer on it closes at once, with no grace period, because there is no spatial gap
for a keyboard user to traverse, and `Escape` always closes at once. The tooltip still never receives
or traps focus; only visibility is affected.

---

## 5c. Motion: one animation engine

Every spring, gesture, and enter/exit transition in the owned view layer runs through **one owned
controller**, `AnimationController` (`packages/view/src/animation-controller.ts`), which is the
**single import site** for **Motion One** (the framework-agnostic `motion` package) in the whole
codebase: the same discipline §5b's `AnchorController` applies to `@floating-ui/dom`. No primitive or
view imports `motion` directly; the Motion One type surface it
needs (`DOMKeyframesDefinition`, `AnimationOptions`) is re-exported from `@statebloom/view` too. Swap the
engine (WAAPI directly, a different library) inside that one file and no consumer changes.

`AnimationController` is a `ReactiveController` (ADR-0006): attach it to a host and `hostDisconnected`
cancels every in-flight animation and removes every gesture binding automatically; or use it
standalone (`host: null`) and drive `stop()` yourself. The **`AnimatePresence`-equivalent** is built on
it rather than beside it: play the exit animation through the controller and remove the element from
the DOM **only after** its `finished` promise resolves (the ordering Framer's `<AnimatePresence>` gives
you). Because the exit goes through `AnimationController`, the single-import-site invariant holds and
the exit inherits the reduced-motion behavior below for free.

**Reduced motion** is honored once, at the engine seam: every animation funnels
through one guard that short-circuits to an already-resolved "finished" handle when the OS-level
`prefers-reduced-motion` is set (the same global policy the CSS applies), or when the environment has no
WAAPI (`Element.animate`), which is also what lets the controller run under jsdom/happy-dom in unit tests.
Under reduce, an exit still _removes_ its element; it just does so without a visible transition. The
controller's **default timing consumes the motion tokens** rather than inventing a competing scale:
`MOTION_DURATION_FAST/BASE/SLOW` and `MOTION_EASE_STANDARD` are the seconds/bezier twins of
`--transition-duration-fast/base/slow` and `--ease-standard` (@statebloom/view can't read the app's
CSS custom properties at runtime, so the values are duplicated deliberately, with the CSS remaining
the source of truth for hand-written CSS; `packages/ui/tokens.node.test.ts` fails when they disagree).

The honest map: coming from Framer Motion:

| Framer Motion                           | StateBloom via `AnimationController`                                     | Maps?                   |
| --------------------------------------- | ------------------------------------------------------------------------ | ----------------------- |
| `animate(el, keyframes, transition)`    | `controller.animate(el, keyframes, transition?)`                         | ✅ yes                  |
| spring transitions                      | `controller.spring(el, keyframes, config?)` / `{ type: 'spring' }`       | ✅ yes                  |
| `whileHover` / `whileTap` gestures      | `controller.hover(el, fn)` / `controller.press(el, fn)` (auto-torn-down) | ✅ yes                  |
| `<AnimatePresence>` exit-before-unmount | `AnimatePresenceController.enter(el)` / `exit(el)`                       | ✅ yes (capability)     |
| `<motion.div layout>` (declarative)     | none                                                                     | ❌ no authoring surface |
| shared-element / layout morphs          | hand-written FLIP on WAAPI (§ virtual-list reorder)                      | ↔ platform              |
| fine WAAPI playback control             | reach for WAAPI directly at the boundary                                 | ↔ platform              |

The _capability_ (springs, gestures, orchestrated enter/exit) is reachable; the declarative
`<motion.div layout>` **authoring surface** is not: that is inherent to not being React. A layout
morph is a FLIP written against WAAPI at the call site: the virtual list's re-rank slides each moved
row host from its old slot to its new one with `Element.animate()`. Do not reach for
`document.startViewTransition()` for a morph inside an interactive surface: while a transition runs,
its `::view-transition` overlay takes every click on the page, and the named elements are not
hit-testable, so input during the morph is lost. This is the same reorientation honesty as the
rest of §9: nothing here is drop-in.

### Animating an overlay's exit: `OverlayConfiguration.beforeClose`

Anything built on `OverlayElement` (which is **every modal in the app**; dialog, alertDialog, drawer,
command palette, conflict overlay, task detail) needs a dedicated hook for an exit animation, and the reason
is worth knowing before you reach for `AnimatePresenceController` on a modal. `dialog.close()` drops the `open`
attribute, and the surface's display utilities are deliberately `[open]`-gated to avoid a specificity fight
with the UA's `dialog { display: none }` rule, so the instant the dialog closes it is `display: none`. Every
dismissal path (Escape, backdrop, close button) would run that synchronously, before `overlay-close`
dispatches and before `onClose()` fires, leaving **no paint window** in which an exit animation could be seen.

The seam is **`OverlayConfiguration.beforeClose?: () => Promise<void> | void`**: an optional async hook
`handleClose()` awaits before closing. Three properties to preserve if you touch it:

- **Opt-in, and the no-hook path stays fully synchronous.** The branch in `handleClose()` is explicit
  rather than an unconditional `await`, so an overlay that sets no hook closes on the same tick as the
  dismissal. Making the method unconditionally `async` would inject a microtask between the dismissal and
  `dialog.close()` for every dependent in the app. Both `overlay-element.a11y.test.ts` and
  `drawer.a11y.test.ts` pin this with a "same synchronous tick" test that queues a microtask before the
  dismissal and asserts it has not run.
- **The hook is opaque, and that is a layering requirement.** `@statebloom/view`
  sits _below_ `@statebloom/ui`, so a placement-aware exit animation cannot live in the overlay shell. The
  element awaits a promise and knows nothing about motion; `drawer()` owns its keyframes and its slide
  in its own layer. Do not move an animation import down into `overlays/`.
- **Under reduced motion the close is immediate.** The hook's promise is already resolved, so the
  node still leaves the DOM with no visible slide.

**The one exception to the one-engine rule: `drawer()` slides with native WAAPI.** Its enter and exit are
each a single `transform` tween, run with `Element.animate()` in `packages/ui/src/drawer.ts`'s `slide()`,
bypassing `AnimationController`. The controller is exported only from `@statebloom/view`'s root barrel
and imports `motion`, so a page without a bundler (an import map, a CDN) that imported `@statebloom/ui`
fetched the whole `motion` graph for that one tween (issue #92). `slide()` keeps the engine's contract:
it is timed by the same motion tokens (`MOTION_DURATION_BASE`, `MOTION_EASE_STANDARD`, exported from
`@statebloom/view/view`), and it honours reduced motion the same way, running nothing and resolving at
once under `prefers-reduced-motion: reduce` or where `Element.animate` is missing. No `@statebloom/ui`
module imports `motion` (`packages/ui/src/module-graph.node.test.ts`); a new ui animation follows the drawer
or makes the case for reaching the controller through a narrower entry.

Note that `drawer()` runs its exit through its own `slide()` rather than
`AnimatePresenceController.exit()`, even though this is the AnimatePresence-shaped half. `exit()` removes
_the element it animates_; here the animated node is the `<dialog>` **inside** the overlay while the node
that must leave is the overlay **host**, whose removal the caller's `onClose` already owns. The §5c
ordering still holds exactly (animation completes, then the dialog closes, then the node leaves) it is
just orchestrated by `OverlayElement` instead of by that controller.

### Rejected: `@starting-style` / `transition-behavior: allow-discrete` for overlay exit

CSS's own answer to "animate a `display: none`/top-layer transition", `@starting-style` (Baseline
`newly` since 2024-08-06) plus `transition-behavior: allow-discrete`, is not used in place of the
`beforeClose` mechanism above. It is precisely the "hand-rolled CSS transition" this section's opening
paragraph forbids: a CSS `@media (prefers-reduced-motion: reduce) { transition: none }` rule per component
would re-decide reduced-motion handling at each call site, which is the anti-pattern the one-engine rule
exists to prevent, and it would add a second timing/easing scale alongside `AnimationController`'s motion
tokens. The question only reopens if `AnimationController`'s own internals are reconsidered (using
`@starting-style` as an alternative to WAAPI _inside_ the one owned engine, preserving the centralized
reduced-motion guard), which is a larger decision than a per-component swap.

---

## 5d. Compound primitives: native compound parts (ADR-0010)

A **compound** primitive is one the consumer builds from several coordinated sub-elements (a trigger,
a content popover, a set of items) that must share state and coordinate keyboard/focus/positioning
across their boundaries (Select, Dialog-with-parts, Tabs-with-parts, Accordion). These do **not** use
the one-`configuration`-setter shape of §5b's `combobox`; they use **native compound parts** (the full
decision, rationale, and rejected alternatives (slots-only and `asChild`) are in
[ADR-0010](../adrs/0010-compound-parts.md)). The reference implementation is the headless **Select**
(`packages/view/src/overlays/select.ts`); the other compounds copy its shape.

**The authored shape** (prefix-neutral `statebloom-*` in StateBloom docs; `sb-*` in-app):

```html
<sb-select value="b">
  <sb-select-trigger>Choose…</sb-select-trigger>
  <sb-select-content>
    <sb-select-item value="a">Alpha</sb-select-item>
    <sb-select-item value="b">Beta</sb-select-item>
  </sb-select-content>
</sb-select>
```

**How a Root provides state.** The Root creates ONE `ContextProvider` (`context.ts`) over a
`createContext` key and hands descendants a single **stable handle object** carrying the compound's
state **and** the callbacks parts invoke to drive it (`select`, `setOpen`, `highlight`, `registerItem`,
…). The reactive fields on that handle are **signals** (`ReadonlySignal`), because
the handle is stable, the provider never re-notifies (no fan-out churn, no re-entrancy when a part
registers during connect), and each part subscribes to exactly the state it renders.

**How a part consumes it.** Each part attaches a `ContextConsumer` (or `consume()`), grabs the stable
handle once on connect, does its one-time wiring (register with the Root, set static `role`/`aria`),
then re-syncs inside its **own** `effect()` reading the handle's signals. When the part connects before
its Root provides (the part's tag was defined first), the handle arrives later, from a microtask once
the Root connects, so the one-time wiring must not assume it runs inside `connectedCallback`. A part
owns only its own DOM; it never reaches into a sibling and never mutates Root state directly: the
handle is the only seam.

**Who owns keyboard/focus.** The **Root** owns both. It runs the WAI-ARIA APG interaction model
(events bubble up from the focused part) and picks ONE active-item model, **documented per primitive**:
roving tabindex (`RovingTabindexController`, focus moves to the active item) OR `aria-activedescendant`
(focus stays put). Select follows `combobox`'s precedent: `aria-activedescendant`, focus stays on the
trigger. Positioning is the Root's `AnchorController` (§5b), started/stopped as the popover opens.

**The `data-*` state contract (§4 / ADR-0008).** Each part exposes its state as `data-*` for the
consumer to style: bare-presence booleans (`data-selected`, `data-highlighted`, `data-disabled` on an
item) and the valued `data-state="open|closed"` (on trigger/content). `aria-*` is emitted alongside for
assistive tech; `data-*` is the styling seam. No primitive-owned look.

**The disabled contract.** `data-disabled` is a _styling hook only_; assistive technology and
axe-core both read `aria-disabled`, so every role-based compound part MUST emit **both**. The part sets
`aria-disabled` to the explicit string `"true"`/`"false"` (never removing the attribute) from its
**effective** disabled state; its own `disabled` attribute OR any enclosing item's OR the Root's, so a
re-enabled part has an unambiguous state rather than an absent one. `RadioElement`, `ToggleElement` (both
its standalone and grouped sync paths), and `AccordionTriggerElement` are the reference implementations.

Two consequences worth knowing before you style or test one:

- **Consumers must not signal disabled with opacity alone.** Fading text toward the background has no
  readability floor. Prefer swapping to a muted text token (`text-text-muted`) plus a non-color signal
  such as `cursor-not-allowed`. WCAG 2.2 SC 1.4.3 _exempts_ "inactive user interface components" from any
  contrast minimum, so this is a deliberate design floor (StateBloom targets **≥3:1**) that WCAG does not
  require; state it that way in review so the intent survives.
- **A green axe run on a disabled control proves nothing about its contrast.** axe-core's
  `color-contrast` rule skips any element carrying `aria-disabled="true"` (and inherits it from
  ancestors), so emitting the attribute hides any contrast failure on that node from axe.
  The readability floor needs its own deterministic assertion against _rendered_ computed colors.
  This repository has no such check: `pnpm check:gallery` runs axe, which skips these nodes, and
  no other browser check measures disabled text.

Whether a disabled part stays keyboard-reachable is a **separate** decision from exposing
`aria-disabled`. There are two rules, one for each kind of widget:

- **Popup lists** (select, combobox, command, menu, context menu, menubar): a disabled item **can be
  highlighted by keyboard and cannot be activated** (APG, _Focusability of disabled controls_). Arrow,
  Home and End keys and type-ahead in an open list land on it; type-ahead that would select, on a
  closed single select, matches enabled items only. A key that leaves the list (Tab) still closes it.
- **Tabs, radios, toggles and accordion**: disabled parts are **not** tab-reachable and are
  **skipped** (never landed on) by arrow/Home/End navigation, rather than made reachable-but-inert or
  made a traversal-halting dead end.

`sb-tabs` (`packages/ui/src/tabs.ts`) is the reference for the second rule: arrow, Home, and
End all compute the next/first/last _enabled_ tab, bounded by the tab count so an all-disabled list
returns no target instead of looping. `RadioElement`/`ToggleElement`/`AccordionTriggerElement` drop a
disabled part to `tabindex="-1"` and out of arrow navigation, and additionally emit `aria-disabled`
(the discoverable-but-inert style APG's _Developing a Keyboard Interface_ practice describes; the Tabs
pattern says nothing about disabled tabs); `sb-tabs` relies on the native `disabled` attribute.
`TabsConfiguration.orientation` (`'horizontal'` default / `'vertical'`) selects the arrow-key pair, and
`tabs.ts`'s `#onKeydown` holds the single orientation → key-name mapping, which inverts horizontal
Left/Right in a right-to-left document (§5j).

**Prefix-neutral tags + registration.** Part tags resolve through `tag('select-trigger')` →
`sb-select-trigger`, and every part registers through the guarded, idempotent `defineElement`, never a bare
`customElements.define`, never a droppable module side-effect. A compound registers
a **family** of tags, so its registrar takes a prefix: `defineSelect(prefix?)` defines
`<prefix>-select`/`-trigger`/`-content`/`-item` together: the compound analog of `defineCombobox`.

**No StateBloom primitive registers a tag at module load.** Every one exports a `*_DEFAULT_TAG` naming
its `statebloom-*` default plus a caller-invoked `defineX(tag)` (or `defineX(prefix)` for a compound
family), and the **consumer** chooses the tag. Neither package therefore needs per-file `sideEffects`
entries to protect registrations from tree-shaking.

Why this matters beyond tidiness: custom-element registration is **global per document and
permanent**. A library that claims a tag at import time denies its consumer any way to avoid a name
collision, run two versions side by side, or namespace the element into their own app, and the
claimed name cannot be tree-shaken away. Which prefix it hardcodes is irrelevant; hardcoding _at all_
is the coupling.

The app-side binding for each primitive lives in exactly one place, and that module is the app's
single import point for it, so a bare `import '../ui/tabs'` registers the element: for example, a
`ui/<name>.ts` module for each `@statebloom/ui` primitive and a `register<Name>.ts` module for each
`@statebloom/view` overlay.
Note the consequence for the tag-map: because the app owns the tag choice, a `@customElement <tag>`
annotation for `lit-analyzer` belongs on an app-side interface in that shim, never on the
deliberately tag-agnostic element class in the package.

**A `@statebloom/ui` primitive that composes an already-registered `@statebloom/view` element must take
an explicit `tag`, never guess one.** `dialog()` (`packages/ui/src/dialog.ts`) is the worked
case: it composes `@statebloom/view`'s `OverlayElement` rather than reimplementing it, and defaults
to registering it under `OVERLAY_DEFAULT_TAG` (`sb-overlay`) if the caller passes no
`DialogOptions.tag`. The Custom Elements spec forbids binding one constructor to two tag names:
`customElements.define` throws `NotSupportedError` for it, so a host that already bound
`OverlayElement` to a non-default tag hits that collision the moment a
composing primitive defaults to a _different_ tag for the same underlying constructor. `defineElement`
(`packages/view/src/define-element.ts`) detects this direction; the same constructor already
registered under a different tag; via an internal side-table and turns it into the same
dev-throws/prod-warns collision message the same-name direction has (naming both tags and the
constructor), instead of letting the platform's raw `NotSupportedError` escape. That makes the crash
actionable; it does not tell a composing primitive which tag to use.

The two candidate contracts for the composing primitive itself:

1. **Require an explicit `tag`** (the contract this repo uses, and what `dialog.ts` does): the caller
   must know and pass the runtime element's already-bound tag when one exists.
   `DialogOptions.tag`'s JSDoc documents this explicitly as a MUST for a host that has already bound
   the constructor elsewhere.
2. **Auto-discover the existing tag** (`options.tag ?? getRegisteredTagFor(ctor) ?? DEFAULT_TAG`):
   mechanically possible because `defineElement`'s side-table tracks constructor → tag, but
   deliberately not built. Silently reusing a discovered tag can mask a genuine version-mismatch bug
   (two different builds of "the same" component landing on one page, which the side-table cannot
   distinguish from one intentional registration; see `define-element.ts`'s "Multi-instance / multi-version"
   note), and it trades a loud, actionable error for a surprise the next primitive author would have to
   debug from scratch.

So: **when composing a `@statebloom/view` element from `@statebloom/ui`, require the caller to pass the
tag explicitly whenever the underlying constructor might already be registered elsewhere** (document
it on the options type, as `DialogOptions.tag` does) rather than attempting to auto-discover it. A
primitive with a strong, specific reason to prefer auto-discovery makes and justifies that decision at
its own call site; it is not a default.

---

## 5e. Focus not obscured: scroll padding and toast footprint (WCAG 2.2 SC 2.4.11)

**WCAG 2.2 SC 2.4.11 Focus Not Obscured (Minimum), Level AA**: "When a user interface component
receives keyboard focus, the component is not entirely hidden due to author-created content." The
Understanding document names sticky headers/footers and toast notifications as the canonical
failure shapes; an application built on StateBloom typically has both: the toast stack
(`packages/view/src/overlays/toaster-element.ts`) and a mobile app-shell header
(`sticky top-0 z-sticky … md:hidden`). The Minimum level only requires that a focused control not be
**entirely** hidden: partial overlap is conforming.

Both occluders are compensated the same way: `scroll-padding-top` on the document scroller, so a
control brought into view by `Tab`/`scrollIntoView()` stops short of the chrome instead of sliding
under it. They differ in **when the reserve exists**, and that difference is the design decision:
the sticky header is always present below `md`, so its reserve is permanent; the toast stack is
transient, so its reserve exists only while a toast is mounted.

**Sticky chrome: one token drives both sides, so they cannot drift apart.** A `position: sticky`
element (like the mobile header) stays within normal document flow; a control brought into view by
`Tab` or `scrollIntoView()` can land flush with the top of the viewport and end up tucked underneath
it. The fix is `scroll-padding-top` on the document's scroll container (in a shell with no dedicated
`overflow-y` wrapper, the scroller is the root `<html>` element), sized to the sticky
header's height and scoped to the same breakpoint the header itself uses:

```css
/* the application's stylesheet, @theme :root */
--app-shell-mobile-header-height: 3.5rem;

/* the application's stylesheet, @layer base */
@media (max-width: 767px) {
  :root {
    scroll-padding-top: var(--app-shell-mobile-header-height);
  }
}
```

The header's own class list sets `min-h-[var(--app-shell-mobile-header-height)]` (the same custom
property, never an independently guessed pixel value) so the reserved scroll padding and the header's
actual rendered height are structurally tied together; changing the header's height means changing
one token, with no second number to reconcile. The `@media (max-width:
767px)` boundary mirrors Tailwind's `md:hidden` on the header (`md` defaults to `min-width: 48rem` =
768px); above that width the header does not render, and reserving scroll padding for it would
misalign scroll targets against phantom chrome.

This does **not** touch `createRouteTransition`'s post-navigation
`focus({ preventScroll: true })`: that call never scrolls (so a route-change focus move doesn't fight
scroll restoration), so `scroll-padding-top` has nothing to act on there: it only affects genuine
scroll-into-view moves (`Tab`, `scrollIntoView()`).

**Toast footprint.** The toast stack is `fixed`, anchored to the top inline end with exactly one
inline inset (`end-4 top-4`), and sized `w-[calc(100%-2rem)] max-w-sm` (a 384px cap), which keeps the
box inside the viewport at every width. Two tempting simplifications are wrong: `w-full` with a single
inline inset resolves `width: 100%` against the viewport, so below `max-w-sm` the box extends past the
opposite edge; and setting both inline insets (`inset-x-4`) over-constrains the box, so the browser
ignores the inline-end inset and the stack moves to the top inline start on wide viewports.

**A "no control is ever fully covered" claim does not hold for long.** It is a claim about the _set
of control shapes measured_, and that set grows every time a primitive is added. Small controls
(≤28px tall; an `input-group` action addon, a breadcrumb link, a `checkbox-card` checkbox, a
`resizable` handle) fit entirely inside the toast band at 320×400 when scrolled flush to the top,
because at that width the toast message wraps to two lines and the stack reaches y=82. A taller
control, such as a 32px `segmented-control` segment, stays partially visible, which conforms. Only a
mechanism keeps this true as primitives are added.

**The mechanism, and why it is gated rather than permanent.** The header's treatment cannot simply
be copied as an unconditional `scroll-padding-top` sized to the toast. The header is always there below
`md`, so reserving its height costs nothing that is not already spent; the toast exists for the few
seconds a notice is up, while its **container** is mounted globally and renders unconditionally
(an application appends `<sb-toaster>` to `<body>` once at boot; only the bubbles inside it are
conditional). A permanent reserve would trade a transient hazard for a permanent 112px dead band at
the top of every scroll-into-view, on every view, paid on every keyboard user's Tab-into-view.

`:has()` makes the reserve exist exactly when its cause does (Baseline widely available since
2023-12-19):

```css
/* the application's stylesheet, @layer base :root */
--toast-stack-footprint-height: 7rem; /* 112px */

/* the application's stylesheet, @layer base */
:root:has([role='region'] > [data-toast-type]) {
  scroll-padding-top: max(
    var(--app-shell-mobile-header-height),
    var(--toast-stack-footprint-height)
  );
}
```

Four properties of this rule are deliberate:

- **Live re-evaluation.** `:has()` is a real selector, re-matched as the subtree changes:
  `getComputedStyle(:root).scrollPaddingTop` at 320×400 reads `56px` with no toast, `112px` on the very
  next read after the click that pushes one (no waiting, no extra frame), and `56px` again after
  dismissal.
- **The rule uses `max()` and never the toast token alone.** `:root:has([attr] > [attr])` is specificity (0,3,0) against
  the header rule's `:root` (0,1,0), so it wins in any order, inside a media query or not. Without the
  `max()` a header taller than the toast footprint would be silently _under_-reserved for
  exactly as long as a toast is showing. One expression covers both occluders and cannot drift; the
  same property that makes the header's single shared token work.
- **Not width-scoped, unlike the header rule.** `md:hidden` means the header genuinely does not exist
  above 768px, so reserving for it there would be phantom chrome. The toast stack is `fixed` at the top
  inline end at _every_ width, so scoping this to narrow viewports would encode an "only phones are at
  risk" claim that is false.
- **The selector is structural.** `data-toast-type` is set unconditionally by
  `toaster-element.ts`'s `toastTemplate()` and appears nowhere else in the codebase; `[role='region'] >`
  anchors it to that element's own stack container. Deliberately **not** `[data-testid='toast']`;
  hanging production layout off a test affordance would make the fix evaporate the day those
  attributes are stripped from a production build.

**The reserve's value, and the precise limits of the claim.** A single toast's box is fixed layout plus
one variable: `top-4` (16px) + `border` (2px) + `py-3` (24px) + N × `text-sm` line-height (20px). So
one line = 62px, two = 82px (the 320×400 case, where the message wraps), three = 102px, four
= 122px. 7rem/112px covers two- and three-line messages, with the same headroom-not-guarantee posture
`--app-shell-mobile-header-height` carries. One shape still exceeds it and is **out of scope and
uncovered**: a single message wrapping to four or more lines (~50+ characters at 320px). Content long
enough to do that is a content-authoring problem scroll padding can't structurally fix, so it stays a
documented boundary rather than a chased number.

**Two or more toasts: capped.** A three-toast stack at 320×400 reaches
y=230, 57% of the viewport. Scroll padding is not an answer to that shape: reserving 230px on a 400px
viewport pushes scroll targets off the _bottom_ edge, which makes the occlusion sweeps pass vacuously
rather than pass (see the "vacuity trap" below). Industry practice caps rather than grows the reserve:
neither macOS's notification banners nor toast libraries like Sonner let a transient stack grow
unbounded on screen. `ToasterElement` (`packages/view/src/overlays/toaster-element.ts`) caps the stack:
at most one toast renders at a time (`this.toasts[0]`), and additional toasts wait in FIFO order, each
activating its timer/announcement only once it becomes the front toast, never while still queued. One
exception: a front toast that stays until dismissed (persistent, an `error`, or one with an action, unless it has
an explicit `duration`) never expires, so the first queued transient toast shows alongside it (at most one such
toast + one transient) rather than starving behind it. With `duration="off"` on the toaster a plain success
toast does not expire either, and still shows beside such a toast. This bounds the occludable
footprint by construction rather than by a larger guessed number. No browser check in this
repository fires toasts repeatedly and measures the rendered stack; `pnpm check:gallery` opens each
gallery toast once, scans it with axe and measures its targets.

**What to test, and the vacuity trap.** An application that adopts this rule needs three tests; the
third closes a real hole:

1. the two occlusion sweeps prove the **outcome**; no `FOCUS_TARGETS` entry is entirely covered,
   with the small controls above enrolled;
2. `the toast stack's footprint stays inside the reserved scroll padding` pins the **relationship** the
   outcome rests on; the stack's actual rendered bottom edge against the token, that the reserve
   _appears_ only with a toast up (a "simplification" to an unconditional rule fails here), and that it
   _disappears_ on dismissal;
3. the sweeps also fail on any target that produced **zero** sampled points. This is not
   defensive padding. The sweeps skip sampled points outside the viewport, and `fullyOccluded` requires
   `totalPoints > 0`, so inflating the reserve pushes targets off the bottom edge and reports "not
   occluded": i.e. **`scroll-padding-top` could make the SC 2.4.11 tests green by hiding the
   controls entirely.** With the token set to 40rem, every target reports `0/0 sampled points` and
   both sweeps pass. The zero-sample guard plus a cap of half the viewport height in test 2 close that
   off.

**Scope: this rule lives in the app's stylesheet and never in `@statebloom/view` beside the toaster**, even
though the toaster is what occludes. `scroll-padding-top` targets `:root`, and which element is the
scroll container is the embedding app's layout decision. A library reaching out to set scroll
padding on its consumer's root element would be overreach. **A StateBloom consumer adopting
`ToasterElement` therefore needs its own equivalent of this rule**: the primitive does not carry the
fix with it.

**Detecting occlusion with `elementFromPoint`.** Two rectangles overlapping on
paper (a rect-intersection test) prove nothing about what is actually painted on top: z-order, clipping, and paint order all
matter. `document.elementFromPoint(x, y)` asks the browser what it would actually hit-test at a
point, which is the strongest available signal of what is visually topmost, sampled across a grid of
points (the whole control rather than the center alone) so a partial-but-real occlusion isn't reported as total, and so a
one-pixel miss on the sampling grid isn't reported as total when almost none of the control is
visible.

One subtlety matters here: the toast stack's outer region container is deliberately `pointer-events:
none` (so the gaps between toast bubbles pass clicks through to page content beneath; see the
container's own header comment), which could make a **click**-based or
`pointer-events`-based occlusion check silently pass even when a toast visually covers a control,
because a real pointer event at a point inside the container-but-outside-any-bubble reports whatever
is beneath. `elementFromPoint` is not fooled by this: each element's own `pointer-events` value
governs whether _it_ is hit-testable, and a descendant can re-declare `auto` to override an inherited
`none`, which each rendered toast bubble does (`pointer-events-auto` in `toaster-element.ts`'s
`toastTemplate()`). A point landing on a real toast bubble resolves to that bubble; a point in the
transparent gap between bubbles resolves to whatever is visible there. This is what makes
`elementFromPoint` measure what SC 2.4.11 actually means: the component is visually hidden.

**Other page-global surfaces.** An application may add more chrome on either edge, such as a
sync-status indicator or a toolbar anchored to the bottom, or a notice band at the top. The same
pattern covers each one. Give each surface a token for its offset and one for its footprint, derive
any surface's offset from the surfaces it stacks above, so two never occupy the same band, and gate
every `scroll-padding-*` contribution with `:has()` on a structural attribute that the surface sets on
its own root only while it is painted. A surface that is `position: fixed` is out of flow, so it gets
no permanent reserve. This repository has no rendered check of such surfaces; they belong to the
application.

---

## 5f. Overlay containment at small viewport heights

The modal overlay (`packages/view/src/overlays/overlay-element.ts`, `<sb-overlay>` /
`sb-overlay`) caps the `<dialog>`'s own height and moves scrolling into a dedicated internal
region, rather than letting the dialog grow past the viewport or scrolling the whole surface
(header included) as one block. The full rationale lives in the module's own header comment, beside
its entry in the docs site's API reference; this section is the pointer other §5\* entries already
establish for finding it.

**Height containment is unconditional and viewport-shape-agnostic.** The constraint is HEIGHT, so the
cap must not be keyed off a width breakpoint such as Tailwind's `sm` (a viewport that is short but
narrower than 640px would get no cap at all). The dialog sets `max-height` through the CSSOM
(`style.setProperty`, never a `style` attribute, which a strict `style-src` CSP blocks; not utility
classes, which cannot express the composed value) to `100dvh` minus a fixed margin and
`env(safe-area-inset-*, 0px)`. There is no `100vh` fallback: `dvh` is Baseline `widely`, so ADR-0011
adopts it directly, and a `vh` declaration beside an `env()` value would not act as a fallback
anyway, since both are valid at parse time.

**Scrolling is a dedicated region of the dialog.** The dialog is a fixed-max-height column
(`header` pinned via `shrink-0`, then `[data-overlay-content]` as the one `flex-1 min-h-0
overflow-y-auto` scroll surface); the title and close control never scroll out of reach, only the
body does. The exception is a header so long, or a viewport so short, that the content region would
get less than 96px: the dialog then has `data-overlay-stacked` and scrolls as a whole. The content region also carries `tabindex="0"` so it is keyboard-scrollable even when it
has no focusable descendants of its own (the SCR29 "make the scrolling container itself a tab stop"
technique); this is picked up automatically by the `FOCUSABLE` selector and the Tab-wrap boundary,
which both re-derive their focusable set live rather than caching it.

**The close control is `h-8 w-8` (32×32 CSS px)**: above the WCAG 2.2 SC 2.5.8 24×24 minimum, with
a hover background so the larger target is visually legible too, not just present in the box model.

**A specificity trap worth flagging for anyone touching this template**: `flex`/`flex-col` on
the `<dialog>` are gated behind Tailwind's `open:` variant (`open:flex open:flex-col`, i.e.
`&[open]`) and never applied unconditionally. Chromium's UA stylesheet hides an unopened `<dialog>` via a
plain `dialog { display: none; }` type-selector rule; a bare `.flex` class outranks that on
specificity (one class beats one type selector) and would keep the dialog laid out, and thus
visible/hit-testable, even after `dialog.close()` removes the `open` attribute. Scoping the display
utilities to `[open]` avoids the fight entirely: while closed, no author rule sets `display`, so the
UA's own `dialog`/`dialog[open]` pair governs.

---

## 5g. Skip-to-content: bypass blocks (WCAG 2.2 SC 2.4.1)

`packages/view/src/skip-link.ts`'s `skipLink(options): HTMLAnchorElement` is the Bypass Blocks
primitive. The module's own header comment holds the rationale, beside its entry in the docs site's
API reference; this section is the pointer.

**Why a skip link even though the app has landmarks.** WCAG 2.2 SC 2.4.1 lists ARIA landmarks as a
_sufficient_ technique on their own, and an app shell that renders `<main id="main-content">` lets a
screen-reader user jump straight to it via landmark navigation.
What landmarks do **not** help is a **sighted keyboard user**: they have no landmark-navigation UI
and would otherwise Tab through the entire sidebar/nav chrome on every page before reaching content.
A visible-on-focus "Skip to content" link is the near-universal bypass mechanism for exactly that
population.

**Shape: a raw-DOM factory.** Every other stateless StateBloom
primitive in `packages/ui` (`button`, `card`, …) is a template function because its consumers
render lit-html trees. `skipLink()` instead returns a plain `HTMLAnchorElement`; matching
`announcer.ts`'s shape, because its typical consumer, an app shell, is often hand-built raw DOM with
no lit-html `render()` pass. A bare element composes
into either world; a `TemplateResult` would force every raw-DOM consumer to stand up a `render()`
call just to get one node.

**Visually hidden until focused**, built on `visuallyHiddenClass({ focusable: true })` (the
`sr-only`/`focus:not-sr-only` mechanics live there), with `fixed` positioning and `z-toast` layered
on top so the revealed link overlays the page instead of pushing sticky chrome down a row. Its
visible-focused state carries the same `focus-visible:ring-focus focus-visible:ring-focus-ring
focus-visible:ring-offset-2 focus-visible:ring-offset-surface` utilities every other StateBloom control
uses (button/checkbox/switch/date-picker), so a focused skip link reads as the same kind of control as
the rest of the system.

**The landmark requirement (binding on every consumer).** `skipLink()` does not make its target
focusable: `href="#id"` scrolls to the target, but most browsers do not move _focus_ there unless
the element carries `tabindex="-1"` (or is otherwise natively focusable). Every host MUST
give its landmark a **permanent** `tabindex="-1"`; permanent, unlike the transient inject-on-focus/
strip-on-blur approach `@statebloom/router`'s `createRouteTransition` uses for its _own_ per-navigation
focus target (`transition.ts`'s `focusTransiently`). That helper's transience protects an arbitrary
per-route heading that does not always need to be focusable; a landmark that is this primitive's
permanent target has no such "only sometimes" case, so a plain, permanent attribute is the simpler,
more honest choice: set it on the landmark element when the shell builds it.

**Placement is the host's job.** `skipLink()` builds the link and its
activation behavior only; the caller is responsible for inserting the returned node as the first
tabbable element in the document: append it as the literal first child of the shell wrapper, before
the sidebar, before the mobile header, before anything else the shell builds.

**No conflict with the router's route-change focus target.** Activating the link only ever changes
`location.hash` via a synchronous `Element.focus()` call: it never calls
`RouterNavigator.navigate()`. `createHistoryNavigator` subscribes to `popstate` only, never
`hashchange`, so the app's router loop never re-evaluates from this click; and even a navigator
that did treat a fragment change as an emitted location would still hit
`createRouteTransition.apply()`'s dedupe (pathname only by default: a hash-only change is
`skipped: 'hash-only'` and never moves focus). An application proves this end to end with a test
against its own router + `createRouteTransition` composition.

---

## 5h. Text-bearing control sizing: SC 1.4.12 Text Spacing

WCAG 2.2 SC 1.4.12 (Level AA) requires no loss of content or functionality when a user overrides
line-height to 1.5×, paragraph spacing to 2×, letter-spacing to 0.12em, and word-spacing to 0.16em.
StateBloom sizes several controls with a Tailwind height utility around `text-sm`/`text-xs` content;
the policy for which utility to use is:

- **A fixed `h-*` is correct when the sized element cannot wrap.** A native `<input>`/`<select>`
  never wraps its own value; overflow scrolls horizontally inside the control, the platform's
  ordinary single-line text-field behavior and no WCAG clipping failure. `form-associated-element.ts`'s
  `formClasses.input`/`.select`, `input.ts`'s `inputBase`, and `combobox.ts`'s `inputBase` all keep a
  fixed `h-10` for exactly this reason (see each file's own comment at the class string).
- **A `min-h-*` floor is correct when the sized element is a real text-flow container that CAN
  wrap**: a `<button>`, `<span>`, or `<div>` whose child is plain text.
  `date-picker.ts`'s trigger `triggerBase` is the example: under the four SC 1.4.12 overrides at
  narrow widths, the range trigger's "Jun 20, 2026 – Jun 26, 2026" label wraps to a second line, and a
  fixed `h-10` would cut it off (`scrollHeight: 40` vs. `clientHeight: 38` in the conformance suite
  below). `min-h-10` keeps the same 40px height in the common single-line case while letting the
  button grow instead of clipping.
- **A target-size floor and a text-spacing floor are not in tension: convert `h-*` to
  `min-h-*`/`w-*` to `min-w-*` together.** `min-*` still guarantees the same pixel floor a target-size
  requirement needs (it never shrinks below it), while additionally allowing growth if wider
  letter-/word-spacing ever needs more room. `date-picker.ts`'s day-cell `dayBase` (`h-8 w-8` → `min-h-8
  min-w-8`) is the worked example: the cell IS text-bearing (a day number), so it isn't the
  decorative/icon-only exemption below, but converting it to a floor costs nothing and forward-guards
  the 24px target-size floor at the same time.
- **Purely decorative or icon-only fixed dimensions are out of scope, and should say so at the call
  site.** A dimension sized around a single icon glyph or a lone non-whitespace character (no run of
  characters that could ever wrap) has nothing for a text-spacing override to act on: `date-picker.ts`'s
  month-nav chevrons (`navButtonBase`, icon-only) and `overlay-element.ts`'s dialog close button
  (`h-8 w-8`, a bare "✕" glyph, the target-size floor) are both documented this way at their
  definitions rather than converted.

**Browser check**: `pnpm check:gallery`'s text-spacing pass injects the four overrides with
`page.addStyleTag` on the whole gallery page at 1280 by 900 CSS px and compares every text run with
the same page before the overrides. It fails on text that a `hidden` or `clip` overflow now cuts
off, or that now overlaps another element's text. A cell of a virtual list or table keeps one line in
a row of fixed height and ends it in an ellipsis, so text cut at the end of such a cell is not
reported; text cut above or below, or by an ellipsis anywhere else, is. It runs at one viewport width, and does not
re-measure target size under the overrides.

### Deliberate truncation: `line-clamp-*` / `truncate`

**The question this settles.** A `line-clamp-1` row description is _already_ elided before the user
touches their spacing settings, so is the extra elision the 1.5× line-height override causes a
SC 1.4.12 failure? A `scrollHeight > clientHeight` measurement cannot tell deliberate truncation
apart from accidental clipping, both look identical to the conformance suite above.

**It is not a judgment call: the WG answered it.** `Understanding SC 1.4.12`, section
[Use of ellipses](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html):

> A common convention if text exceeds its space is to replace truncated text with an ellipsis.
> **Where ellipses appear as a result of modifying text style properties, the page can still meet
> the Text Spacing requirements, so long as the content is still available.** For example:
>
> - a mechanism is provided to reveal the truncated text on the page (for instance, the text appears
>   on focus or on activation)
> - where the ellipsis is part of a section of content which includes a link, the truncated text is
>   revealed on the linked page
>
> **Where text is not truncated but it is when text is spaced, if there is no mechanism to show the
> truncated text, it fails this success criterion.**

So neither simple reading is right on its own. "It's an intentional affordance, therefore fine"
is too permissive; "any override-induced truncation fails" is too strict. The rule is **conditional,
and the condition is per-call-site**: clamping conforms _iff the full text is reachable_. `F104` does
not contradict this; it only covers clipping caused _by_ the override with no affordance at all,
and is silent on truncation.

**Therefore the policy, in preference order:**

1. **Prefer deleting the clamp.** If the clamped text is a fixed literal, an i18n string, or a
   closed enum, it cannot truncate at any spacing and the clamp buys nothing; conformance by
   elimination is stronger than an exemption, because it needs no mechanism to stay true. For
   example, a clamp on `experiments.hypothesisRecorded`, a fixed placeholder label (**not** the
   hypothesis text it stands in for), buys nothing.
2. **Otherwise, prefer letting the text wrap.** For a name in a dashboard widget or a narrow flex
   column, dropping `truncate` for `break-words` costs a second line in the rare long case and
   removes the obligation entirely.
3. **Only then, clamp and mark it.** A surviving clamp MUST carry `data-text-clamp` naming the
   mechanism that reveals the full text: see below.

**The `data-text-clamp` marker.** A blanket "exempt anything with `-webkit-line-clamp`" rule would make
the tooling blind to the half of the SC that decides conformance, leaving the reveal-mechanism
obligation as unchecked prose. Instead the exemption is
**opt-in and must name its mechanism**, so an author cannot take it without answering the question:

| Value         | Meaning                                                                                                     | Understanding-doc bullet            |
| ------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `linked-view` | The clamped text sits in a section containing a link/control that navigates to a view rendering it in full. | "revealed on the linked page"       |
| `edit-dialog` | Activating a control in the same row opens a dialog containing the full text in a field.                    | "appears on focus or on activation" |

```html
<p class="text-sm text-text-muted line-clamp-1" data-text-clamp="edit-dialog">
  ${discipline.description}
</p>
```

**A marker is a claim, and the claim must be true for keyboard and AT users too.** A row that reaches
its full view only through a bare `<li>` + `@click` (no `role`, no `tabindex`, no key handler) cannot
carry `linked-view`: that would certify a mechanism a keyboard user cannot reach, converting a Text
Spacing question into a silently blessed SC 2.1.1 failure. **If the only route to the full text is
mouse-only, the marker is not available to you**: make the control real first, or fall back to rule
1 or 2.

`title="…"` is **not** an acceptable mechanism: it is unreachable by keyboard, absent on touch, and
already discouraged by WCAG. Do not reach for it to buy a marker.

**The virtualized grid is the one case where the marker goes on a CONTAINER, and is derived rather
than authored.** A `[data-vlist]` grid clips for a structural reason no CSS change can remove:
the grid's stylesheet gives its cells `overflow: hidden` over content-independent `--vlist-cols` tracks, and
column alignment requires both, each row is its own grid, so only a content-independent track aligns
columns across rows, and only `overflow: hidden` keeps a row inside the fixed `rowHeight` box the
`translateY` positioning assumes. Under the 1.4.12 overrides that clips **horizontally** (wider glyph
advance than the track) and **vertically** (`line-height: 1.5` outgrowing the fixed row). The
alternatives listed below either break column alignment or leave the vertical half untouched. Two
consequences for authors:

- **Mark the container.** The clipped nodes are the pooled `.cell`s the primitive owns
  and recycles, so there is no authored element to mark. Both enforcement paths below read the
  marker with `closest()`, so a container marker covers every cell under it.
- **The reveal is row activation, and the marker is derived from it.**
  `mountProjectionGrid` writes `data-text-clamp="linked-view"` **if and only if** an `onActivate` is
  wired, and removes it on dispose. Do not hand-place the attribute on a grid. Derived, the claim
  cannot drift away from the mechanism, and a grid with no activation path stays visibly unmarked,
  which is a real, reportable failure rather than a quietly blessed one. The three `attention` grids
  (`mountProjectDashboard`, `mountProjectCheckpoints`, `mountPortfolioView`) have no activation path
  and are deliberately left unmarked.

Options that do not work, and why. Under the four canonical overrides, a status cell reading
`blocked` reports `clientWidth: 41` against `scrollWidth: 73`:

- **`min-content` floor on the tracks**: breaks column alignment. Each row is its own grid, so
  a content floor resolves per row and the columns stop lining up.
- **A shared measured width pushed to every row from JS**: preserves alignment, but it is a
  measure/write pass over a virtualized list on every spacing change: a large mechanism protecting a
  case the reveal already covers, and it still does nothing for the vertical half.
- **`overflow-x: auto` per cell**: a scrollbar per cell across every column of every visible row,
  and again nothing for the vertical half. Scroll _is_ an accepted reveal under the SC; this is
  simply its least usable form.
- **A `title` attribute as the reveal**: not reachable by keyboard or by touch, so it is not a
  reveal mechanism at all.

`--vlist-cols`, `grid-template-columns` and the cells' `overflow: hidden` are therefore load-bearing
for column alignment and stay exactly as they are.

**Enforcement in this repository is partial.** `pnpm check:gallery`'s text-spacing pass compares each
gallery text run with and without the SC 1.4.12 overrides, so a clamp that was already in place
before the overrides is not reported and one that the overrides cause is. Nothing here reads the
`[data-text-clamp]` marker, and there is no check of a host app's templates for a `line-clamp-*` or
`truncate` utility without one.

---

## 5i. ErrorState recovery actions, and when to use which failure surface

`errorState()` (`packages/ui/src/errorState.ts`) takes an optional typed `action`/`secondaryAction`
pair so a recoverable failure is not automatically a dead end. This section answers the two
questions that recur every time a failure path is added: does this belong in `errorState()` at all,
and if so, does it need an action.

**When to reach for `errorState()` versus the other three failure surfaces:**

- **`errorState()`**: a **durable, inline** representation of a failure that blocks or degrades the
  content it replaces: a view body that failed to load (`layout: 'page'`) or a strip above other,
  still-usable content (`layout: 'banner'`, e.g. `LoginElement`'s failed-auth banner above its still-
  interactive form). It is durable in the sense that it stays on screen for as long as the underlying
  condition is true; there is no auto-dismiss, and it is the right home for a **recovery action**:
  the failure and the fix live in the same place, so "retry" or "go back" reads as an obvious next
  step rather than a disconnected control somewhere else on the page.
- **A field error** (`input`/`select`/`form-associated-element.ts`'s `formClasses.error` +
  `field()`): a failure **scoped to one input's value**, e.g. "Enter a valid email." It is
  validation feedback on a piece of user-entered data and never a load/operation failure; it has no
  independent recovery action of its own beyond the user correcting the field: `errorState()` would
  be the wrong scale (it replaces a whole region or adds a banner).
- **A toast** (`overlays/toast.ts`, `toast.error()`/`toast.critical()`): a **transient,
  supplementary** notice that accompanies a durable surface. §4b above ("Notification
  persistence is explicit") requires a critical, recovery-relevant failure to have an
  inline/page/dialog representation of its own (an `errorState()` banner, a dialog, a field error)
  with a persistent toast supplementing it. A toast can announce the same failure a
  paired `errorState()` already shows (the announcer's de-dupe window prevents double-speaking it;
  see `overlays/toaster-element.ts`), but the toast itself is not where a retry action belongs: it
  expires or is dismissed independently of the underlying condition (a success toast on a timer, an error
  toast or `toast.critical()` by the user),
  so an action button on it would either disappear before it's used or outlive the failure it acted
  on.
- **A page-level failure with no durable region to inline into** (e.g. the whole route failed to
  resolve, not just one view's data), still expressed as `errorState({ layout: 'page' })`, mounted
  in place of the route's content; there is no separate fourth primitive for this case; it is the same
  primitive at the same `page` layout, just with nothing else on the page around it.

**The two typed actions, and why they use structured fields.** `action` is the sole
primary (rendered `button({ variant: 'primary', tone: 'neutral' })`, e.g. Retry) and
`secondaryAction` is the sole secondary (rendered `variant: 'outline'`, e.g. "Go back"/alternative
navigation); two NAMED fields, never an array, so the maximum count (one of each) and the visual/
keyboard hierarchy (primary before secondary) are enforced by the type at every call site.
This deliberately diverges from `emptyState`'s `action`
(`./emptyState.ts`), which stays an arbitrary `TemplateResult` slot: an empty state's single CTA has
no pending/duplicate-activation contract to enforce, so a raw slot costs nothing there. `errorState`'s
actions do carry that contract (below), which is exactly the case a typed object earns its keep.

**Pending retry.** `errorState()` is a stateless template function (§3); it holds no state of
its own, so `ErrorStateAction.pending` is caller-owned: thread your own retry-in-flight signal back in
on every render, the same controlled idiom `slider`/`date-picker` use. `pending` passes
straight through to `button()`'s `loading` treatment: `aria-busy`/`aria-disabled`, **not** the native
`disabled` attribute, per the disabled contract in §5d; a control that should stay perceivable and
keep its place in tab order while busy uses `aria-disabled`; native `disabled` is reserved for controls
that should actually eject from the a11y tree and tab order. `button()`'s own loading guard blocks its
`@click` binding while pending to prevent duplicate activation without a debounce. The pending
spinner overlay is `aria-hidden` and the original label text stays in the DOM (only visually hidden),
so a `pending` transition never blanks the error message and never re-announces the container's
`role="alert"` live region (ARIA's `aria-relevant` default of `"additions text"` excludes attribute
changes, and the spinner addition is itself `aria-hidden` and therefore ARIA-irrelevant): see
packages/ui/DESIGN.md, "errorState.ts", for the full walkthrough. This is also why an action's `label` must stay
constant across the `pending` transition rather than switching to "Retrying…" text: a genuine text
change inside `role="alert"` **is** relevant by default and would re-speak the whole region.

**Gallery**: `examples/gallery/src/sections/error-state.ts` renders the error state for
`pnpm check:gallery`.

---

## 5j. Writing direction: the RTL posture

**The posture, stated plainly: StateBloom supports right-to-left writing direction.** A consumer sets `dir`
once, normally on `<html>`, and StateBloom's layout mirrors and its direction-sensitive keyboard handling
inverts. There is no `dir` prop, no `rtl` configuration flag, and no per-primitive opt-in; that is the
intended configuration model.

### Why this is a positioning decision, not just a CSS one

StateBloom is published as a general-purpose OSS runtime for desktop-class local-first web apps. The host app
itself ships only left-to-right locales, so nothing in the product forces the question. But "no stated
position" is the worst of the three available answers: an adopter cannot tell whether RTL works, is
intended to work, or is unsupported, and the count of physical directional utilities grows silently.
Choosing **supported** is a small, bounded cost and gives a durable invariant that new primitives are
written against.

Adjacent to Tier A **SC 1.3.2 Meaningful Sequence** for content whose order carries meaning, and to
mature design-system convention generally; treated as **S2** for a published library.

### The rules

1. **Layout uses logical CSS properties.** `ms-*`/`me-*`, `ps-*`/`pe-*`, `start-*`/`end-*`,
   `border-s-*`/`border-e-*`, `text-start`/`text-end`, `rounded-s-*`/`rounded-e-*`. Flexbox and grid
   already follow the writing mode, so `justify-end`, `items-start`, and grid column order are
   direction-correct as written and are **not** physical utilities.
2. **A physical utility is allowed only as a justified exception, and the justification lives in the
   code**, next to the utility, naming why the thing is direction-_independent_ or why mirroring is
   handled elsewhere. Keep that explanation in place, where the next person editing the line will
   read it; documentation and PR descriptions alone are insufficient.
3. **Never set both inline insets on a box with a `max-width`.** A `start`+`end` pair plus a width cap
   over-constrains the box, and CSS resolves that by dropping the inline-END inset; silently
   relocating it to the opposite side (the toast stack, for example, would land at
   `left:16 right:400` on a 1280px viewport). One inline inset plus an explicit width.
4. **Only the INLINE axis is direction-sensitive.** `ArrowLeft`/`ArrowRight` invert under `dir=rtl`;
   `ArrowUp`/`ArrowDown` never do, because `direction` mirrors the inline axis and vertical arrows run
   along the block axis. `Home`/`End` never invert either; they mean first/last in **reading order**,
   which `dir` has already mirrored visually. Inverting the vertical pair is a bug, and the RTL unit
   tests assert it does not happen.
5. **Read direction from computed style.**
   `@statebloom/view`'s `resolveTextDirection(element)` is the single resolver. `dir` **inherits**, so a
   control inside `<html dir="rtl">` has no `dir` of its own; an attribute read on the control reports
   LTR for the common real-world setup. Computed style also catches a direction set purely in CSS and
   resolves `dir="auto"`. (`text-direction.ts` keeps a `closest('[dir]')` walk as a documented
   _fallback_ only, because jsdom does not model inherited `direction`; without it every jsdom
   direction test would silently resolve to LTR and be unable to fail.)
6. **New primitives conform by default.** A physical directional utility in a new primitive is a review
   finding, and rule 2's in-place justification is how it gets resolved.
7. **A direction-dependent utility keys on `dir` ancestors, never on `:dir()` or Tailwind's
   `rtl:`/`ltr:` variants.** Write
   `[[dir=rtl]_&:not([dir=rtl]_[dir=ltr]_*)]:<utility>`, which compiles to
   `[dir=rtl] .x:not([dir=rtl] [dir=ltr] *)`: right-to-left, and not inside a `dir="ltr"` island of
   it. `:dir(rtl)` does not survive a build: a CSS minifier targeting a browser without it (Vite's
   default names Chrome 111) rewrites it into a list of `:lang()` selectors, so a page with
   `dir="rtl"` and `lang="en"` mirrors nothing. Tailwind's `rtl:` has a `[dir=rtl] *` arm that
   matches every descendant of an RTL element, including everything inside an island, where the
   logical properties, flexbox and `resolveTextDirection` (rule 5) have all gone back to LTR; there
   the slider's thumb sits 16px (its own width) off its value. The attribute selectors also outrank
   an unvarianted base utility, so a pairing such as `-translate-x-1/2` with the RTL
   `translate-x-1/2` does not depend on stylesheet order. **Limits:** the selector reads only
   `dir="rtl"` and `dir="ltr"`, two levels deep. A direction from `dir="auto"` or the CSS
   `direction` property, and `rtl` inside `ltr` inside `rtl`, do not mirror, although rule 5's
   resolver sees them. `dir` is how a consumer sets direction under this posture. `:dir()` and
   `rtl:`/`ltr:` do not belong in a class string in `packages/*/src`.

### Per-component audit of direction-sensitive keyboard handling

Every component in `packages/ui/src` + `packages/view/src` with arrow-key handling, and how it handles
direction. Every direction-sensitive component in both packages is inverted and tested.

| Component                                                                             | Direction-sensitive?                                                                  | Outcome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ui/tabs.ts`                                                                          | Yes; horizontal tablist arrows                                                        | **Inverted.** `ArrowLeft` = next under RTL; vertical untouched. The orientation→key mapping lives in one site.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `runtime/radio-group.ts`                                                              | Yes; APG radiogroup accepts `ArrowRight`/`ArrowDown` as "next"                        | **Inverted, horizontal member only.** Vertical pair and `Space` unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `runtime/toggle-group.ts`                                                             | Yes; APG toolbar, same pair shape                                                     | **Inverted, horizontal member only.** Vertical pair and `Home`/`End` unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `ui/slider.ts`                                                                        | Yes; a horizontal slider's `ArrowRight` increases the _visible_ position              | **Inverted, as a unit.** Its geometry is a three-part coupled system: the inline inset is the logical `inset-inline-start: N%` (so the markup is direction-agnostic; identical `innerHTML` in both directions), the pointer math measures from `rect.right` under RTL (`clientX` is a physical coordinate CSS cannot mirror), and `ArrowRight`/`ArrowLeft` invert while `ArrowUp`/`ArrowDown`/`PageUp`/`PageDown`/`Home`/`End` do not. Both keydown switches (single AND range) invert.                                                                                                     |
| `ui/date-picker.ts`                                                                   | Yes; day-grid `ArrowLeft`/`ArrowRight`                                                | **Inverted, as a unit.** The `<table role="grid">` mirrors for free, so `ArrowLeft`/`ArrowRight` invert; `ArrowUp`/`ArrowDown` (weeks), `Home`/`End` (reading order), `PageUp`/`PageDown` (months) and the typed-entry field's `Alt+ArrowDown` combobox-open affordance do not. The month-nav chevrons always render `ArrowLeft` (previous) and `ArrowRight` (next) as directional icon entries, which mirror under RTL (see [Directional icons](#directional-icons)). Do not also swap the glyph names under RTL: a swapped directional glyph is mirrored twice.                           |
| `runtime/accordion.ts`                                                                | No                                                                                    | `ArrowDown`/`ArrowUp`/`Home`/`End` only: block axis. No change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `runtime/virtual-list.ts`, `runtime/table.ts`                                         | Yes; `ArrowLeft`/`ArrowRight` between cells and between sortable headers              | **Inverted, horizontal pair only.** `Home`/`End` (reading order) and the block axis unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `runtime/roving-tabindex-controller.ts`                                               | No                                                                                    | `ArrowDown`/`ArrowUp` only (listbox). No change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `runtime/overlays/menu-element.ts`, `overlays/context-menu-element.ts`                | Yes; submenu open/close                                                               | **Inverted, submenu keys and side.** As in the menubar (the shared `overlays/menu-tree.ts`): `ArrowLeft` opens a submenu and `ArrowRight` steps out, resolved per keystroke, and the submenu opens on the left (`'left-start'`). `ArrowUp`/`ArrowDown`/`Home`/`End` are untouched.                                                                                                                                                                                                                                                                                                          |
| `runtime/overlays/menubar-element.ts`                                                 | Yes; top-level roving tabindex, lateral traversal while open, AND submenu open/close  | **Inverted, all three.** `ArrowLeft`/`ArrowRight` swap which top item is "next", swap the direction of the open-vs-closed lateral hop between top-level menus, and swap which physical arrow opens vs. closes a submenu, all resolved from `resolveTextDirection(this)` per keystroke, never cached. `ArrowUp`/`ArrowDown`/`Home`/`End` are untouched (block axis / reading order). A submenu's floating placement also swaps physical side (`'right-start'` ltr / `'left-start'` rtl); see the file's own module header for why floating-ui's RTL auto-mirroring does not cover this case. |
| `runtime/resizable.ts`                                                                | Yes; a VERTICAL separator's `ArrowLeft`/`ArrowRight`, and the pointer→percentage math | **Inverted, both halves.** Under RTL the primary pane renders on the visual right, so `ArrowLeft` GROWS it and `ArrowRight` shrinks it; the drag reads a physical `clientX`, so the pane is measured inward from `rect.right` instead of outward from `rect.left`: the same CSS-can't-fix-this half `ui/slider.ts` documents above. A HORIZONTAL separator's `ArrowUp`/`ArrowDown` and both orientations' `Home`/`End` never invert. Direction is resolved from `resolveTextDirection(this)` per keystroke and per pointer event, never cached.                                             |
| `runtime/overlays/select.ts`, `overlays/combobox.ts`, `overlays/list-active-index.ts` | No                                                                                    | `ArrowDown`/`ArrowUp`/`Home`/`End` only: vertical listboxes. No change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ui/pagination.ts`, `ui/button.ts`                                                    | No                                                                                    | No arrow-key handling (`ArrowRight` appears only as an icon name / a doc example). No change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### Directional utilities: converted, and deliberately kept physical

| Site                                                      | Outcome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime/overlays/toaster-element.ts`: `right-4`          | **→ `end-4`.** Notifications sit at the inline end, mirroring to visually-left under RTL. Exactly one inline inset (rule 3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `runtime/skip-link.ts`: `focus:left-2`                    | **→ `focus:start-2`.** A skip link is the first thing in reading order, so it belongs at the inline start.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ui/switch.ts`: track                                     | **An RTL `-scale-x-100`, paired with `[direction:ltr]` (rule 7).** One inline-axis flip on the track mirrors the whole control and carries the thumb's travel with it, but only if the track does not also mirror on its own. The track is an `inline-flex`, and per rule 1 above flexbox already follows the writing mode, so under `dir=rtl` it places its single child at the inline end; combined with the scale flip, the two mirrors compose and throw the thumb outside the track (the "on" thumb's right edge lands 22px LEFT of the track's left edge). `[direction:ltr]` pins the thumb's static origin to the physical left in both directions, so the scale flip is the only mirror. **This is the trap rule 1 sets for anyone reaching for a `scaleX(-1)` mirror: "flexbox is direction-correct as written" and "I will mirror this box myself" are each true alone and wrong together**, and rule 7 is the same trap one level up: the two halves must also agree on WHICH direction they read. |
| `ui/switch.ts`; thumb `translate-x-*`                     | **Kept physical.** CSS has no logical `translate`, and an `inset-inline-start` animation would give up `transition-transform`'s compositor-only path. Mirrored once on the parent instead; a per-utility RTL `translate-x-*` would contend with `group-data-[state=on]:translate-x-*` (at equal specificity under `rtl:`, whose `:where()` has none, leaving stylesheet order to decide). Physical, but not LITERAL: the travel is `translate-x-5`, not `translate-x-[20px]`. A physical utility still has to be denominated in whatever its container is denominated in, or the density rescale moves one and not the other; the spacing-derived `w-11` track shrinks 20% under `compact` while a px travel does not, which leaves the thumb 3.81px outside it.                                                                                                                                                                                                                                              |
| `ui/checkbox.ts`: `border-b-2 border-r-2` (+ `rotate-45`) | **Kept physical.** These borders are not layout; they _are_ the checkmark glyph, and a checkmark is a direction-neutral symbol. `border-e-2` would mirror the tick into a backwards stroke.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ui/slider.ts`; thumb/mark/mark-label `-translate-x-1/2`  | **Paired with an RTL `translate-x-1/2` (rule 7).** These centre a box on its `inset-inline-start`, and CSS has no logical `translate`, so the sign flip is explicit. Nothing else sets `translate-x` on these three boxes, and the RTL rule's attribute selectors outrank the base `.-translate-x-1\/2` outright, so it wins under `dir=rtl` and is inert otherwise, whatever the stylesheet order. `switch.ts`'s thumb cannot take the same pairing, because there a `group-data-[state=on]:translate-x-*` is also in play. A logical `-ms-*` negative margin would work for the fixed-size thumb and mark but not for the intrinsic-width mark label; percentage margins resolve against the containing block; centring needs the box's own width. `-translate-y-1/2` on the mark stays unpaired: the block axis is not mirrored.                                                                                                                                                                           |
| `runtime/icon.ts`: `directional: true` catalog entries    | **`origin-center` and an RTL `-scale-x-100` on a `<g>` inside the icon.** Only for entries registered `{ fragment, directional: true }`; a bare-fragment entry renders with no mirror group. Keyed on `dir` ancestors (rule 7), NOT `rtl:`, whose `[dir=rtl] *` arm also matches inside a `dir="ltr"` island of an RTL page. See [Directional icons](#directional-icons).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

### Directional icons

`@statebloom/view`'s `registerIcons` accepts, besides a bare `svg` fragment, an entry
`{ fragment, directional: true }` for a glyph that points along the inline axis. `icon()` renders such an
entry with a `data-icon-directional` attribute on the root `<svg>` (a styling hook a consumer may also
target) and wraps the fragment in a `<g>` that mirrors horizontally about the viewBox centre wherever
the `<g>` is right-to-left (rule 7). Nothing at the call site changes. An application's registry marks glyphs
such as `ArrowLeft`, `ArrowRight` and `ChevronRight`; `ChevronDown` and `ArrowUpCircle` run along the
block axis and are not marked (rule 4).

**Why CSS, and not paired glyphs.** An entry naming its RTL counterpart needs the direction at render
time, and `icon()` is a template function that never sees an element, so it cannot follow rule 5. Every
call site would have to resolve direction and pass it in; the per-call-site rediscovery this exists to
remove, and the chosen glyph goes stale on a live `dir` change until something re-renders. A selector is
resolved by the browser per element: it follows `<html dir>`, any ancestor's `dir`, a nested
`dir="ltr"` island and a live change, with no script.

**The `scaleX(-1)` objection.** A common objection to a CSS mirror is that "a mirrored arrow is not the
correct opposite one". That holds for a glyph whose opposite is
drawn differently, or that carries something a mirror must not reverse (text, digits, a clock, a
checkmark, a logo). It does not hold for this catalog's arrows and chevrons: lucide draws each pair as
reflections of each other across the vertical centre line, and a round cap or round join is itself
mirror-symmetric, so the mirrored `ArrowLeft` has exactly `ArrowRight`'s geometry (no rendered test in
this repository measures that; it follows from lucide's drawings). The CSS route therefore has a strict requirement: **mark an entry `directional` only when its horizontal mirror is exactly the glyph a
right-to-left reader expects.** Anything else stays a bare fragment, and a call site that needs a
different glyph under RTL swaps names. Forced colors repaint strokes and leave transforms alone, so the
mirror needs no forced-colors handling.

**Why the mirror belongs on an inner `<g>`.** The `<svg>` carries the caller's `class` escape hatch, and
a `scale-*`, `transform` or `animate-*` utility there would overwrite a mirror on the same element. On
the `<g>`, the mirror sits in the glyph's own coordinate space and composes under whatever the caller
does to the box. The consequence: a caller's own rotation stays physical, so a directional chevron
rotated ±90° points the wrong way vertically under RTL. A disclosure chevron swaps
`ChevronRight`/`ChevronDown` by name (as `AuditLogViewElement` does) instead of rotating.

**Limits.** The mirror has rule 7's limits: a page that sets RTL only through `dir="auto"` or the CSS
`direction` property does not mirror these icons, and the posture above tells consumers to set `dir`. A
host whose catalog registers a glyph as a bare fragment gets it unmirrored, and that includes
`@statebloom/ui`'s date-picker chevrons: `ArrowLeft`/`ArrowRight` must be registered `directional`.

### How it is proven

- **Unit**: `view/src/text-direction.test.ts` (the resolver, including the inherited-`dir` case and
  an LTR island inside an RTL document), `ui/src/tabs.rtl.test.ts`,
  `view/src/compound-rtl.a11y.test.ts`, `ui/src/slider.rtl.test.ts`,
  `ui/src/date-picker.rtl.test.ts`, `view/src/overlays/menubar-element.rtl.test.ts` (the
  three-way inversion the table row above describes, each paired with an explicit "the block axis did
  NOT invert" assertion; a suite that only asserted the inversion would pass even if every key had
  been inverted), and `view/src/resizable.rtl.test.ts` (the same discipline applied to a
  splitter: the vertical separator's inverted arrows AND the mirrored pointer math, each paired with a
  horizontal-separator counterpart asserting the block axis produces the identical result under both
  directions). For directional icons, `view/src/icon.test.ts` pins the markup contract (a
  bare-fragment entry with no mirror group, a directional one carrying the hook and the RTL
  mirror group) and the host app pins which catalog entries are
  marked.
- **Rendered**: `pnpm check:gallery`'s `rtl` check loads the gallery at `?theme=light&dir=rtl` in
  Chromium, Firefox and WebKit and measures geometry with `getBoundingClientRect` ("does this
  mirror?" has an exact answer that a pixel baseline would only approximate). At 320 CSS px
  the page does not scroll horizontally, no demo is wider than its frame and open overlays, submenus
  included, stay on screen; the focused skip link is on screen; each switch thumb is inside
  its track with "on" left of "off", and right of it inside a `dir="ltr"` island; the toast stack is
  at the inline end; and directional icons are mirrored, the date picker's in its open calendar.
  It does not render tab arrow direction, slider or calendar geometry, resizable panes or the side a
  submenu opens on: for those, only the unit tests above hold.

---

## 5k. Form-primitive nesting: who owns the draft, and which layer composes

A form-associated primitive (`InputElement`, `TextareaElement`) can nest inside a form-associated
**composer** (`DeclarativeFormElement`, or any `FormAssociatedElement` subclass with its own `draft`).
Both sides derive from `FormAssociatedElement`, so both have an `ElementInternals`, a draft, a validity
map, and a render loop. Left unspecified, they fight. This section is the nesting contract.

### Rule 1: the composer lives in `@statebloom/ui`, never the reverse

`@statebloom/ui` depends on `@statebloom/view`; never the reverse. This is stated in
`packages/ui/package.json` vs `packages/view/package.json`, and in prose flagged as load-bearing
(`packages/view/src/visually-hidden.ts`, `packages/view/src/text-direction.ts`). §5d's explicit-`tag`
contract fixes the direction for elements: **a `@statebloom/ui` primitive composes an
already-registered `@statebloom/view` element, taking an explicit `tag`**: `packages/ui/src/dialog.ts`
composing `OverlayElement` is the worked case.

A schema-driven form is a _composer of primitives_, the same category as `dialog()`. So:

- **`FormAssociatedElement` stays in `@statebloom/view/forms`.** It is infrastructure; draft→commit
  semantics, `ElementInternals`, per-field issue reconciliation, with no primitive of its own.
- **A composer that renders `@statebloom/ui` primitives lives in `@statebloom/ui`.**
  `DeclarativeFormElement` is in `packages/ui/src/forms/declarative-form-element.ts`, exported from
  `@statebloom/ui/forms`, and its `kind: 'input'` / `kind: 'textarea'` branches render `InputElement` /
  `TextareaElement` under Rules 2–4.
- **Do NOT resolve this with an injected renderer.** Every `configure*`/`set*` seam in
  `@statebloom/view` injects host-app **policy** (`configureDefaultFormMessages`,
  `configureDefaultOverlayMessages`, `configureTagPrefix`) or **observability**
  (`setMountHostProfilerHook`, `setDefineViewInstrumentationHook`, `setDefineViewHotReloadHook`,
  `setBudgetMode`). None injects a component. A `configureDeclarativeInputRenderer` would be a new
  category that routes a `@statebloom/ui` element into `@statebloom/view` at runtime; the dependency
  edge the layering rule forbids, merely deferred to call time, and invisible to the module graph that
  is supposed to enforce it.
- **The composer takes the nested tags.** It cannot render literal `sb-input`/`sb-textarea` tags. The
  Custom Elements spec forbids one constructor under two tag names and `defineElement` fails loud on
  it, so a host that has already bound `InputElement`/`TextareaElement` to non-default tags would throw
  at boot. `defineDeclarativeForm(tag, options)` therefore takes `inputTag`/`textareaTag`, exactly as
  `dialog()` takes `options.tag` (the host app binds the `sb-input`/`sb-textarea` defaults). The composer
  creates the nested elements with `document.createElement` and hands lit the node, since a dynamic tag
  NAME is not expressible in a lit template without `lit-html/directives/static.js`.

If a shared _convention_ (not an element) is needed by both layers, it moves **down** into
`@statebloom/view` (the `visuallyHiddenClass` precedent) never injected upward.

### Rule 2: the composer owns the draft; the primitive is a controlled renderer

The nested primitive does **not** participate in the outer form on its own behalf. The composer keeps
its single authoritative `draft`, and the primitive receives value + state as configuration and
reports edits back through `onInput`. Concretely, the composer passes `invalid`, `value`, `disabled`,
and the presentational metadata; the primitive never becomes a second source of truth.

The base class requires this ownership model. `FormAssociatedElement.configurationIdentity()` defaults to `undefined` ("always the same entity") so after the first assignment every `.configuration =` **keeps** the
existing draft. That default is deliberate and documented as load-bearing for _content-shaped_
primitives, naming `input`/`textarea` explicitly: a caller re-rendering for an unrelated reason must
not clobber the user's in-progress typing. The consequence for nesting is that a nested primitive's
draft is **not** re-derivable from a pushed configuration, so the composer cannot use configuration as
a write channel for value. Two obligations follow:

- **Every draft replacement must be propagated explicitly.** There are three paths: a reset, a
  re-baseline that changes a field, and a restored form state (`formStateRestoreCallback`). Each one
  replaces the composer's draft without touching the primitive's. `DeclarativeFormElement` marks its
  nested primitives for a rebuild from the new draft on all three: `resetDraft()`, the re-baseline in
  `configurationChanged`, and `restoreDraft` (only when the restored state yields a draft; an ignored
  state marks nothing). Without the restore mark the inputs show stale text while the form submits
  the restored values. The reset case in detail:
- **Reset must be propagated explicitly.** `FormAssociatedElement.resetDraft()` (and
  `formResetCallback`) rebuilds only the composer's own draft. A nested primitive holds a stale value
  until the composer calls the primitive's public `resetDraft()` too: an uncontrolled configuration
  re-pushed with the freshly reset value keeps the primitive's draft, so there is no implicit path.
  `DeclarativeFormElement` keeps an instance map of its mounted nested primitives, and its
  `resetDraft()` iterates it.
- **Do not "fix" this by overriding `configurationIdentity` on the primitive.** That would restore
  configuration-as-write-channel at the cost of discarding typed input on every unrelated re-render;
  the exact regression the default exists to prevent, and one the live
  `DeclarativeFormConfiguration` call sites would hit immediately (they push refreshed catalogs onto
  open, half-filled forms on every store tick).
  - **`controlled: true` is not a loophole.** `InputElement` overrides `configurationIdentity()`, but
    only to honour an explicit `controlled: true` on the configuration; every configuration that omits
    the flag still returns the base's `undefined` sentinel, so the default above holds. `controlled` is
    for a caller whose value has an external source of truth (a URL-derived search box). A composer
    must **not** use it to make configuration a write channel for a nested primitive's value; the
    every-tick re-push is precisely the traffic that would then clobber a half-filled form.
    `DeclarativeFormElement` does not use it; explicit reset propagation is the supported path.
    The inner native `<input name="…">` remains a light-DOM descendant of the composer's `<form>`, so it
    is still matched by the base's `querySelectorAll('[name]')` reconciliation pass
    (`form-associated-element.ts`) exactly as a hand-rolled `<input>` is. That is what makes the
    controlled-renderer model work at all, and it is why `name` must keep reaching the inner control.

### Rule 3: one announcer, and the composer owns `aria-describedby`

The composer's per-field error slot wins; the primitive's does not render.

- `InputElement` renders its `errorMessage` into a `<p role="alert">` (`packages/ui/src/input.ts`).
  `DeclarativeFormElement.fieldErrorTemplate` deliberately renders a **plain** `<p>` with no role and
  no `aria-live` (`declarative-form-element.ts`), because the form-level `validationSummary()` is
  already the single live region (the one-announcer rule). **Passing `errorMessage` into a nested
  primitive therefore introduces a second announcer and is prohibited.** Pass `invalid` only: it
  drives `aria-invalid`, the `data-invalid` styling seam, and the border treatment, which is the whole
  visual/assistive signal the primitive legitimately owns.
- The composer's `fieldErrorId` merge policy stays authoritative. Note the ordering hazard it
  creates: the base writes `aria-invalid`/`aria-describedby` imperatively on the matched control and
  _then_ the caller re-renders (`handleSubmit` → `applyValidationIssues` → `requestRender`;
  `onFocusOut` → `refreshTouchedValidation` → `requestRender`). A nested primitive that re-renders
  those same attributes from its own configuration will **wipe** the imperatively-written values. So a
  primitive used as a controlled renderer must either be given the same `aria-describedby` the base
  would write, or the base's write must be the only writer. Whichever is chosen, it must be chosen;
  the failure mode is silent and only shows up in assistive tech.
- **The nested primitive's own validation sweep.** The nested primitive is itself a
  `FormAssociatedElement`, so its inherited `clearValidation()` sweeps `[aria-invalid="true"]`
  **inside its own host**: which is the very native control the composer's base is managing, and it
  runs on the primitive's `updateDraft()`, i.e. BEFORE the `onInput` callback reaches the composer. It
  therefore strips the `aria-invalid="true"` marker the composer's base keys its describedby walk-back
  off, stranding a `declarative-form-<seq>-<field>-error` token pointing at a slot the same re-render
  removes: a dangling idref, visible only in assistive tech. `DeclarativeFormElement.updateDraft()`
  overrides to restore that marker for every still-invalid field before delegating to `super`, handing
  the base the DOM state it wrote and expects to find. **Any composer nesting a form-associated
  primitive inherits this hazard**: it is a property of two `FormAssociatedElement`s sharing one native
  control, including other pairs of elements.

### Rule 4: `id` is internal; `testId` and `name` are the contract

`InputElement` refuses a caller-chosen `id` by design (`packages/ui/src/input.ts`): a
pinned caller id becomes a duplicate-id defect the moment the same configuration renders twice.
A composer must therefore not depend on the control's id. `DeclarativeFormElement`'s
`declarative-form-control-{seq}-{name}` control id of a select or number field
(`declarative-form-element.ts`) is _not_ part of any external contract and may change; its
**error-slot** id (`fieldErrorId`, `declarative-form-{seq}-{field}-error`) is, because the base's
describedby merge policy names it. `{seq}` is a number allocated once per form instance, so two forms
with the same field names never share an id, and the `control` word before the number keeps a control
id from ever equalling an error-slot id (a field named `x-error` cannot take field `x`'s error id).
The form-level summary id follows the same rule (`form-validation-error-{seq}`, read from
`validationSummaryId`). A name with whitespace or special characters is percent-encoded into one
`aria-describedby` token. Anything that anchors focus by control id moves
to the primitive's `focus()`, which delegates to the inner native input.

`data-testid` and `name` are the stable external hooks and must survive any migration verbatim; they
land on the inner native control in both the hand-rolled and the primitive-rendered shape, so a
correct migration changes neither.

### Status

The contract is settled and `DeclarativeFormElement` implements it. Hand-rolled `<textarea>` call sites
in the app that do not use the textarea primitive follow the same rules when they move onto it.

---

## 5l. Density exemption: when a primitive may sit out the density axis

**Decision: the `switch` is exempt from the density axis. It renders at `comfortable` dimensions under
`:root[data-density='compact']` too. It is the only exempt primitive, and the criterion below is
written so that exemption stays rare and checkable.**

### The problem this settles

The density axis re-points one token (`--spacing`: `0.25rem` → `0.2rem`). Tailwind v4 emits every
spacing-derived utility as `calc(var(--spacing) * N)`, so the whole UI rescales 0.8× from one
declaration: that is the axis's entire elegance. Controls sized at or near 24px carry floors so they
do not fall through WCAG 2.2 SC 2.5.8 at compact.

The switch is the case where flooring is not enough. Its `h-6` is **exactly** 24px at comfortable;
the SC 2.5.8 minimum, deliberately chosen to match native-toggle proportions. A
`min-h-[24px]` floor holds the block axis, and the result is a control distorted rather than
densified:

|                | comfortable | compact, block floor only | compact, exempt |
| -------------- | ----------- | ------------------------- | --------------- |
| track          | 44 × 24     | **35.19 × 24**            | 44 × 24         |
| aspect         | 1.83:1      | **1.47:1**                | 1.83:1          |
| thumb          | 20 × 20     | **16 × 16**               | 20 × 20         |
| vertical gap   | 2px         | **4px**                   | 2px             |
| "on" clearance | 1px         | **0.59px**                | 1px             |

A stubby pill with a proportionally small thumb, no longer concentric: 2.5× more breathing room
vertically than horizontally. The uneven gaps make the control look incorrectly rendered.

### The criterion

A primitive may be exempt from the density axis when **both** hold:

1. **Zero headroom.** Its comfortable size sits _on_ a specification-fixed floor, not merely near
   one, so compact cannot shrink it at all, only violate it. "Specification-fixed" means a constant
   set outside this design system (SC 2.5.8's 24 CSS px), never a size we chose and like.
2. **Indivisible silhouette.** Flooring that one axis leaves the control internally incoherent, so a
   second, third, … dimension would have to be floored too. When the answer to "how many
   floors?" is "all of them", say _exempt_ once instead of arriving there by accumulation.

Both criteria are required. Criterion 1 alone would admit anything that touches a floor; criterion 2 alone
would admit any control someone thinks looks better big.

**It is expected to admit very few primitives; the switch is the only one.** The controls that come closest
and are deliberately _not_ exempt:

- `button` at `md` (`px-4 py-2 text-sm`): measured 36px comfortable, **32.78px** compact. Nowhere
  near the floor. Fails criterion 1; the block floor it already carries is belt-and-braces.
- the `h-7 w-7` icon-only shells: 22.4px at compact, so these genuinely do reach the floor. But a
  square shell stays coherent when both of its axes are floored at the same constant, so it fails
  criterion 2 and `TARGET_SIZE_MIN_CLASS` is a complete answer. This is the discriminator: reaching
  a floor is necessary, needing _every_ dimension floored is what makes it an exemption.
- `input` (`h-10`, 40px → 32px) and `table` cells: pure padding/height rescale. The axis working.
- `checkbox`'s indicator box (`h-5 w-5`, 20px → 16px); under 24px at _both_ densities, so this is a
  target-size question at either density: the
  registered pointer target is the surrounding `checkbox-card` `<label>`
  (`pnpm check:gallery`'s target-size pass counts a control's `<label>` as its target; the plain
  checkbox's 20px label row passes under SC 2.5.8's spacing exception, recorded in
  `scripts/gallery-check-exceptions.json`).

### The mechanism: one re-pin, never a stack of floors

An exempt primitive re-pins `--spacing` on the outermost element that owns its geometry:

```ts
// packages/ui/src/switch.ts
const DENSITY_EXEMPT_CLASS = '[--spacing:0.25rem]';
```

Custom properties inherit, and every dimension of the control is `calc(var(--spacing) * N)`, so this
one declaration restores the track (`h-6`, `w-11`), the thumb (`h-5 w-5`) and both travel steps
(`translate-x-0.5`, `translate-x-5`) together. Measured: **zero** differing computed properties
across the entire track-and-thumb subtree between the two densities.

Two consequences worth stating, because they are choices and not accidents:

- **Scope the exemption to the control.** The switch's `<label>` is a _sibling_ of the track, outside
  the re-pinned subtree, so its `me-2` gutter still rides the axis (8px → 6.4px). The exemption is
  about the control's own touch geometry; compact should still tighten the space around it.
- **Use a literal for the spacing value.** `[--spacing:0.25rem]` duplicates the app's `@theme` base by
  value. The alternative; a named `--spacing-comfortable` referenced as `var(…)`; is not used:
  `@statebloom/ui` reads only custom properties it ships itself (`packages/ui/tokens.css`), `--spacing`
  is declared by the _consuming app_, and an unresolvable `--spacing` does not degrade the control's
  colour, it makes every `calc()` in the subtree invalid and the control loses all its dimensions.
  The drift a shared token would prevent is instead **caught**, by the gate below: if the comfortable
  base ever moves, comfortable moves and the pin does not, and the test goes red.

### Rejected alternatives

- **Leave it as-is.** Defensible; it is WCAG-conforming and functional, and the objection is purely
  proportional. A rendered three-way comparison shows the compact silhouette reads as a bug, and a
  design system that ships a control looking broken in one of its two shipped densities is spending
  credibility to save one line.
- **Floor the width to 44px only.** Restores the aspect ratio and strands the thumb: a 16px thumb on
  a 17.6px travel cannot reach the end of a 44px track. Worse than either endpoint.
- **Floor track, thumb and travel (four `min-*` floors).** Renders _exactly_ what the exemption
  renders, because "compact = comfortable" is what those four floors add up to, while never saying
  so. Four things to keep in step, none of which states the intent, and each of which looks like an
  independent accessibility fix to the next reader. This is the central point of this section:
  **if the floors would add up to the exemption, write the exemption.**
- **Relax the 24px floor.** Not available. It is a specification constant.

### How it is enforced

"Exempt" has exactly one observable meaning (the control renders identically at both densities), so
that is what a check has to assert, over the whole rendered geometry rather than a chosen dimension:

- **Not gated in this repository.** No browser check loads the compact density, so nothing compares
  the switch across densities, and there is no screenshot baseline for it. A density check would
  need a positive control (the `<label>` gutter, which must still differ), because every other
  assertion in it would be an equality across two page loads and would pass vacuously if
  `?density=compact` silently stopped applying. At the default density, `pnpm check:gallery`'s
  target-size pass measures the switch track against the 24 CSS px floor.
- **The floor stays too.** `min-h-[24px]` is inert under the exemption and is deliberately kept:
  the exemption is the _mechanism_, the floor is the _guarantee_, and they fail independently.
  Removing the re-pin as tidy-up must not be able to silently reintroduce a 19.19px pointer target.
- **What is _not_ enforcement.** The `switch thumb containment — density × direction` block has four
  cases, but it does **not** guard the exemption: with the re-pin deleted, all four still pass,
  because the spacing-denominated travel (`translate-x-5`) is independent of it. Its compact cases
  record something else worth having; that lifting the exemption would yield an ill-proportioned
  switch and not a broken one, i.e. that this decision stays reversible.

**Reversing this.** The exemption is one class and one `DENSITY_EXEMPT_ENTRIES` row; nothing else in
the primitive depends on it. If a future density model gives the switch real headroom (a second
compact tier that stays ≥24px, say), delete both and re-mint the `switch — compact` baseline. That is
a design change that requires re-applying this section's criterion.

---

<a id="5m-overlays-in-print-hidden-not-repeated"></a>

## 5m. Hide overlays in print

Every overlay is `position: fixed` (a modal `<dialog>` and its `::backdrop` live in the top layer; anchored
surfaces are positioned fixed by `AnchorController`; the toast stack is a fixed region). A page printed while
one is open would repeat it on every printed page, over the content. No overlay kind is printed.

| Overlay kind                                   | In print | Mechanism                                                                         |
| ---------------------------------------------- | -------- | --------------------------------------------------------------------------------- |
| Modal dialog / alert dialog (`OverlayElement`) | hidden   | `print:open:hidden` in the `<dialog>` surface class (also drops its `::backdrop`) |
| Sheet / drawer (`placement` ≠ `center`)        | hidden   | `print:open:hidden` in `DRAWER_SURFACE_BASE`                                      |
| Popover, menu, context menu, menubar, tooltip  | hidden   | `print:hidden` added by `AnchorController` to each surface it positions           |
| Select and combobox listboxes                  | hidden   | same, through `AnchorController`                                                  |
| Toast stack (`ToasterElement`)                 | hidden   | `print:hidden` in the region class                                                |

**Why a dialog is hidden rather than "printed once in flow".** A modal is the one kind a user might want on
paper, but it cannot be printed faithfully: its body is a height-capped scroll region (§5f), so a print would
clip anything past the cap, and a top-layer box cannot be moved into the flow, so printing it once means
painting it over the first page's content. The page behind the modal is the full record, and it is what a
print should contain. The dialog's own content (a confirmation, a form) represents the current
interaction. A flow that must print its dialog content renders it in the page itself.

**Screen behaviour is untouched.** Each rule is a Tailwind `print:` variant inside a class string that
already existed, so no public class, attribute or export is added (ADR-0012). `print:hidden` sets
`display: none` only under the print media query. The `<dialog>` surfaces use `print:open:hidden`
instead: their `open:flex` (§5f) is a `:is([open], …)` selector with higher specificity than a bare
`.print\:hidden`, which would lose. No check in this repository renders the gallery under print
emulation; the classes are pinned by unit tests only.

**An application's exception: a record dialog that prints, once, in flow.** An application may have a
hand-rolled `<dialog>` that holds a record the user would want on paper while it is open. Such a
dialog is not hidden. Under print its `<dialog>` class drops the viewport height, the `max-h` cap, the scroll clipping, the width cap, the
border and padding and the backdrop (`print:h-auto print:max-h-none print:overflow-visible print:w-full
print:max-w-none print:border-0 print:p-0 print:backdrop:bg-transparent`), and is placed at the top of the page
(`print:absolute print:inset-x-0 print:top-0 print:m-0`; a top-layer box computes `static` to `absolute`, so
this is as close to in-flow as a modal gets). The app shell carries a
`print:[body:has(<the-dialog's-selector>[open])_&]:hidden` variant, so the page behind is not printed
while the dialog is open. Mount the dialog on `<body>`, a sibling of the shell, so nothing prints twice.
Library overlays above stay hidden; this exception is app-level and adds no StateBloom surface
(ADR-0012). Screen behaviour is untouched (print: variants only). This repository has no such dialog
and no test of the pattern.

---

## 6. Language & tone: the application policy layer

The generic primitives ship the **full industry tone set** (`neutral`/`info`/`success`/`warning`/`destructive`).
An application's own tone philosophy is applied **as a usage policy over that set**, in the application's
layer only. For example, an application that treats color as attention rather than judgment:

- **Prefers `neutral` for status signals** and uses its own `attention`/`change` accents (theme
  additions outside the generic-core tone set) to draw attention to signals without grading them. The
  primitive still _offers_ `success`/`destructive`; the application simply doesn't use them to grade a
  signal.
- **Keeps `destructive` reserved for genuinely destructive _actions_** (delete, revoke). It identifies
  what an action does without grading a status. That is the industry meaning.
- **`emptyState`/`errorState` copy states a fact and an action, never assigns fault**:
  `errorState({ title: 'Couldn't load members', action: retry })` gives the context and next step
  missing from "Failed to load."
- **Enforces its policy in its own code**: a copy scan and a review checklist gate copy and tone usage
  in the application; the generic core carries none of this.

> **Refines D4:** the generic token layer keeps standard status roles
> (`--color-success/-warning/-destructive/-info/-neutral`); `attention`/`change` are **an application's
> styled-layer additions**. They leave `danger-*`/`warning-*` names available for their standard roles. The exact token set is in
> [`design_system_tokens.md`](./design_system_tokens.md).

---

## 6b. Motivated-UI rules

Every visual or textual device in the app has a reason the person can feel. Six rules keep devices
that only decorate, perform or leak internals out of the UI. An application can enforce the mechanical
part of rules 1, 3, 4 and 6 with its own guards; rules 2 and 5 are judgment and are settled in review.

1. **Motion.** An animation serves an in-flight process or a state change the person caused, and it
   ends. Loading spinners and skeletons are the standing exceptions. Perpetual motion competes for
   attention and cannot be paused by the person
   ([Apple HIG, Motion](https://developer.apple.com/design/human-interface-guidelines/motion);
   [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html)). Guard: reject a
   perpetual animation unless an allowlist entry names the in-flight state it serves.
2. **Status.** A badge or pill marks an exceptional or changing state; the normal state shows none.
   A badge on every row makes the real exception invisible (compare the Linear and Figma sync
   indicators). Judgment: no guard.
3. **Copy.** A string describes the person's work and next step, never our storage, queue, cache,
   build tool or CLI. The person cannot act on our internals
   ([Apple HIG, Writing](https://developer.apple.com/design/human-interface-guidelines/writing);
   [GOV.UK, Error message](https://design-system.service.gov.uk/components/error-message/)).
   Guard: reject storage and transport words (`cache`, `queued`, `hydrat*`) and backtick-quoted
   commands in the application's message catalogs.
4. **Type.** Nothing is set below `text-2xs` (11px), there is one section-heading style, and badges
   come from `badge()`. A size outside the scale is a hand-tuned exception that ends up unreadable.
   Guard: reject an arbitrary font size below 11px.
5. **Containers.** A border answers a grouping question that spacing cannot; a box around every
   group adds lines without adding meaning
   ([NN/g, Common Region](https://www.nngroup.com/articles/common-region/)). Judgment: no guard.
6. **Icons.** No emoji in controls; icons come from the icon registry (`registerIcons`, `icon()`). An
   emoji ignores `currentColor` and the type scale and renders differently per platform. Guard: reject
   an `Emoji_Presentation` code point, or any code point followed by U+FE0F, in a non-test
   source file; text symbols such as `☰ ✓ ⚠ ↗` stay.

## 7. One worked screen (the coherence proof)

A realistic **member picker panel**, composed entirely from primitives, and demonstrating the policy split: the
generic primitives support every tone, but this example surface stays on restrained, non-verdict tones. Three
async states, one grammar:

```ts
card({ tone: 'neutral' }, html`
  <header class="flex items-center justify-between">
    <h3 class="text-lg">Members</h3>
    ${badge({ tone: 'info' }, `${pendingCount} pending`)}   <!-- neutral/info, not a verdict -->
  </header>

  ${combobox({ value: query(), onInput: (v) => query.set(v), placeholder: 'Add a member…', anchor: 'below' })}

  ${
    loading()      ? spinner({ size: 'sm' })
    : error()      ? errorState({ title: 'Couldn't load members', action: retry })
    : members().length === 0
                   ? emptyState({ title: 'No members yet', action: invite })
    : html`<ul class="@container">${members().map((m) => html`
        <li data-selected=${m.id === selectedId()} class="px-2 py-1 data-[selected]:bg-accent-soft">
          ${m.name}
          ${button({ variant: 'ghost', size: 'sm', tone: 'destructive', on: { click: () => remove(m) } }, 'Remove')}
        </li>`)}</ul>`
  }
`)
```

Seven distinct primitives, the three async states, the `data-*` selection idiom, `@theme` utilities
(`text-lg`/`px-2`/`bg-accent-soft`), a container query on the list, and `destructive` used only for the destructive
_action_: reading like one author wrote all of it. A screenshot of it belongs in the component gallery.

---

## 8. Adding a new primitive (the contribution north star)

Keep a new primitive small:

1. **One file:** `src/ui/<name>.ts`.
2. **One factory** on the shared vocabulary: `export const <name> = (opts, ...children) => html\`…\``. Options-first,
   content-last. `variant`/`size`/`tone` from §1; industry-norm tones, never a new synonym, never an app-only
   tone in the generic layer.
3. **State as `data-*`** (§4) if any, never a hardcoded look, never a bespoke class.
4. **`@theme` utilities** (§2): use the bridged utility (`bg-accent-contrast`) in place of the arbitrary
   `bg-[color:var(--accent-contrast)]`. The published layer still has some arbitrary `[color:var(--…)]`
   uses and no check fails on them yet; do not add more. Responsive via `@container`.
5. **One test** `<name>.a11y.test.ts` (ARIA state _and_ real focus) + **one gallery entry** + passes axe.
6. **Born under the `data-*` contract** (ADR-0008); element form (if needed) registers via ADR-0006's guarded path.

If a primitive can't be expressed on the §1 spine without inventing vocabulary, extend the spine _here first_ (deliberately, in one place) never fork the grammar locally.

---

## 9. Coming from React (the reorientation map)

StateBloom has its own runtime and authoring model. Compatibility with React is through the
_web platform_; adopting StateBloom requires the changes mapped below.

### What changes

| React                           | StateBloom                                                          | Note                                                                                                                                                                                                                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JSX                             | `html\`\`` template + **typed factory calls** (`button({variant})`) | factories are fully type-checked; raw markup checked by `lit-analyzer`                                                                                                                                                                                                                                  |
| `useState` + top-down re-render | **signals**: `count()` reads, `count.set(x)` writes                 | body runs **once**; updates are surgical; you _call_ state to read it                                                                                                                                                                                                                                   |
| `useEffect(fn, deps)`           | `effect(fn)`                                                        | dependencies are **auto-tracked**; no deps array; "why isn't my ref updated yet" is the **two-clock scheduling model**: see [the authoring contract](./statebloom_runtime_authoring_contract.md#1-the-two-clock-model)                                                                                  |
| `<Component/>` instances        | **function calls returning `TemplateResult`**                       | compose templates by calling functions                                                                                                                                                                                                                                                                  |
| props                           | options object + `data-*` state                                     | inputs crossing an element boundary use the `el.configuration` setter                                                                                                                                                                                                                                   |
| `onClick={}`                    | `@click=${}` / `CustomEvent`                                        | native DOM events; **typed props vs. events** is a ratified decision (callback-props for APIs, `CustomEvent` only at boundary seams, with a typed-augmentation recipe) see [the authoring contract](./statebloom_runtime_authoring_contract.md#2-events-the-decision-and-the-typed-augmentation-recipe) |
| `key` on lists                  | lit `repeat(items, keyFn, tpl)`                                     | use `repeat` for keyed lists, not `.map`, to avoid DOM churn                                                                                                                                                                                                                                            |

If you only read one thing before deciding whether "props → `el.configuration`" or "no paradigm switch"
are real, read [`one_spectrum_tutorial.md`](./one_spectrum_tutorial.md): the same filterable member
picker component, moved through `defineView` → `defineView` + a controller → the ejected element +
`mount*` + `configuration` split, with every code sample extracted from a tested example package.

### The honest limits: and what addresses each

- **TS safety inside markup** is weaker than TSX. _Mitigation:_ most authoring is **typed factory calls** (safe
  as written) + **`lit-analyzer`/`ts-lit-plugin`** checking raw templates (`pnpm check:lit-analyzer`
  in this repository).
- **Motion** is not Framer Motion's API. _Mitigation:_ **Motion One** (framework-agnostic springs/gestures) +
  WAAPI behind an `AnimationController`, with an `AnimatePresence`-equivalent for enter/exit; the honest
  map of what maps and what doesn't is
  [§5c](#5c-motion-one-animation-engine). The _capability_ is reachable; the `<motion.div layout>`
  authoring surface is not.
- **Escape hatch** (hack a component) is preserved: every primitive takes a `class` passthrough
  merged last via **`tailwind-merge`** (via `src/lib/cn.ts`), so a conflicting consumer utility deterministically
  wins, and the `@layer` order guarantees consumer overrides win without `!important`; forking a primitive = copy
  its small template function. This is **the override contract**: see
  [§3](#the-override-contract-the-escape-hatch).
- **Devtools:** the **Lit DevTools** extension does **not** inspect StateBloom elements.
  StateBloom elements are plain `HTMLElement` subclasses rendering via bare `lit-html` `render()`, **not**
  `LitElement`s, and the extension discovers components through `ReactiveElement`/`LitElement`'s dev-mode
  internals, which plain-`HTMLElement` + `lit-html` never register with. So the "see my tree" need is met
  natively instead: the browser **Elements panel** (light-DOM custom elements appear as their own tag with
  inspectable children + `$0`) and the owned **`<sb-inspector>`** (⌥⇧I). For the profiler need, the owned
  **`<sb-render-hud>`** (⌥⇧P) shows per-host render count + frame time. And the differentiator React DevTools
  has no equivalent for: intent-log **time-travel**: replay/step over the append-only log. Full
  story in the `@statebloom/devtools` README.
- **Data layer** ("where's my Redux/Zustand store, and its DevTools time-travel?"): StateBloom's data layer
  offers **three tiers** you can adopt as needed: (1) local `signal` state (`defineView`),
  (2) an in-memory **intent-log store** (`createLocalStore({ signalFactory: signal })` from `@statebloom/local-first`) that gives you
  `project()` reconciliation + time-travel with **zero infrastructure**, (3) the full **synced projection**
  (kernel + the sync layer). Each step up is **additive**; the same intents ride from tier 2 into tier 3, you add
  transport rather than rewriting. Start at whichever rung the screen needs. The `@statebloom/local-first`
  README describes each tier.
- **Design handoff:** Figma/AI codegen emit React/JSX, which needs conversion to lit-html. Both use
  **Tailwind**, so the _styling transfers 1:1_; paste the classes, rewrap the tags.
- **Ecosystem breadth** and the **signals / custom-element reorientation** are inherent differences
  from React that adopters need to learn.

---

## 10. External component libraries: filling a catalog gap

StateBloom's catalog has real gaps. Sometimes the fastest answer for a consumer isn't a new primitive: it's reaching for an existing
library. Whether that's easy depends entirely on **which kind of library**, and the two kinds are
not close to equally solved:

- **CSS-only libraries** (no required JS runtime; daisyUI is the reference example): **solved**,
  covered below.
- **JS-framework component libraries** (Radix, shadcn, Headless UI, Shoelace, Spectrum, and
  friends): **not covered here.** StateBloom's cross-framework interop story
  (ADR-0010) is a **one-way street**: substantial tested infrastructure
  exists for embedding a StateBloom element inside a React/Vue/Svelte app, and none for the
  reverse: pulling a foreign framework's component into a StateBloom view. ADR-0010 also
  explicitly rejects the `asChild`/prop-merging pattern those libraries lean on for composition.
  If a real need shows up, file it and adjudicate it against ADR-0012: don't
  assume this section's guidance extends to that lane.

### The fit checklist

A CSS-only library is a good fit for an application's Tailwind v4 build (for example, a stylesheet
that does `@import 'tailwindcss'` then declares `@layer tokens, base, primitives, app, overrides;`)
when it meets all of:

1. **No required JS runtime for the styling itself.** The library ships classes that work without
   initializing a component controller. (Preline UI and Flowbite fail this: both are Tailwind-based
   but ship a required JS layer (`HSDropdown`, `HSModal`, etc.) for anything interactive; they're
   closer to Headless UI's shape than daisyUI's, and belong in the JS-framework lane above.)
2. **Tailwind v4-native**, added via `@plugin "name";` in the stylesheet; no separate
   `tailwind.config.js` to reconcile against this repo's CSS-only v4 config.
3. **A class-prefix or namespacing option**, so its class names can't collide with this app's own
   utility/component classes as either side grows.

daisyUI is the verified example below. Evaluate anything else (Tailwind CSS 4 plugins are common)
against this checklist rather than assuming it qualifies because it mentions "Tailwind."

### Worked example: daisyUI

daisyUI ships pure CSS (no JS component runtime) and is Tailwind v4-native
(`@plugin "daisyui" { ... }`, no separate config file), so it clears the checklist. Two settings
matter for using it safely alongside this app's own token/theme system:

```css
@import 'tailwindcss';
@plugin "daisyui" {
  prefix: 'd-';
  themes: false;
}
```

- **`prefix: 'd-'` is not optional here.** Without it, daisyUI's `btn`/`card`/`badge`/`input`/etc.
  class names share a global namespace with every utility class this app or a future StateBloom
  primitive might use. The prefix (`daisyui`'s own option, converting `btn` → `d-btn`) makes
  collision structurally impossible instead of something to audit for by hand.
- **`themes: false` is recommended.** StateBloom already owns theming; a semantic tone
  vocabulary bridged through `@theme` (§2 above), and an application typically switches themes with
  `data-theme` on `<html>`. Loading daisyUI's own 35-theme system
  alongside it means two independent mechanisms can both claim to own `<html>`'s appearance.
  Take daisyUI's component _classes_ only, and let them inherit color from the tokens already in
  scope. The classes reference daisyUI's own CSS custom properties, so pairing that with
  StateBloom's own theme requires mapping StateBloom's tokens onto daisyUI's variable names (or
  accepting daisyUI's flat defaults). Verify the resulting look before shipping it; this repo has
  not done that mapping.
- **Scope this to consumer/app code**, e.g. a spike or a screen in an application that
  needs a component StateBloom's catalog doesn't have yet. Use daisyUI's classes directly on plain
  markup in that view. This is **not** guidance for `packages/ui`'s own primitives; a pre-styled,
  class-based component philosophy is the opposite of StateBloom's headless-with-token-bridged-
  defaults design (ADR-0010), and adopting one there is declined.
- **Verify `@layer` placement in the compiled CSS.** A stylesheet whose own `@layer components`
  block is declared _after_ a top-of-file `@layer tokens, base, primitives, app, overrides;` list
  cascades that block _after_ `overrides`, by CSS's first-appearance-wins layer-ordering rule. Its name does not determine its
  position. A Tailwind plugin's generated layer could have the same kind of non-obvious position.
  Don't assume daisyUI's classes will lose to this app's `overrides` layer (or the reverse);
  check the compiled cascade order before relying on override behavior in either direction.
- **This doc does not add the `daisyui` package to any `package.json`.** That's a real dependency
  addition and needs its own explicit ask, per this repo's dependency-addition pause-and-ask
  policy; this section is the recipe for when someone decides to.

### What this section deliberately doesn't claim

No other specific library is endorsed here as "verified"; Preline and Flowbite were checked and
disqualified (JS-required, see the checklist above); anything else should be run through the same
three-item checklist rather than assumed to qualify by association with "Tailwind."

---

## Conformance

This doc is not advisory. Every design-system change **references the §1 spine and §2 substrate and
conforms**, or records an explicit, justified deviation:

- **Tokens**: the `@theme` bridge (token = utility), **OKLCH** tokens, the industry-norm
  `--color-{tone}-*` roles of §1, and the `--text-*`/`--space-*` scales; `attention`/`change` stay
  app-layer additions (refines D4).
- **Primitives**: the D2 call-form of §3; `tone` is the **industry-norm** set, and an application's tone
  policy is applied in its own layer (§6), keeping the generic primitives independent of that policy.
- **Guardrail**: the design-token check should also fail arbitrary `bg-[color:var(--…)]` where a bridged
  utility exists, and enforce the `@layer` order.
- **Floating**: the `AnchorController` single-import model of §5b.
- **UI-state**: the `spinner`/`skeleton`/`emptyState`/`errorState` names and the §6 copy rule.
- **Dark mode, motion, and composed surfaces**: OKLCH derivation of §2, the same vocabulary, container
  queries, no local synonyms.
