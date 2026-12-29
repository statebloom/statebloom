# StateBloom authoring quick-reference (generated)

This file is generated from the StateBloom documentation.

It covers a few of StateBloom's load-bearing authoring rules, for quick reference while writing code in this project. For anything not covered here, see the canonical docs: https://docs.statebloom.dev/

Before guessing an export or a diagnostic, ask: `npx --no statebloom-help <export|code>` prints an export's signature and import path or a diagnostic code's rewrite (for example `SB201`), offline.

For a reading order, a planning step, a map of what the framework already handles and a closing checklist, use the StateBloom skill: `.agents/skills/statebloom/SKILL.md`.

Before you call a change done, run `npm run verify`. It type-checks, runs the template diagnostics and the lint rules, boots `index.html` in a DOM and scans it for accessibility, stopping at the first problem with its fix, and lists what it could not check. That list always includes accessibility checks to do by hand (keyboard, focus order, opened overlays, other routes, alt text): an `ok` does not cover them.

## This project

`create-statebloom` writes one of two projects. `README.md` says what each file is for.

- **The application**, when `package.json` lists `@statebloom/ui`: a table of tasks, an edit dialog, two
  pages and a choice of theme.
  - Use a component of `@statebloom/ui` or `@statebloom/view` before writing your own, and the layout
    classes and `--sb-` tokens of `@statebloom/ui/styles.css` before new CSS. There is no Tailwind, so
    its utility classes do nothing here. The `sb:` classes in that file belong to the components: style
    one through its options, or with a class of your own.
  - A page is an element in its own module and an entry in `src/router.ts`, with a link in `index.html`.
  - `src/server.ts` stands in for the server. Nothing else may depend on that.
  - `npm run verify` scans the first page as it loads. What opens later needs a `*.a11y.test.ts` file, as
    the dialog, the failed save and the empty result have.
- **The minimal project**, made with `--minimal`: a counter, a rename control and a view of a small store
  in `src/`, with no styles and no router. `no-build.html` runs the counter without a build step. Add
  `@statebloom/ui` or `@statebloom/router` when you need them.

---

## Accessibility

Type checks, lint and an axe scan cannot tell whether these hold. Check each one yourself, keyboard
and focus in a real browser.

- **Names.** Every control, composite widget and dialog has an accessible name. Use visible text or a
  `<label>`; use `aria-label` or `aria-labelledby` where no `<label>` or own text names it. The name
  of a control that shows text contains that text. A placeholder is not a label.
- **Native elements.** Use `<button>`, `<a href>`, `<input>`, `<select>`, `<table>` and headings before
  ARIA: `@click` on a `<div>` gives no focus and no keys. For a composite widget (menu, listbox,
  tabs), use a shipped primitive. A hand-built one needs the whole keyboard model of its WAI-ARIA
  Authoring Practices pattern.
- **Keyboard.** Everything a pointer can do, the keyboard can do. Tab follows the reading order (no
  positive `tabindex`). A composite widget is one Tab stop with the arrow keys moving inside it
  (`RovingTabindexController`). Escape closes what the user opened. Focus stays visible.
- **Focus return.** When something opens for the user to work in, move focus into it (in a
  `defineView` component, after `await host.updateComplete`). When it closes, move focus back to the
  control that opened it. When the focused element is removed, move focus to a logical neighbor,
  so it never falls to `<body>`. `dialog()`, `drawer()` and `sb-menu` handle opening and closing.
- **Announcements.** Report a change away from the focus (saved, result count, load failed) with
  `announce(message)` from `@statebloom/view`; pass `{ politeness: 'assertive' }` only for what
  cannot wait. Do not insert your own `aria-live` element together with its text: it is often not
  read.
- **Text alternatives.** Every `<img>` has `alt`: what it conveys, or `alt=""` for decoration. `icon()`
  is hidden from screen readers unless you pass `ariaLabel`; an icon-only button needs a name. A
  chart or canvas has a text equivalent, video has captions and audio a transcript.

---

### Bare signal read in a template interpolation

A StateBloom `signal` is a **callable reactive cell**: `count()` reads its value (and, inside an
effect/computed, subscribes), `count.set(v)` writes. Developers arriving from React/Vue/Svelte reach
for `${count}` in an `html` template out of muscle memory — but that interpolates the signal
**function object** and never reads its value. lit-html renders it as `[object Object]`/`() => …`, and there is
**no TypeScript error**: a lit-html child interpolation accepts almost anything, so `${count}` (type
`Signal<number>`) type-checks exactly like `${count()}` (type `number`). This is the read-side
companion to the write-side "Coming from React" footguns. Watch for it: write `${count()}`, never
`${count}`, in text position.

In development builds a signal that is converted to a string throws a `SignalStringifiedError`
that names the signal (when it has a debug name) and says to call it: this covers a text or
attribute interpolation, `String(count)` and a string template literal. Production builds do not
check, so the diagnostic costs a shipped application nothing.

See: https://docs.statebloom.dev/diagnostics/#bare-signal-read.

---

### Inert `key=` attribute in an html`` template

React/JSX authors reach for `key=` on a list item out of muscle memory — but in lit-html a `key`
attribute is **inert**: it sets a plain `key` attribute (or, as `.key=`, a meaningless `.key` DOM
property) on the element, and does **not** reconcile the list by identity. A reorder/filter/edit
therefore still loses focus, element state, and CSS transitions. The owned answer is
`keyedRepeat(items, keyFn, itemTemplate)` (`@statebloom/view`, shipped). Watch for it:
a `key`/`.key`/`?key` attribute inside an `html` template does nothing — reach for `keyedRepeat`
instead.

See: https://docs.statebloom.dev/diagnostics/#inert-key-attribute.

---

### `createLocalStore` needs `signalFactory`

`createLocalStore` from `@statebloom/store` keeps its intent log in a reactive cell that the
required `signalFactory` option creates. Pass `@statebloom/view`'s `signal`, so a `computed`, an
`effect` or a `defineView` template that reads `store.project(id)` re-runs after each write:

```ts
import { createLocalStore } from '@statebloom/store';
import { signal } from '@statebloom/view';

const store = createLocalStore<Todo>({ signalFactory: signal });
```

`plainSignalFactory` from `@statebloom/store` is for a store read only through
`store.subscribe(listener)`: a template or `computed` that reads such a store never updates.

The worker store of `@statebloom/store` (`createStore`, sync and `/internal`) is experimental: any
release may change it. `createLocalStore` is not. What may change:
https://github.com/statebloom/statebloom/blob/main/packages/store/README.md#the-worker-store-is-experimental

See: https://github.com/statebloom/statebloom/blob/main/packages/store/README.md.

---

## Validated, configurable attribute-backed inputs

A `props` entry is a per-key union: a bare default (`{ count: 0 }`, shorthand for
`{ count: { default: 0 } }`) or a richer `ViewPropDeclaration` for an input that needs custom
conversion, validation, a non-default attribute name, or opt-in property→attribute reflection. Mix
both freely in one `props` object:

```ts
import { defineView, enumProp, html, type ViewPropDeclaration } from '@statebloom/view';

defineView({
  tag: 'volume-control',
  props: {
    label: 'Volume', // bare default — shorthand for `{ default: 'Volume' }`
    // A validated number: the built-in numeric parse rejects a non-finite result (instead of
    // producing NaN), and `validate` adds a domain-specific range check on top.
    volume: {
      default: 50,
      validate: (v) => v >= 0 && v <= 100,
    } satisfies ViewPropDeclaration<number>,
    // A strictly-typed enum, inferred as a literal union (not `string`) — no `any`/`as` needed.
    status: enumProp(['active', 'inactive'] as const, 'active'),
    // A custom attribute name + opt-in reflection (a property write also updates the DOM attribute).
    limit: {
      default: 10,
      attribute: 'max-limit',
      reflect: true,
    } satisfies ViewPropDeclaration<number>,
  },
  state: () => ({}),
  template: (_state, { label, volume, status, limit }) =>
    html`<span>${label()}: ${volume()} (${status()}, limit ${limit()})</span>`,
});
```

**Malformed-attribute policy:** A `parse` throw or a `validate` rejection throws
`DefineViewInvalidAttributeError` (naming the tag, attribute, prop key, and raw value) in dev/test
(fail-loud), and falls back to the declared `default` with a `console.warn` in production (fail-soft),
never `NaN` and never a crashed production render. Attribute removal always restores `default`
directly, unvalidated. (A reflected boolean's own `false` property write is the one exception: the attribute
removal it performs does not reset the prop, so `{ default: true, reflect: true }` can be set to `false`.) Every field beyond `default` (`attribute`, `parse`, `validate`, `reflect`,
`stringify`) is optional: a declaration with none of them set behaves identically to the bare default
it wraps.

The `attribute` field a declared input surfaces (its resolved attribute name, whether it reflects, and
whether it is governed by `parse`/`validate`/both) is described by the dev-only `InputDescriptor`
metadata the instrumentation seam exposes via `describeInputs()` on the exported
`DefineViewInstrumentationTarget`; its entries are the exported `InputDescriptor` type.

See: https://github.com/statebloom/statebloom/blob/main/packages/view/README.md.
