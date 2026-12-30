# StateBloom docs site

The public Astro docs site for StateBloom. It is a standalone project outside the pnpm workspace,
with its own `package.json` and `node_modules`, installed with plain `npm`.

## Run

`pnpm build:site` at the repository root builds the gallery, installs the site's dependencies when
they are missing and runs the site steps below. By hand:

```bash
pnpm --filter gallery... run build   # at the repository root: the component gallery -> examples/gallery/dist/
cd site
npm install
npm run sync:gallery       # copy examples/gallery/dist/ to public/gallery/ (fails if the gallery is not built)
npm run gen:api            # src/pages/api/** (the API reference) and src/pages/tutorial.md; see CONTRIBUTING.md, "The API reference"
npm run gen:designer-docs  # src/pages/tokens.md and src/pages/override-contract.md
npm run gen:components     # src/pages/components/<id>.md, one page per gallery section
npm run gen:conformance    # src/pages/conformance/, an index and one page per section, from packages/ui/conformance/
npx astro build            # -> dist/
npx pagefind --site dist   # the search index -> dist/pagefind/ (after astro build; `npm run build` runs both)
npm run gen:md-mirrors     # -> a dist/<slug>.md sibling for every page (needs dist/ to exist)
npm run gen:llms-full      # -> dist/llms-full.txt: the text of every page llms.txt lists (after gen:md-mirrors)
npx astro preview          # serve dist/ locally
```

The generated pages and `public/gallery/` are gitignored; never edit them by hand.

The "Use" section of a component page is written by hand in `usage/<gallery section id>.md`: the
HTML form, then a `## Framework` line and what to say about the framework form. `gen:components` puts
the typed factory between the two, from the ```` ```ts ```` example in the factory's doc comment, and
prints the React block of the section after them. It fails when a section with a factory has no file
or no block. A compound component has its markup only.

What checks a sample:

- `pnpm check:templates` type-checks the `html`, `ts` and `js` blocks of the pages, the usage files
  and the READMEs as templates and fragments. It does not run them.
- `pnpm check:doc-examples` checks only that the utility classes the docs show exist.
- The React, Vue, Svelte, Solid and Angular samples are files in
  `../examples/framework-interop-conformance/src/samples/`, which the pages read between
  `docgen-example` markers. See "Documentation samples" in that example's README.

## Navigation

`src/nav.mjs` lists the pages in sidebar order, grouped (Start, Concepts, Guides, Coming from,
Components, Reference). It is the one place a page is listed:

- To add a page, write `src/pages/<slug>.astro` and add one line to its group in `src/nav.mjs`:
  `{ href: '/<slug>/', title: 'Title' }`. A page that belongs under another goes in that entry's
  `children`. The sidebar and the previous/next links at the foot of each page follow the order of
  the list.
- `astro build` fails when a page under `src/pages/` is not in the list, or an entry has no page
  (`scripts/lib/docs-nav.mjs`, run from `astro.config.mjs`; `scripts/docs-nav.test.mjs` runs the
  same check in `pnpm run test:guards`). The generated pages `api/**` and `404` are the exception.
  The generated `tutorial`, `tokens` and `override-contract` pages are listed like any other.
- The component pages are listed too, but not by hand: `scripts/lib/component-pages.mjs` builds the
  "Components" groups of the sidebar from the gallery's sections and `src/nav.mjs` imports them, so
  a new gallery section adds its page and its sidebar entry together.
- The generated API pages are not listed one by one, and neither are the conformance pages of the
  single components. For a route under `SECTIONS` in `src/nav.mjs` the sidebar marks the "API
  Reference" or the "Conformance of the components" entry as the current section.
- "On this page" is generated from a page's `h2` and `h3` headings when it has three or more `h2`
  (`scripts/lib/page-contents.mjs`, called from `src/layouts/DocsLayout.astro`); a page writes no
  list of its own.
- "Edit this page" links to the page's file under `site/src/pages/`. A generated page links to the
  file it is built from, which its generator writes into the page's `source` frontmatter.
- On a narrow screen the sidebar and the contents collapse into `<details>` elements, so they work
  without a script.

## Search

The header of every page has a search box (`src/components/Search.astro`). Its index is built by
[Pagefind](https://pagefind.app/): `npm run build` runs `pagefind --site dist` after `astro build`,
so `pnpm build:site` writes `dist/pagefind/`. Pagefind indexes only the content of
`<main data-pagefind-body>`, set in `src/layouts/DocsLayout.astro`: the sidebar, header and footer
are not indexed, and neither is the 404 page. Guide pages carry `data-pagefind-weight="5"` on
`<main>`, so they rank above the generated API pages (default weight 1). The index is not written
by `astro dev`; the box says so there.

The box is a labelled search field with a list of links: Tab reaches it, ArrowDown and ArrowUp move
through the results, Escape clears it. Without JavaScript the form is hidden and a link to
`/llms.txt`, the plain-text list of the pages, takes its place. `public/_headers` allows the
index's WebAssembly with `'wasm-unsafe-eval'` in `script-src`.

`pnpm run check:docs-search` (CI's `docs-site` job, after `build:site`) serves `dist/` in Chromium
and searches for `SB201`, `keyedRepeat` and `createLocalStore`, then clicks results with the mouse
in Chromium, Firefox and WebKit. CI's `macos-webkit-keyboard-off` job runs it again on macOS, because only macOS
WebKit, like Safari, leaves a clicked link unfocused. `check:docs-site-build-output` fails when the
index is missing from `dist/`.

No page scrolls sideways at 320px: long words break inside `<main>`, and each table and code block
scrolls in its own focusable box (the layout wraps tables, so a page writes a plain `<table>`).
`pnpm run check:docs-reflow` (CI's `docs-site` job, after `build:site`) loads every page of `dist/`
in Chromium and fails on sideways scroll at 320px and on an axe `target-size` or
`scrollable-region-focusable` violation at 320px or 1280px.

`pnpm run check:types:site` (CI's `docs-site` job) type-checks the `.astro` files, their inline
scripts included. `astro build` does not. `tsc` reads the files through
`@astrojs/ts-content-mapper`, set up in `tsconfig.json`.

A page must give `DocsLayout` a `description`, one plain sentence; a page without one fails the
build with a message naming it. A generated Markdown page gets it from its frontmatter.

## How do I…? and the glossary

Both pages render data modules, so their entries live in one place:

- `scripts/lib/how-do-i.mjs` holds the rows of `/how-do-i/` (need, guide, example, export). The same rows
  are stamped into the "What the framework handles for you" table of both StateBloom skill copies by
  `scripts/gen-statebloom-how-do-i.mjs`, which `node scripts/check-statebloom-generated.mjs` runs: the
  check fails when a skill copy's table differs from the rows. Edit a row in the module, then run the
  check with `--write`.
- `scripts/lib/glossary.mjs` holds the entries of `/glossary/`: a stable `id` (the anchor, linked as
  `/glossary/#<id>` from a term's first use on each hand-written page), one or two sentences and the page
  that teaches the term.
- `scripts/lib/link-check.mjs` fails the build (`astro.config.mjs`, at the start of `astro build`) and
  `pnpm run test:guards` (`scripts/link-check.test.mjs`) when an entry links a page or anchor that does
  not exist, naming the entry. It resolves against the sources (`src/pages/`, and the repository for
  example files), not `dist/`.

## Links, moved sections and page length

`pnpm run check:docs-site-build-output` (after `build:site`) resolves every internal link of every
built page against `dist/`: a path must be a built file, and a `#fragment` an element id of that
page. Links into `gallery/` are checked for the file only, and the gallery's own pages are not read.
It checks the `https://docs.statebloom.dev/…` addresses in `llms.txt`, both skill copies, every
package README and `AGENT_GUIDE.md`, and `diagnostic-registry.ts` the same way.

When a section moves to another page, keep its old anchor: add an entry to
`scripts/lib/moved-anchors.mjs` and place `<MovedSections page="/old/" />` at the foot of the old
page. It lists the moved sections under their old ids, and its script forwards an old `#id` link to
the new place.

The hand-written pages of the Start, Concepts and Guides groups may hold at most 1,500 words of prose
(the text of `<main>` without code blocks): the layout marks them with `data-word-limit` and the same
check fails a longer one. A topic that does not fit gets a page of its own. The conformance pages have
the same limit.

## Markdown copies

Every built HTML page has a Markdown copy next to it: `/concepts/` is also at `/concepts.md`, the
home page at `/index.md`. `npm run gen:md-mirrors` (`scripts/gen-markdown-mirrors.mjs`) writes them
after `astro build`, in two passes:

- A page authored as Markdown (the tutorial, the token reference, the override contract and the
  generated `api/**` pages) is copied as written, with its frontmatter replaced by a `title`, `url`
  and `description` block.
- Any other page, the hand-written `.astro` ones, has its built `<main>` converted by
  [`turndown`](https://github.com/mixmark-io/turndown) with its GFM plugin
  (`scripts/lib/html-to-markdown.mjs`), and gets the same block, taken from the page's `<title>`
  and description. `pnpm run test:site` tests the conversion. Tables stay tables (a cell is one
  line, with `|` escaped), code blocks are fenced, and a link to a path on the site, or to a
  heading of the page, is written as an absolute URL. The sidebar, "On this page", edit link and previous/next links are outside `<main>`, so they
  are not in the copy. A page needs no extra wiring.

`404.html` and `gallery/` (the component gallery's own app) have no copy. `src/layouts/DocsLayout.astro`
adds `<link rel="alternate" type="text/markdown">` to every page in `src/nav.mjs` and every route
under `SECTIONS`, and `npm run gen:llms-full` reads the copies to write `dist/llms-full.txt`.
`check:docs-site-build-output` fails when an HTML page in `dist/` has no copy. Pagefind indexes only
HTML, so the `.md` files are not in the search index. `/agents/` tells readers about all of this.

`turndown` and `turndown-plugin-gfm` are `devDependencies` pinned to exact versions, like the other
site dependencies; each locked version is past the 7-day release-age cooldown that
`pnpm-workspace.yaml` sets for the workspace.

## Component gallery

`/components/` (`src/pages/components.astro`) is the index of the component pages (see "Component
pages" below) and links the whole gallery at `/gallery/`. The gallery is the workspace package
`examples/gallery`; `scripts/sync-gallery.mjs` copies its build to `public/gallery/`, which Astro
ships as `gallery/index.html`. The index is at `/components/` because `/gallery/` is taken by the
copied files. Each component page embeds `/gallery/?section=<id>`: the gallery with that one demo
and none of its own page chrome (`examples/gallery/README.md`). `src/components/DemoControls.astro`
adds theme and direction controls to that frame and grows it to fit the demo.

## Security headers

`public/_headers` sends a Content-Security-Policy, `X-Content-Type-Options: nosniff` and a
`Referrer-Policy` on every response, and `frame-ancestors 'self'` so only this site frames
`/gallery/`. The policy has no `'unsafe-inline'` for scripts, so a page script is a bundled
`<script>` (Astro writes it to `/_astro/`) and not `<script is:inline>`; `astro.config.mjs` stops
Astro inlining small scripts and stylesheets for the same reason. A script that must stay inline needs
its `'sha256-...'` in the `script-src` of `_headers`. `check:docs-site-build-output` fails when a built
page has an inline script, `<style>` element or event-handler attribute the policy does not cover, and
prints the hash to add. The policy was checked against the built files only. Browser checks against
a deployed copy have not been run.

## Deploy

The site is served by the Cloudflare Pages project `statebloom-docs` at
`https://docs.statebloom.dev`. The Deploy docs workflow (`.github/workflows/deploy-docs.yml`) runs
on every push to `main` and on a manual dispatch; it builds the site as CI does and uploads
`dist/`. `CONTRIBUTING.md`, "Deploying the docs", lists what it needs.

## Component pages

`npm run gen:components` (`scripts/gen-component-pages.mjs`) writes `src/pages/components/<id>.md`
(gitignored), one page for each module in `examples/gallery/src/sections/`, grouped as
`examples/gallery/src/catalog.ts` groups them. A page has:

- the section's title and summary, a live demo, the import line and the keyboard table, all from the
  section module. The demo is an iframe onto `/gallery/?section=<id>`, which shows that one section
  of the built gallery;
- for each custom element the section shows, the attributes, properties, events, slots, CSS parts and
  `:state()` names from `packages/{ui,view}/custom-elements.json`, and, for the `@statebloom/ui`
  elements, the `data-*` names, custom properties and sizes from the styling-hooks table in
  `packages/ui/README.md`;
- for each export the section documents (the template functions the manifests do not list, the
  `define*` functions, the options and configuration types), the signature and doc comment, read the
  way `gen:api` reads them.

A section module does not say which elements it shows, so `COMPONENT_MAP` in
`scripts/lib/component-pages.mjs` does: per section id, the elements, the exports (by module), the
related sections and the demo height. `gen:components` fails, naming the section, element or export,
when a gallery section or a manifest element has no entry, when an entry names an element or
section that does not exist, or when a listed export is missing or has no doc comment.
`scripts/component-pages.test.mjs` checks the same rule in `pnpm run test:guards`. To add a
component page, add the section module and one `COMPONENT_MAP` entry.

## Conformance pages

`npm run gen:conformance` (`scripts/gen-conformance-pages.mjs`) writes `src/pages/conformance/`
(gitignored) from the records in `packages/ui/conformance/`: the index at `/conformance/`, the
accessibility conformance report at `/conformance/report/` once a release has one, and
`/conformance/<id>/` for each gallery section, which its component page links to. The text is in
`scripts/lib/conformance-pages.mjs`. What a page says was done, by whom and when is computed from the
entries, so a new entry, a person's included, appears without a change to the site. The
`check:accessibility-claims` guard holds the wording of the whole site to the same records.
