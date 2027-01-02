---
name: statebloom
description: Build user interfaces with StateBloom (@statebloom/view, @statebloom/ui, @statebloom/router, @statebloom/store): standard custom elements rendered with lit-html templates and kept up to date by signals. Use when writing, reviewing or debugging StateBloom components, templates, signals, forms, routing or the data store, when using StateBloom elements (sb-* tags) from React, Vue, Svelte, Solid, Angular or Preact, or when a StateBloom diagnostic (SBnnn) appears.
---

# StateBloom

StateBloom builds user interfaces from standard custom elements written in TypeScript, rendered with `lit-html` templates and kept up to date by signals. It has no virtual DOM, JSX or compiler step, so habits from other frameworks often type-check and still do the wrong thing. This skill is written by hand, except for its `generated:` regions, which are stamped from the export index of the installed `@statebloom/view` when StateBloom is released. It ships inside `@statebloom/view`, so it matches the installed version. Full documentation: https://docs.statebloom.dev/

Before guessing an export or a diagnostic, ask: `npx --no statebloom-help <export|code>` prints an export's signature and import path or a diagnostic code's rewrite (for example `SB201`), offline. When `tsc` says that a StateBloom module does not export a name, ask for that name too: the command says which release removed or renamed it and what to use now.

The root of `@statebloom/view` has the core: components, signals and templates. Its other exports are on named subpaths, such as `@statebloom/view/async`. `statebloom-help` prints the import statement of each name.

## Reading order

1. Read these first, in order:

   - [Getting Started](https://docs.statebloom.dev/getting-started/): install path and the verbatim `defineView` hello-world walkthrough.
   - [Concepts](https://docs.statebloom.dev/concepts/): the model in brief, then one page per topic in reading order: [signals, computed values and effects](https://docs.statebloom.dev/signals/), [templates](https://docs.statebloom.dev/templates/), [defining components](https://docs.statebloom.dev/defining-components/), [composition and context](https://docs.statebloom.dev/composition/), [lifecycle and controllers](https://docs.statebloom.dev/controllers/), [forms](https://docs.statebloom.dev/forms/) and [async resources](https://docs.statebloom.dev/async-resources/).
   - [Tutorial](https://docs.statebloom.dev/tutorial.md): one real component taken from `defineView` through a hosted controller to a fully audited, ejected element, with no paradigm switch.

2. If the user or the codebase already knows another framework, read its translation page next; it maps that framework onto the concepts above:

   - [Coming from React](https://docs.statebloom.dev/coming-from-react/)
   - [Coming from Vue](https://docs.statebloom.dev/coming-from-vue/)
   - [Coming from Svelte](https://docs.statebloom.dev/coming-from-svelte/)
   - [Coming from Angular](https://docs.statebloom.dev/coming-from-angular/)
   - [Coming from Solid](https://docs.statebloom.dev/coming-from-solid/)
   - [Compared with Lit, Solid and Preact Signals](https://docs.statebloom.dev/comparison/): where StateBloom differs from each, where it deliberately matches them, when each is the better choice, and what StateBloom is not: a CRDT library, a database or a full framework.

3. Open these when the work reaches them:

   - [API Reference](https://docs.statebloom.dev/api-reference/): landing page linking the generated per-package references for `@statebloom/view`, `@statebloom/ui`, `@statebloom/store`, `@statebloom/router`, `@statebloom/testing`, `@statebloom/devtools`, `@statebloom/vite-plugin`, `@statebloom/boundaries`, `@statebloom/core`, `@statebloom/observe`: <!-- generated:exports -->1205 documented exports (`@statebloom/boundaries` 9, `@statebloom/core` 50, `@statebloom/devtools` 20, `@statebloom/observe` 70, `@statebloom/router` 44, `@statebloom/store` 163, `@statebloom/testing` 45, `@statebloom/ui` 348, `@statebloom/view` 450, `@statebloom/vite-plugin` 6)<!-- /generated:exports -->.
   - [Design tokens](https://docs.statebloom.dev/tokens.md): the full token grammar — color, typography, spacing, layers, motion.
   - [Override contract](https://docs.statebloom.dev/override-contract.md): the `class`/tailwind-merge override contract and the `data-*` state-styling contract.
   - [Content & Slots](https://docs.statebloom.dev/content-projection/): the `inputs.content` captured-once contract and how composition works without `<slot>`.
   - [Editor support](https://docs.statebloom.dev/editor-support/): the generated `custom-elements.json` / `web-types.json` an adopter's IDE reads, what they cover, and the stateless template-function primitives they structurally cannot; the scaffold's template diagnostics (`statebloom-template-check`, which checks `html` templates with `tsc`), how to declare your own elements for them, and what TypeScript, template diagnostics and runtime checks each catch.
   - [Accessible components](https://docs.statebloom.dev/accessibility/): building your own accessible components — native HTML first, names and descriptions, keyboard models, focus entry and return, `announce()`, reduced motion, `data-*`/`:state()` vs ARIA — each rule with the test that proves it, and when a component needs its own `.a11y.test.ts`.
   - [Diagnostics](https://docs.statebloom.dev/diagnostics/): every development-time diagnostic with its stable `SBnnn` code, the exact rewrite and a fix section; also `npx --no statebloom-help <code|export>` (from `@statebloom/view`), which resolves a diagnostic code or an export's kind, signature and import path offline, so ask it before guessing.
   - [Glossary](https://docs.statebloom.dev/glossary/): what StateBloom's own words mean (kernel, `mount*`, `MountHost`, `fromObject`, island, ownership profile, eject), each with the page that teaches it.
   - [Where's context?](https://docs.statebloom.dev/context/): the answer for anyone arriving expecting a React/Vue-style context API.
   - [Security model](https://docs.statebloom.dev/security/): what `html`/`render` escape (text and attribute bindings), what `render` refuses because it would run as script (a `javascript:` URL, an `on*` attribute, `.innerHTML` and `srcdoc` without `trustedHtml`, the address of a `<script>` without `trustedUrl`; SB209), what they do not check (other property bindings, `style`, the template literal), how `inputs.content` is projected, and the escape hatches (`@statebloom/view` does not re-export lit-html's `unsafeHTML` or `unsafeSVG`, so rendering a string as markup means importing lit-html directly or assigning to a platform HTML sink such as `innerHTML`), and `safeUrl` for links that come from data.
   - [Sync and conflict policy](https://docs.statebloom.dev/sync-policy/): what `@statebloom/store` does on a conflicting write (surfaced, never merged), that the server is bring-your-own, that the store is in memory and a reload starts it empty, what a disconnect does to unsent writes, and the open limitations, each with the code or test that proves it.

## Ready-made components

Use a component of `@statebloom/ui`, or a `@statebloom/view` element, before writing your own. Write
HTML first. Where an element takes a native control (button, input, textarea, checkbox, switch,
single-value slider, file input, select, radios in `sb-radio`, checkboxes or radios in `sb-toggle`), put your own
inside it. It works before scripts load:

```html
<sb-input hint="We never share it">
  <label>Email <input name="email" type="email" required /></label>
</sb-input>
<sb-button tone="info"><button type="submit">Subscribe</button></sb-button>
```

`hint=` and `error-message=` are added by script. A hint or a server error that must show without it is your
own `<p id>` inside the tag, outside the `<label>`, named by the control's `aria-describedby`. Do not give
the option the same text. For a refused value, add `invalid` on the tag and `aria-invalid="true"` on the
control, and write the error last.

Other elements show content you write inside them, without scripts too. `sb-callout`, `sb-empty-state`,
`sb-error-state` and `sb-item` take parts marked by attribute: `data-callout-heading`, `-description` and
`-action`; `data-empty-state-icon`, `-heading`, `-description` and `-action`; `data-error-state-message`
and `-actions`; `data-item-media`, `-heading`, `-description` and `-actions`. `sb-breadcrumb` and
`sb-pagination` take your `<nav>` with a list of links, and `sb-avatar` your `<img alt>`.

Register each element once (`defineInput()`, `defineButton()`). Without a control of your own, write
attributes (`<sb-input label="Email" name="email">`), which shows nothing until the script runs. Put a
fallback in a `<noscript>` next to the tag: the element keeps what is inside it. Lists and functions are properties. In a lit
template use the typed function, with a callback per event:

```ts
input({ label: 'Email', defaultValue: user.email, onChange: (email) => save(email) });
```

In a framework, write the tag and listen for the element's events (`input`, `change`, `page-change`);
elements have no `on…` properties. `defaultValue` and `defaultChecked` give a starting state, `value`
and `checked` drive the control. A page rendered on a server writes `defer-hydration` on the tag until
that part has hydrated. Solid lowercases property names (`prop:defaultValue`), and so does a Svelte
spread on `<svelte:element>`.

## Using elements inside another framework

An element is a tag in any framework. Add it to an existing application in four steps.

1. **Register** each element once, in code that runs in the browser: `defineInput()` and
   `definePagination()` from `@statebloom/ui`.
2. **Load the stylesheet** once: `import '@statebloom/ui/styles.css'`. An application that uses
   Tailwind CSS v4 adds `@import '@statebloom/ui/variants.css'` and an `@source` line for the `dist`
   of `@statebloom/ui` and of `@statebloom/view` to its entry stylesheet instead.
3. **Type the tags** in JSX with `import type {} from '@statebloom/ui/jsx/react'`; `jsx/preact` and
   `jsx/solid` are the other two, and `@statebloom/view` has the same three.
4. **On a server-rendered page** (Next, Nuxt, Astro and the like), write `defer-hydration` on the tag
   until that part of the page has hydrated, and give a field a control of your own inside the tag.
   Nothing renders on the server. See
   [Pages rendered on a server](https://docs.statebloom.dev/coming-from-react/#server-rendering).

Pass lists, objects and functions as properties, and listen for the element's DOM events: elements
have no `on…` properties. Each form below starts a field from `defaultValue`, drives another from
`value` and hears `change`, `input` and `page-change`. They are written as attributes, for a page
rendered in the browser.

<!-- generated:host-examples -->

### React

```tsx
export function ProfileForm({ user, save }: Props) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  return (
    <form>
      <sb-input
        defaultValue={user.name}
        label="Name"
        name="name"
        onchange={(event) => save(event.currentTarget.value)}
      />
      <sb-input
        label="Search"
        oninput={(event) => setQuery(event.currentTarget.value)}
        value={query}
      />
      <button onClick={() => setQuery('')} type="button">
        Clear
      </button>
      <sb-pagination
        onpage-change={(event) => setPage(event.detail.page)}
        page={page}
        page-count={8}
      />
      <output>Page {page}</output>
    </form>
  );
}
```

### Vue

```vue
<script setup lang="ts">
import { ref } from 'vue';

defineProps<{ save: (name: string) => void; user: { name: string } }>();
const query = ref('');
const page = ref(1);
</script>

<template>
  <form>
    <sb-input
      label="Name"
      name="name"
      .defaultValue="user.name"
      @change="save($event.target.value)"
    ></sb-input>
    <sb-input label="Search" .value="query" @input="query = $event.target.value"></sb-input>
    <button type="button" @click="query = ''">Clear</button>
    <sb-pagination
      :page="page"
      :page-count="8"
      @page-change="page = $event.detail.page"
    ></sb-pagination>
    <output>Page {{ page }}</output>
  </form>
</template>
```

### Svelte

```svelte
<script lang="ts">
  let { user, save }: { user: { name: string }; save: (name: string) => void } = $props();
  let query = $state('');
  let page = $state(1);
</script>

<form>
  <sb-input
    label="Name"
    name="name"
    defaultValue={user.name}
    onchange={(event) => save(event.currentTarget.value)}
  ></sb-input>
  <sb-input label="Search" value={query} oninput={(event) => (query = event.currentTarget.value)}
  ></sb-input>
  <button type="button" onclick={() => (query = '')}>Clear</button>
  <sb-pagination {page} page-count={8} onpage-change={(event) => (page = event.detail.page)}
  ></sb-pagination>
  <output>Page {page}</output>
</form>
```

### Solid

```tsx
export function ProfileForm(props: Props) {
  const [query, setQuery] = createSignal('');
  const [page, setPage] = createSignal(1);
  return (
    <form>
      <sb-input
        label="Name"
        name="name"
        on:change={(event) => props.save(event.currentTarget.value)}
        prop:defaultValue={props.user.name}
      />
      <sb-input
        label="Search"
        on:input={(event) => setQuery(event.currentTarget.value)}
        value={query()}
      />
      <button onClick={() => setQuery('')} type="button">
        Clear
      </button>
      <sb-pagination
        on:page-change={(event) => setPage(event.detail.page)}
        page={page()}
        page-count={8}
      />
      <output>Page {page()}</output>
    </form>
  );
}
```

### Angular

```ts
@Component({
  selector: 'app-profile',
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <form>
      <sb-input
        label="Name"
        name="name"
        [defaultValue]="user.name"
        (change)="save($event.target.value)"
      ></sb-input>
      <sb-input
        label="Search"
        [value]="query()"
        (input)="query.set($event.target.value)"
      ></sb-input>
      <button type="button" (click)="query.set('')">Clear</button>
      <sb-pagination
        [page]="page()"
        [pageCount]="8"
        (page-change)="page.set($event.detail.page)"
      ></sb-pagination>
      <output>Page {{ page() }}</output>
    </form>
  `,
})
export class ProfileForm {
  @Input() user = { name: '' };
  @Input() save: (name: string) => void = () => {};
  readonly query = signal('');
  readonly page = signal(1);
}
```

### Preact

```tsx
export function ProfileForm({ user, save }: Props) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  return (
    <form>
      <sb-input
        defaultValue={user.name}
        label="Name"
        name="name"
        onchange={(event) => save(event.currentTarget.value)}
      />
      <sb-input
        label="Search"
        oninput={(event) => setQuery(event.currentTarget.value)}
        value={query}
      />
      <button onClick={() => setQuery('')} type="button">
        Clear
      </button>
      <sb-pagination
        onpage-change={(event) => setPage(event.detail.page)}
        page={page}
        page-count={8}
      />
      <output>Page {page}</output>
    </form>
  );
}
```

<!-- /generated:host-examples -->

## Plan first

Before writing code, write a short plan and check it against the table below:

1. Name each element you will define: its tag, the attributes and properties it accepts, and the events it emits.
2. For each element, list its state as signals, what derives from that state (computed values), and which effects touch the outside world and how each is cleaned up. An effect created in `state()` stops when the element is removed; shared code that may first run there creates its effects in `unowned()` from `@statebloom/view/signals`.
3. Say where data comes from: component state, an async resource, or a data store. Say which lists need stable identity and what the key is.
4. Map every need to a row of the table, and use that row's exports and guide instead of inventing an equivalent. A need no row covers is a question for the docs or for `statebloom-help`; do not reach for another framework instead.
5. Name the test that will prove each behavior, keyboard and focus behavior included.

## What the framework handles for you

Each row is a need StateBloom already covers: read the guide, copy the shape of the example, use the export. The table is stamped from the same rows as the [How do I…?](https://docs.statebloom.dev/how-do-i/) page.

<!-- generated:how-do-i -->

| Need                                                                      | Guide                                                                                         | Example                                                                                                                                           | Export                                                                              |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Local reactive state                                                      | [Signals](https://docs.statebloom.dev/signals/#signals)                                       | [hello-counter.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/hello-counter.ts)                   | `signal` from `@statebloom/view`                                                    |
| Values derived from other state                                           | [Computed values](https://docs.statebloom.dev/signals/#computed)                              | [todo-store.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/todo-store.ts)                         | `computed` from `@statebloom/view`                                                  |
| Side effects and their cleanup                                            | [Effects and cleanup](https://docs.statebloom.dev/signals/#effects)                           | [member-picker-stage3.ts](https://github.com/statebloom/statebloom/blob/main/examples/devtools-demo/src/member-picker-stage3.ts)                  | `effect` from `@statebloom/view`                                                    |
| A component with typed attributes, properties and events                  | [Defining components](https://docs.statebloom.dev/defining-components/#inputs)                | [hello-counter.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/hello-counter.ts)                   | `defineView` from `@statebloom/view`                                                |
| Children that a framework adds and removes, or named slots                | [Shadow root and slots](https://docs.statebloom.dev/shadow-root/)                             | [shadow-view.ts](https://github.com/statebloom/statebloom/blob/main/examples/devtools-demo/src/docs/shadow-view.ts)                               | `shadowRoot` from `@statebloom/view/shadow`                                         |
| A list that keeps each row's identity                                     | [Lists: .map() and keyedRepeat](https://docs.statebloom.dev/templates/#lists)                 | [In the guide](https://docs.statebloom.dev/templates/#lists)                                                                                      | `keyedRepeat` from `@statebloom/view`                                               |
| Conditional classes                                                       | [Classes with cx](https://docs.statebloom.dev/templates/#classes)                             | [In the guide](https://docs.statebloom.dev/templates/#classes)                                                                                    | `cx` from `@statebloom/view`                                                        |
| A value shared with descendants                                           | [Context](https://docs.statebloom.dev/composition/#context)                                   | [In the guide](https://docs.statebloom.dev/composition/#context)                                                                                  | `createContext` from `@statebloom/view/context`                                     |
| Reusable behavior tied to an element lifecycle                            | [Lifecycle and controllers](https://docs.statebloom.dev/controllers/)                         | [member-picker-stage2.ts](https://github.com/statebloom/statebloom/blob/main/examples/devtools-demo/src/member-picker-stage2.ts)                  | `ReactiveController` from `@statebloom/view/controllers`                            |
| Form fields with labels, validation and errors                            | [Forms](https://docs.statebloom.dev/forms/)                                                   | [In the guide](https://docs.statebloom.dev/forms/)                                                                                                | `field` from `@statebloom/view/forms`                                               |
| Routing, and focus, title and announcement on navigation                  | [Routing](https://docs.statebloom.dev/routing/)                                               | [router-demo](https://github.com/statebloom/statebloom/tree/main/examples/router-demo)                                                            | `startRouter` from `@statebloom/router`                                             |
| Fetching data with cancellation                                           | [Async resources](https://docs.statebloom.dev/async-resources/#fetch)                         | [In the guide](https://docs.statebloom.dev/async-resources/#fetch)                                                                                | `createAsyncResource` from `@statebloom/view/async`                                 |
| Loading a component on demand                                             | [Loading a component on demand](https://docs.statebloom.dev/async-resources/#lazy)            | [lazy-loading-demo](https://github.com/statebloom/statebloom/tree/main/examples/lazy-loading-demo)                                                | `createLazyComponent` from `@statebloom/view/async`                                 |
| Announcing a transient message to screen readers                          | [Announcements](https://docs.statebloom.dev/accessibility/#live-regions)                      | [rename-title.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/rename-title.ts)                     | `announce` from `@statebloom/view`                                                  |
| Keyboard shortcuts, and their text for each platform                      | [Keyboard shortcuts](https://docs.statebloom.dev/shortcuts/)                                  | [shortcuts.ts](https://github.com/statebloom/statebloom/blob/main/examples/devtools-demo/src/docs/shortcuts.ts)                                   | `bindShortcuts`, `shortcutText`, `shortcutAria` from `@statebloom/view/shortcuts`   |
| Arrow-key focus in a listbox, or in a toolbar or list (set its role)      | [Keyboard interaction](https://docs.statebloom.dev/accessibility/#keyboard)                   | [member-picker-stage2.ts](https://github.com/statebloom/statebloom/blob/main/examples/devtools-demo/src/member-picker-stage2.ts)                  | `RovingTabindexController` from `@statebloom/view/controllers`                      |
| Keyboard and focus behavior, proven by a test                             | [Focus entry and return](https://docs.statebloom.dev/accessibility/#focus)                    | [rename-title.a11y.test.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/rename-title.a11y.test.ts) | `mount` from `@statebloom/testing`                                                  |
| Component tests                                                           | [Testing components](https://docs.statebloom.dev/testing/)                                    | [hello-counter.test.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/hello-counter.test.ts)         | `mount`, `settle`, `cleanup` from `@statebloom/testing`                             |
| Tests of an application's store, with a scripted server                   | [Test a store](https://docs.statebloom.dev/testing/#store)                                    | [todo-store.test.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/todo-store.test.ts)               | `scriptedSubmitPort`, `pushedSyncSource`, `storeSettled` from `@statebloom/testing` |
| A data store with optimistic writes and surfaced conflicts                | [Data store](https://docs.statebloom.dev/data-store/)                                         | [todo-store.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/todo-store.ts)                         | `createLocalStore` from `@statebloom/store`                                         |
| Escaping untrusted text in templates                                      | [What is escaped](https://docs.statebloom.dev/security/#escaped)                              | [hello-counter.ts](https://github.com/statebloom/statebloom/blob/main/packages/create-statebloom/template/src/hello-counter.ts)                   | `html` from `@statebloom/view`                                                      |
| Elements inside React, Vue, Svelte, Solid, Angular or Preact              | [The components in React](https://docs.statebloom.dev/coming-from-react/#components)          | [react.tsx](https://github.com/statebloom/statebloom/blob/main/examples/framework-interop-conformance/src/samples/react.tsx)                      | `defineInput` from `@statebloom/ui`                                                 |
| Properties, attributes and events of an element in a framework's template | [The components in Vue](https://docs.statebloom.dev/coming-from-vue/#components)              | [ProfileForm.vue](https://github.com/statebloom/statebloom/blob/main/examples/framework-interop-conformance/src/samples/ProfileForm.vue)          | `defineInput`, `definePagination` from `@statebloom/ui`                             |
| Types for the tags in JSX                                                 | [Types for the tags](https://docs.statebloom.dev/coming-from-react/#jsx-types)                | [solid.tsx](https://github.com/statebloom/statebloom/blob/main/examples/framework-interop-conformance/src/samples/solid.tsx)                      | `ReactUiElements` from `@statebloom/ui/jsx/react`                                   |
| The stylesheet of the elements in an existing application                 | [Getting Started](https://docs.statebloom.dev/getting-started/)                               | [ProfileForm.vue](https://github.com/statebloom/statebloom/blob/main/examples/framework-interop-conformance/src/samples/ProfileForm.vue)          | `styles.css` from `@statebloom/ui`                                                  |
| An element in a page that a server renders (defer-hydration)              | [Pages rendered on a server](https://docs.statebloom.dev/coming-from-react/#server-rendering) | [react.tsx](https://github.com/statebloom/statebloom/blob/main/examples/framework-interop-conformance/src/samples/react.tsx)                      | `defineInput` from `@statebloom/ui`                                                 |
| Inspecting signals, renders and store history                             | [Devtools](https://docs.statebloom.dev/tools/#devtools)                                       | [Setup (one call)](https://github.com/statebloom/statebloom/blob/main/packages/devtools/README.md#setup-one-call)                                 | `installStatebloomDevtools` from `@statebloom/devtools`                             |

<!-- /generated:how-do-i -->

## Accessibility rules

Type checks, lint and an axe scan cannot tell whether these hold. `npx --no -- statebloom-verify --browser` proves a
part: Tab and Shift+Tab reach every control, leave it and show where focus is, and what a button, menu or select
opens takes focus, closes with Escape and gives focus back. It presses no other key inside a control, submits no
form and judges no name. Check the rest yourself, keyboard and focus in a real browser.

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
  so it never falls to `<body>`. `openDialog()`, `openDrawer()` and `sb-menu` handle opening and closing.
- **Announcements.** Report a change away from the focus (saved, result count, load failed) with
  `announce(message)` from `@statebloom/view`; pass `{ politeness: 'assertive' }` only for what
  cannot wait. Do not insert your own `aria-live` element together with its text: it is often not
  read.
- **Text alternatives.** Every `<img>` has `alt`: what it conveys, or `alt=""` for decoration. `icon()`
  is hidden from screen readers unless you pass `label`; an icon-only button needs a name. A
  chart or canvas has a text equivalent, video has captions and audio a transcript.

## Before you finish

Each `No SBnnn` line is a diagnostic to clear; `npx --no statebloom-help SBnnn` prints its docs link. In a project made by `create-statebloom`, `npm run lint:fix` rewrites a bare signal read (SB201).

- [ ] `template()` has no side effects (no signal write, DOM change, request or render count), and nothing depends on how often it runs. Today a change runs the whole function again; that is not promised.
- [ ] Every export used was confirmed with `npx --no statebloom-help <export>` or the package's API reference.
- [ ] Templates read signals by calling them, lists use `keyedRepeat`, and no template uses `key=`.
- [ ] Every effect and listener added outside a template is cleaned up when its element disconnects.
- [ ] Every [accessibility rule](#accessibility-rules) holds: names, native elements, keyboard, focus return, announcements and text alternatives.
- [ ] The project's type check, lint and tests pass.
- [ ] No SB101 (Unregistered custom element in the DOM; tags with your prefix only): Call defineView({ tag, ... }) or defineElement(tag, Class) for the tag, and import the module that does.
- [ ] No SB102 (Custom-element registration safety): Give each component its own tag name, define a subclass for the second tag, or pass an onCollision option.
- [ ] No SB103 (Duplicate runtime copies): Install one copy: declare @statebloom/view once in your app, let @statebloom/ui, router and devtools use it as a peer, and find the second copy with `pnpm why @statebloom/view`.
- [ ] No SB104 (MountHost update loop): Make the controller request an update only in response to a state change, never unconditionally from hostUpdated().
- [ ] No SB105 (defineView update loop): Make the controller request an update only in response to a state change, never unconditionally from hostUpdated().
- [ ] No SB106 (mount function without a MountHost): Create the element your class defines and append it, or build a real new MountHost(render) and call host.connect() and host.disconnect(); an empty new MountHost(() => {}) satisfies nothing.
- [ ] No SB107 (Render error contained in its element): Fix what template() or state() threw, or handle the data it cannot show; give defineView a fallback for what the user sees meanwhile.
- [ ] No SB201 (Bare signal read in a template interpolation): Write ${count()} instead of ${count}: call the signal to read its value.
- [ ] No SB202 (Inert key= attribute in an html template): Replace key= with keyedRepeat(items, keyFn, itemTemplate) from @statebloom/view.
- [ ] No SB203 (Signal read at the top level of state()): Read the signal inside computed(), effect(), template() or a returned closure, or wrap a deliberate snapshot in untrack() or .peek().
- [ ] No SB204 (Polling a signal with setInterval): Read the signal in effect(() => ...) to act when it changes, or derive a value with computed(), instead of polling it with setInterval.
- [ ] No SB205 (Reactive cycle): Break the loop: write to a signal an effect does not read, move the write out of the effect, or read it with .peek() or untrack(). A computed() that reads itself throws with those too.
- [ ] No SB206 (onCleanup() outside a tracked scope): Call onCleanup() while an effect or computed is running, synchronously in its body or in a helper it calls.
- [ ] No SB207 (styleProperties outside element position): Bind styleProperties() on the element itself, <div ${styleProperties(...)}>, never as an attribute value or child.
- [ ] No SB208 (Script URL refused): Link to a URL with another scheme, or use a <button> for an action; safeUrl() refuses javascript:, vbscript: and data: URLs.
- [ ] No SB301 (Callback prop taken for an event listener): Assign the callback as a DOM property (a ref in React and Svelte, .onX= in Vue, prop:onX= in Solid) instead of an event binding.
- [ ] No SB302 (Invalid attribute value): Pass a value the prop declaration accepts (its parse and validate), or remove the attribute to use the declared default.
- [ ] No SB303 (Emitting an undeclared event): Declare the event in the definition's events option, or emit a name that is declared.
- [ ] No SB304 (Two props with one attribute name): Give one of the two props a different key or a different attribute name.
- [ ] No SB305 (Input declared in both props and properties): Declare the name in only one of props (reflected attribute) and properties (property only).
- [ ] No SB306 (Reserved input name content): Rename the props or properties entry; inputs.content already carries the light-DOM children.
- [ ] No SB307 (Empty event name): Name every entry of the events option with the event type a consumer listens for.
- [ ] No SB308 (Invalid CSS state name): Start the state name with a letter, underscore or dash, and use only letters, digits, underscores and dashes.
- [ ] No SB401 (Virtual list without a row identity): Pass rowId: (row) => row.id to createVirtualList.
- [ ] No SB402 (Unregistered icon name): Register the icon with registerIcons({ name: entry }) at boot, or correct the name.
- [ ] No SB403 (Hand-built overlay): Use openDialog(), openAlertDialog() or openDrawer() from @statebloom/ui, or sb-popover, sb-menu, sb-tooltip, sb-select or sb-combobox from @statebloom/view.
- [ ] No SB404 (Menu nested in a menu popup): Use a submenu: follow an item of the outer menu with its popup as the next sibling, instead of nesting sb-menu.
- [ ] No SB405 (Control without a name): Name the control with a label, a <label for>, text content, aria-label or aria-labelledby; the message says which fits the element.
- [ ] No SB414 (Shortcut that cannot work): Give each shortcut of a scope keys of its own, written like "mod+shift+k", "g i" or "?", and none that another sequence starts with.
- [ ] No SB415 (Stylesheet of the components is missing): Without Tailwind, load @statebloom/ui/styles.css. In a Tailwind CSS file, import @statebloom/ui/variants.css and add an @source line for the dist of @statebloom/ui and of @statebloom/view. With styles of your own, set :root { --sb-styles: own }.
- [ ] No SB501 (any on store data): Type the store (createLocalStore<Todo>(...)) and use the typed projection, or parse the value, instead of casting it to any.
- [ ] No SB601 (Latency budget exceeded): Make the measured work faster, or raise the budget for that gate on purpose. To report overruns without throwing, call setBudgetMode('lenient') at bootstrap or pass { mode: 'lenient' } to that gate; the library's own gates never throw.
