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

- **Install:** [Getting Started](https://docs.statebloom.dev/getting-started/) makes a small styled
  application from a source checkout, or a minimal project to learn on.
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
- **Small, and runs without a build.** The root entry, `@statebloom/view`, has a budget of
  <!-- generated:view-entry-budget -->20,150<!-- /generated:view-entry-budget --> bytes minified and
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

The worker store of `@statebloom/local-first` is experimental:
[what may change](packages/local-first/README.md#the-worker-store-is-experimental).

## Accessibility features

<!-- generated:accessibility-features -->

This table describes what is tested in the components. An app built with them must still be tested itself. No person who uses a screen reader has reviewed them yet.

| Feature                         | Status                                                                                                                                                                                                                                                                        | Checked by                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| VoiceOver with Safari           | tested with open bugs [#1033](https://github.com/statebloom/statebloom/issues/1033) [#1034](https://github.com/statebloom/statebloom/issues/1034) [#1035](https://github.com/statebloom/statebloom/issues/1035) [#1037](https://github.com/statebloom/statebloom/issues/1037) | Script driving VoiceOver                 |
| NVDA with Firefox and Chrome    | tested with open bugs [#506](https://github.com/statebloom/statebloom/issues/506) [#1036](https://github.com/statebloom/statebloom/issues/1036)                                                                                                                               | Script driving NVDA                      |
| VoiceOver on iOS                | not tested                                                                                                                                                                                                                                                                    | -                                        |
| TalkBack                        | not tested                                                                                                                                                                                                                                                                    | -                                        |
| JAWS                            | not tested                                                                                                                                                                                                                                                                    | -                                        |
| Narrator                        | not tested                                                                                                                                                                                                                                                                    | -                                        |
| Keyboard                        | partly tested: some results are missing                                                                                                                                                                                                                                       | Automated, 3 browser engines; AI review  |
| Sufficient contrast             | partly tested: some results are missing                                                                                                                                                                                                                                       | Automated, every theme; AI review        |
| Dark interface                  | partly tested: some results are missing                                                                                                                                                                                                                                       | Automated                                |
| Larger text                     | partly tested: some results are missing                                                                                                                                                                                                                                       | Automated                                |
| Narrow screens                  | partly tested: some results are missing                                                                                                                                                                                                                                       | Automated                                |
| Target size                     | partly tested: some results are missing                                                                                                                                                                                                                                       | Automated                                |
| Meaning without color alone     | tested                                                                                                                                                                                                                                                                        | AI review only                           |
| Reduced motion                  | partly tested: some results are missing                                                                                                                                                                                                                                       | Automated, 3 browser engines             |
| Windows high contrast           | partly tested: some results are missing                                                                                                                                                                                                                                       | Automated, emulated in 2 browser engines |
| Voice Control                   | not tested                                                                                                                                                                                                                                                                    | -                                        |
| Voice Access                    | not tested                                                                                                                                                                                                                                                                    | -                                        |
| Switch Control                  | not tested                                                                                                                                                                                                                                                                    | -                                        |
| Switch Access                   | not tested                                                                                                                                                                                                                                                                    | -                                        |
| Screen magnifiers               | not tested                                                                                                                                                                                                                                                                    | -                                        |
| Captions and audio descriptions | not applicable                                                                                                                                                                                                                                                                | No media shipped                         |

A review result, or one of NVDA or VoiceOver on macOS, can be older than the code on `main`; a release cannot be made with one that is. A release is also blocked while one of these is missing or untested, and by any failed result, unless the owner has approved it. The other assistive technologies hold no release back until they fail. [Results for each component](https://docs.statebloom.dev/conformance/).

<!-- /generated:accessibility-features -->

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
and the browser tests need Playwright's Chromium, Firefox and WebKit (some launch all three). One of
them opens a Firefox window for a few seconds, so on Linux without a display run the tests under
`xvfb-run -a`.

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
`pnpm check:create-statebloom-nobuild` packs the scaffolder and loads the new project's no-build page in
Chromium, Firefox and WebKit under the page policy, checks that the counter increments and that the page
requests nothing from another origin. `pnpm check:gallery` builds the component gallery and checks every theme in Chromium, Firefox and WebKit (CI also runs WebKit on macOS, the engine Safari uses): the theme applies, every section renders, the console is clean, and axe's WCAG 2.0, 2.1 and 2.2 A and AA rules, which test part of the standard, report no violation on the page or in any overlay a demo opens. It also checks keyboard operation, reflow, target size, text spacing, forced colors and right-to-left layout (`examples/gallery/README.md`).
`pnpm smoke:create-statebloom` packs the packages, scaffolds the application and the `--minimal` project from them and runs both.
They need `pnpm exec playwright install chromium firefox webkit`. CI runs them in separate jobs on every push and
pull request: `browser-checks` runs `check:native-upgrade`, `check:framework-interop`, `check:island`,
`check:create-statebloom-nobuild`, `check:benchmark-counts` and `bench:interactions --smoke` ([benchmarks/README.md](benchmarks/README.md)); `gallery` runs `check:gallery` in Chromium, Firefox and WebKit; `smoke` runs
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
