# StateBloom

<!-- generated:definition -->

StateBloom helps you build interfaces using web standards. Ready-made components can be used alone or inside React, Vue, and other frameworks.

<!-- /generated:definition -->

> **Pre-release:** nothing is on npm yet. [Getting Started](https://docs.statebloom.dev/getting-started/)
> says what works from a source checkout.

This README follows the order of the [docs home page](https://docs.statebloom.dev/).

## A component

A counter written with `defineView`, taken from the demo source
[`examples/devtools-demo/src/hello-counter.ts`](examples/devtools-demo/src/hello-counter.ts), which
`hello-counter.test.ts` tests. The element renders into light DOM and the template reads the `count`
signal, so a click updates the text.

<!-- generated:counter-sample -->

```ts
import { defineView, html, signal } from '@statebloom/view';

export const HelloCounter = defineView({
  tag: 'sb-hello-counter',
  state: () => ({ count: signal(0) }),
  template: ({ count }) => html`
    <button type="button" @click=${() => count.set(count() + 1)}>count is ${count()}</button>
  `,
});
```

<!-- /generated:counter-sample -->

## Start here

- **Install:** [Getting Started](https://docs.statebloom.dev/getting-started/) renders your first
  element from a source checkout.
- **Tutorial:** [build one component](https://docs.statebloom.dev/tutorial/), then take over its code
  line by line.
- **Components:** [ready-made, styled pieces](https://docs.statebloom.dev/components/), each with a
  live demo.
- **Coming from a framework:**
  [React](https://docs.statebloom.dev/coming-from-react/),
  [Vue](https://docs.statebloom.dev/coming-from-vue/),
  [Svelte](https://docs.statebloom.dev/coming-from-svelte/),
  [Angular](https://docs.statebloom.dev/coming-from-angular/) or
  [Solid](https://docs.statebloom.dev/coming-from-solid/). Then
  [Where's context?](https://docs.statebloom.dev/context/)
- **Coding agents:** [what ships for an agent](https://docs.statebloom.dev/agents/), its feedback
  loop and a starter prompt.

[Concepts](https://docs.statebloom.dev/concepts/) describes the model without assuming a framework.

## Why use it

- **An agent can fix its own mistakes.** A mistake StateBloom can detect raises a coded diagnostic
  that names the fix. [See a captured exchange](https://docs.statebloom.dev/agents/#loop).
- **Adopt one element at a time.** A StateBloom element is a custom element an existing app renders
  like any other tag,
  [tested inside eight hosts](examples/framework-interop-conformance): plain DOM, React, Vue, Svelte,
  Solid, Angular, Lit and Preact.
- **Leave one component at a time.** The [tutorial](https://docs.statebloom.dev/tutorial/) ejects a
  component into a hand-written `HTMLElement` subclass that you own.
- **More than a renderer.** The same repository ships styled components, a local store that syncs to
  your server, a router, devtools and testing helpers. [Packages](#packages) lists them all.
- **Small, and runs without a build.** The lean entry, `@statebloom/view/view`, has a budget of
  <!-- generated:view-entry-budget -->15,950<!-- /generated:view-entry-budget --> bytes minified and
  gzipped, which `pnpm check:size-budget` enforces in CI, and
  [`no-build.html`](packages/create-statebloom/template/no-build.html) runs the counter with no
  bundler.

## Is StateBloom right for you?

Use StateBloom when:

- you want components that any page or framework renders as standard elements;
- you want UI components, a local store and a router from one project;
- coding agents write your code and people review it;
- you can take a pre-release dependency.

Pick something else when:

- you need server rendering or hydration: Solid, SvelteKit, or Lit with its SSR package;
- you publish a design system to other frameworks and want Shadow DOM encapsulation: Lit;
- you already have a Preact or React app and only want signals: Preact Signals;
- edits from several people must merge automatically: a CRDT library such as Yjs or Automerge;
- you need a stable, published release today.

[Compared with Lit, Solid and Preact Signals](https://docs.statebloom.dev/comparison/) gives the
reasons for each.

## Packages

| Package                   | Purpose                                                                 |
| ------------------------- | ----------------------------------------------------------------------- |
| `@statebloom/core`        | `Result`, branded identifiers and parse helpers every package builds on |
| `@statebloom/boundaries`  | Types-only contracts between a store, its projections and its commands  |
| `@statebloom/observe`     | Redacted tracing and observability primitives for boundary layers       |
| `@statebloom/view`        | Signals and the custom-element renderer that draws StateBloom views     |
| `@statebloom/local-first` | Local store with optimistic writes that sync to a server                |
| `@statebloom/router`      | Framework-neutral Navigation API router                                 |
| `@statebloom/ui`          | Styled component catalog on top of `@statebloom/view`                   |
| `@statebloom/devtools`    | Dev-only inspector, render HUD and time-travel panel                    |
| `@statebloom/testing`     | Component testing kit for custom elements                               |
| `@statebloom/vite-hmr`    | Vite plugin for state-preserving `defineView` hot reload                |
| `create-statebloom`       | Project scaffolder (`npm create statebloom`)                            |
| `statebloom-lint-preset`  | oxlint config and ast-grep rules for StateBloom authoring patterns      |

## Accessibility features

<!-- generated:accessibility-features -->

This table describes what is tested in the components. An app built with them must still be tested itself. No person who uses a screen reader has reviewed them yet.

| Feature                         | Status                                                                                                                                                                                                    | How it is checked                                                                                                                                                                                               | How often                                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| VoiceOver with Safari           | tested with open bugs [#466](https://github.com/statebloom/statebloom/issues/466) [#467](https://github.com/statebloom/statebloom/issues/467) [#470](https://github.com/statebloom/statebloom/issues/470) | A script drives VoiceOver through each component and compares what is spoken.                                                                                                                                   | Started by hand after a component changes. Required for a release.                                                                                     |
| NVDA with Firefox and Chrome    | tested                                                                                                                                                                                                    | A script drives NVDA through each component in both browsers and compares what is spoken.                                                                                                                       | Started by hand after a component changes. Required for a release.                                                                                     |
| Keyboard                        | tested                                                                                                                                                                                                    | The gallery check presses Tab through the components and opens each overlay from the keyboard, in Chromium, Firefox and WebKit. An AI agent reviews keyboard use, focus order and visible focus; no person has. | Every pull request that changes more than documentation, and every push to `main`. Review: repeated after a component changes. Required for a release. |
| Sufficient contrast             | tested                                                                                                                                                                                                    | axe measures text contrast in every theme, and the gallery check measures field edges, highlighted rows and separator lines. An AI agent reviews other non-text contrast; no person has.                        | Every pull request that changes more than documentation, and every push to `main`. Review: repeated after a component changes. Required for a release. |
| Dark interface                  | tested                                                                                                                                                                                                    | The same axe and contrast checks run in each dark theme.                                                                                                                                                        | Every pull request that changes more than documentation, and every push to `main`.                                                                     |
| Larger text                     | partly tested                                                                                                                                                                                             | The gallery check covers page zoom (no sideways scrolling at 320 CSS pixels wide) and wider text spacing. Enlarging the text alone to 200% is not checked.                                                      | Every pull request that changes more than documentation, and every push to `main`.                                                                     |
| Narrow screens                  | tested                                                                                                                                                                                                    | At 320 CSS pixels wide, nothing may scroll sideways, left to right or right to left.                                                                                                                            | Every pull request that changes more than documentation, and every push to `main`.                                                                     |
| Target size                     | tested                                                                                                                                                                                                    | Each enabled control or its label measures at least 24 by 24 CSS pixels, or has enough space around it.                                                                                                         | Every pull request that changes more than documentation, and every push to `main`.                                                                     |
| Meaning without color alone     | tested                                                                                                                                                                                                    | An AI agent reviews each component (criterion 1.4.1); no person has.                                                                                                                                            | Repeated after a component changes. Required for a release.                                                                                            |
| Reduced motion                  | partly tested                                                                                                                                                                                             | Unit tests cover the animation controller, accordion, drawer, progress bar, select and skeleton. No check covers every component. See [#477](https://github.com/statebloom/statebloom/issues/477).              | Every pull request and every push to `main`.                                                                                                           |
| Windows high contrast           | partly tested                                                                                                                                                                                             | The gallery check emulates forced colors and checks focus outlines and shown states. Other parts of the components are not checked. See [#477](https://github.com/statebloom/statebloom/issues/477).            | Every pull request that changes more than documentation, and every push to `main`.                                                                     |
| Voice Control                   | not tested                                                                                                                                                                                                | Nothing runs Voice Control. An AI agent reviews label in name only (criterion 2.5.3); no person has.                                                                                                            | Repeated after a component changes. Required for a release.                                                                                            |
| Captions and audio descriptions | not applicable                                                                                                                                                                                            | The components ship no audio or video.                                                                                                                                                                          | Every pull request and every push to `main`.                                                                                                           |

A release is blocked while a screen reader or review result is missing, older than the component's code, or still open without the owner's approval. A result stays valid while that code is unchanged. A recorded failure with a filed bug does not block a release. [Results for each component](https://docs.statebloom.dev/conformance/).

<!-- /generated:accessibility-features -->

## The host app

Some READMEs, guides and code comments mention the host app. It is the application StateBloom was
extracted from and that still consumes it. Its source is not part of this repository, so a mention
names a consumer that exists but that you cannot open: read it as an example of one application using
the package. Do not depend on it.

## Layout

```
packages/<name>/   one directory per package
examples/          runnable example consumers
site/              documentation site (a separate npm project; see site/README.md)
scripts/           pack, scaffold and browser conformance checks
```

## Develop

Requires Node `^22.18 || ^24 || >=26` and pnpm 11 (`corepack enable` picks up the pinned version).
The `statebloom-lint-preset` tests need the [`ast-grep`](https://ast-grep.github.io) CLI on `PATH`,
and the browser tests need Playwright's Chromium, Firefox and WebKit (some launch all three).

```bash
pnpm install
pnpm exec playwright install chromium firefox webkit
pnpm build          # every package and example, in dependency order
pnpm test           # build, then each package's and example's tests
pnpm lint
pnpm fmt:check
pnpm check          # every CI gate except the browser-conformance and docs-site jobs
```

`pnpm check` runs, in order: `fmt:check`, `lint`, the prose, generated-files and guard checks,
`test:guards`, `pnpm test` and `pack:check`. The guards job runs `check:audit` against the registry,
so it needs network access.

One package with the workspace packages it depends on:

```bash
pnpm --filter '@statebloom/view...' build
pnpm --filter '@statebloom/view...' test
```

The `...` suffix selects the package and everything it depends on. A package's tests resolve those
dependencies through their built `dist/` output, so skipping the build step runs them against
whatever build is on disk, which may be stale. `pnpm --filter @statebloom/view test` alone runs only
that package's tests, against the dependencies' current `dist/`.

Generated files (`API.md` in five packages, the API pages, `help-exports.json`, the counts stamped
into `site/public/llms.txt` and the view README, and the definition of StateBloom stamped into this
README, `site/public/llms.txt` and the view README, with this README's code sample and
size budget, and its table of accessibility features): `pnpm gen:docs` regenerates them and `pnpm check:generated` fails when a committed one is
stale; CI runs the check on every push and pull request. The definition's one source is
`site/scripts/lib/intro.mjs`; the docs pages render it from there.

Prose: `pnpm check:prose` fails when a document has more em-dashes per 1,000 words, or more
boilerplate constructions, than its ceiling in `scripts/statebloom-prose-baseline.json`. A new document
is held to the limit named in `scripts/lib/statebloom-prose.mjs`. After improving a document,
`node scripts/check-statebloom-prose.mjs --update-baseline` lowers its ceiling and never raises one.
CI runs the check on every push and pull request.

Browser conformance: six checks build `@statebloom/view` and its workspace dependencies and run in
real browsers. `pnpm check:native-upgrade` loads a fixture page in Chromium, Firefox and WebKit that
gives an element properties and children before its definition arrives and checks the browser's own
upgrade keeps them. `pnpm check:framework-interop` runs the shared interop specification against eight
host frameworks in the same three engines. `pnpm check:island` packs `@statebloom/ui` and checks in
Chromium that the no-build island hydrates, styles and validates with only an import map.
`pnpm check:create-statebloom-nobuild` loads the shipped no-build page in Chromium against the built
`@statebloom/view/view` entry, checks that the counter increments and that the page never requests
`@floating-ui/dom` or `motion`. `pnpm check:gallery` builds the component gallery and checks every theme in Chromium, Firefox and WebKit (CI also runs WebKit on macOS, the engine Safari uses): the theme applies, every section renders, the console is clean, and axe's WCAG 2.0, 2.1 and 2.2 A and AA rules, which test part of the standard, report no violation on the page or in any overlay a demo opens. It also checks keyboard operation, reflow, target size, text spacing, forced colors and right-to-left layout (`examples/gallery/README.md`).
`pnpm smoke:create-statebloom` packs the packages, scaffolds a new app from them and runs it.
They need `pnpm exec playwright install chromium firefox webkit`. CI runs them in separate jobs on every push and
pull request: `browser-checks` runs `check:native-upgrade`, `check:framework-interop`, `check:island`,
`check:create-statebloom-nobuild` and `check:benchmark-counts` ([benchmarks/README.md](benchmarks/README.md)); `gallery` runs `check:gallery` in Chromium, Firefox and WebKit; `smoke` runs
`smoke:create-statebloom`. The macOS WebKit jobs run `check:gallery` again, with Safari's keyboard navigation on
and off.

Before a release: `pnpm pack:check` and `pnpm pack:check:testing` pack the packages and install the
tarballs into a scratch consumer (it regenerates the docs it bundles first, so nothing has to be generated beforehand); `pnpm smoke:create-statebloom` scaffolds and runs a new app.

Publishing: `pnpm release` runs `pnpm pack:check`, stops while a package meant to publish is still
private or depends on a workspace package that will not publish, and only then runs
`pnpm changeset publish`. [CONTRIBUTING.md](CONTRIBUTING.md#releasing) describes each step.

## License

[Apache License 2.0](LICENSE). Each package carries its own `LICENSE` and `NOTICE`.

## Contributing

Contributions are accepted under the Developer Certificate of Origin: sign off every commit with
`git commit -s`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Security

Report a vulnerability privately; never open a public issue for one. [SECURITY.md](SECURITY.md)
says how and what is in scope.
