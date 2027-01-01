# StateBloom island: no-build adoption path

A styled `@statebloom/ui` element (`<sb-input>`) in a plain HTML form with **no bundler and no
framework**: the adoption path for a server-rendered app (Django, Rails, Laravel, Go templates, HTMX)
that wants a few dynamic elements without adopting a build toolchain.

## What this demonstrates

- **Fields configured in HTML.** The page's one script imports `defineInput` and calls it. Everything
  about a field is HTML a server template can write.
- **Server-rendered state.** Each field wraps the template's own `<input value="…">`, so it is shown
  and submitted with JavaScript off and before the script loads. The second is as a server renders it
  after it has refused a value: `invalid` on the tag, and the message as a `<p>` that the input names
  in `aria-describedby`. The `error-message` attribute is not used, because only the script draws it.
- **Real styling with one `<link>`.** `@statebloom/ui/styles.css` (see the package's own README
  for how it is built) ships every utility class this element needs, pre-resolved, so the
  consumer needs no Tailwind pipeline.
- **No jump when the script arrives.** `@statebloom/ui/pre-upgrade.css` keeps room for the fields
  until `<sb-input>` is defined, and has no effect afterwards. It uses no `:not(:defined)` rule that
  hides the field or its label.
- **A plain-CSS override.** The page's own `<style>` colours the field's label with
  `sb-input label { color: var(--sb-accent-strong); }`. It sits before the stylesheet `<link>` and
  still wins: `styles.css` puts its utilities in `@layer statebloom.components`, and a rule outside
  any layer beats every layered rule. The island has no class merge to rely on (the page does not
  load `@statebloom/ui/merge`, and `styles.css` holds only the classes the primitives use), so plain
  CSS against the components' hooks is how a page restyles them; `packages/ui/README.md`,
  "Overriding the island with plain CSS", lists the hooks.
- **The browser's own form behavior.** `required`, `type="email"`, submission and reset work with no
  script at all, since the inputs are the page's own.

## What it does not ship

The local store, sync engine, and router are not part of this path — those require the
`create-statebloom` app-scaffold path, which owns the whole page and the whole build. This example
is a single element, nothing more.

## Running it

The import map in `index.html` points at published CDN versions for convenience. That is the
**unverified, dev-only path**, not the proof that the island works. The authoritative proof is
`scripts/check-island-conformance.mjs` (`pnpm check:island-conformance` from
the repo root), which serves this exact file against a real `pnpm pack`ed tarball of
`@statebloom/ui` plus its runtime dependencies, vendored locally, and drives it with a real
headless browser.

## The import map

`index.html` has one `<script type="importmap">`, which is the page's whole module resolution. The
browser resolves a bare specifier (`@statebloom/ui`, `lit-html`, …) only through this map, so every
package the page imports must have an entry.

It lists `@statebloom/ui`, the `@statebloom/ui/` prefix the page's `@statebloom/ui/input` import
resolves through, the third-party packages in its dependency closure (`lit-html`, `tailwind-merge`
and `@floating-ui/*`), and `@statebloom/view`. The page imports `@statebloom/ui/input`, not the
root entry, so the modules it loads reach only the root, `/element` and `/forms` entries of
`@statebloom/view`: the `@floating-ui/*` packages are never fetched. They stay in the map because the
closure is counted from the package manifests, and the check below holds the map to that closure; an
unused entry costs no request.

The page does **not** list `@statebloom/observe` or `@statebloom/core`. `@statebloom/view` loads
`@statebloom/observe` only where `process.env.NODE_ENV` exists, and a page without a bundler has no
`process`, so those workspace packages are never fetched, and the closure leaves them out.

The CDN URLs in the map are for local development. They point at `@statebloom/*@0.1.0`, which is not
published yet, so they are not verified to resolve. The esm.sh form, this map and the stylesheet
`<link>` alike, is for prototyping: the page runs whatever esm.sh serves for those URLs, esm.sh
resolves transitive imports at request time, and nothing carries an `integrity` check. A production
page installs the packages and bundles or self-hosts them.

To check the map, run `pnpm run check:island-conformance` from the repo root. That script packs `@statebloom/ui`,
builds its dependency closure from the workspace, and fails, naming each specifier to add or remove,
when the keys of the shipped map differ from that closure. Keep the third-party pins inside the
ranges their `package.json` files declare when you bump them.

## No Tailwind, and don't want `styles.css` either?

Drop the `<link>` and import `@statebloom/ui/tokens.css` instead for StateBloom's colour custom
properties. `<sb-input>` still renders and functions correctly, just without the Tailwind utility
styling. See `packages/ui/README.md`'s "No-build / island styling" section for the full tradeoff.
