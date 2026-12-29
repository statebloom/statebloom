# ADR-0043: What StateBloom is for, and what it leaves to others

- Status: Accepted
- Date: 2026-12-28
- Scope: the applications StateBloom is built for, and the work it declines. Other records decide how.
- Related: [ADR-0017](0017-progressive-custom-element-ownership.md) (who owns which DOM),
  [ADR-0042](0042-online-first-store.md) (the synced store) and
  [ADR-0044](0044-what-enters-the-public-api.md) (what enters the public API).

> **One-line rule.** StateBloom is for applications that run in the browser behind a login. It gives them
> accessible elements that work inside any framework, and a store that shows a change at once and syncs it
> to their own server. It does not render on a server.

## Context

StateBloom ships components, a renderer, a store, a router and tools. Each could grow in many directions,
and most requests sound reasonable alone. Without a stated purpose, "a peer has it" is enough of a reason
to build something.

Its rivals are strong in different places. Lit is the established base for a design system on Shadow DOM.
Solid and SvelteKit render on the server. A React team has more ready-made parts than any new project can
offer. A new library has to be the better choice for somebody in particular.

## Decision

### Who it is for

Teams that build dashboards, admin consoles and internal tools. These applications share four traits:

- They run after a sign-in, so search engines and the first anonymous visit matter little.
- People work in them for hours, with tables, forms and the keyboard.
- They often exist already, in some framework, and cannot be rewritten.
- They have to be accessible, and few teams have the time to get every widget right.

Coding agents write much of this code, and people review it. An API that an agent can use correctly, and
that explains a mistake, serves both.

### What it promises

1. **One element at a time.** An element is a custom element that a page or any framework renders. The suite
   in `examples/framework-interop-conformance` checks it in eight hosts. No adopter has to take the router,
   the store or the renderer to use a button.
2. **Accessible by default.** Keyboard, focus, names and contrast are part of an element. The README says
   what was tested, by whom and what was not.
3. **Changes show at once.** The store applies a write before the server answers, and says so when the
   server disagrees.
4. **A way out.** An application can replace one component with its own, and keep the rest.
5. **Mistakes are explained.** A mistake that StateBloom can detect gives a coded diagnostic that names the fix.

### What it leaves to others

| Not offered                                           | Why                                                                                         | Use instead                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------ |
| Server rendering and hydration                        | The audience is behind a login. It would add a second renderer and constrain every element. | Solid, SvelteKit, Lit with SSR |
| Work offline across a reload                          | Nobody was found who needs it, and it was the riskiest part of the store (ADR-0042).        | A store built for it           |
| Automatic merging of edits by several people          | The server decides, and a conflict is shown.                                                | Yjs, Automerge                 |
| A server, a wire format or a hosted service           | An application has a server already. StateBloom states what it has to do.                   | Your own                       |
| Adapters that turn elements into framework components | A custom element needs none, and each adapter would follow another project's releases.      | The element itself             |

An application that has a server-rendered page can still place an element in it. The element renders when its
script runs, and markup inside it stays as ADR-0017 describes.

### The names follow the purpose

StateBloom and its store are not called "local-first". Readers take that as a promise that an application
works offline, and it does not. The package `@statebloom/local-first` becomes `@statebloom/store` before the
first release (#1011).

## Consequences

- A proposal says which trait or promise it serves. One that serves none is declined, however common the
  feature is elsewhere.
- "Fast" and "accessible" are claims with a stated measurement behind them, or they are not made.
- Public websites, shops and blogs are not the audience. The documentation says so where it matters.
- The store and the router stay optional. Neither may become a requirement of an element.

## Rejected alternatives

- **A complete framework that replaces React.** It would compete on the size of an ecosystem, where a new
  project loses, and it would ask for a rewrite, which this audience cannot make.
- **Only a component library.** The store is what makes a change show at once and a conflict visible, and
  that work is hard to assemble from parts.
- **Only a store.** Several good ones exist. The elements are what an existing application can adopt in a day.
- **Server rendering later, as an option.** An option has to hold for every element, in every host. It would
  cost all users for the sake of applications this record does not aim at.

## What would reopen this

- An application of this audience that cannot adopt StateBloom without server rendering, with the reason its
  first page cannot wait for a script.
- Evidence that adopters are mostly of another kind.
