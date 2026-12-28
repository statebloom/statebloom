# statebloom-lint-preset

The oxlint config, the ast-grep rule pack and the template check for StateBloom's view-layer authoring
patterns, so the framework itself "teaches you the pattern" instead of every app that adopts StateBloom having to
reinvent the same checks locally.

## Why oxlint + ast-grep

This repository lints with `oxlint` (see the root `oxlint.config.ts`), so the preset plugs in there
directly: no ESLint flat-config translation layer and no second lint engine to keep in sync.
`ast-grep` (0.44.0+) is a single static binary with no Node runtime dependency, which matters for a
preset that other, non-Node StateBloom consumers might one day want to run standalone.

Most of this package is pure YAML (ast-grep rules), plain `.mjs` (the template check) and a `.jq` script,
with no build step. The one
exception is `oxlint/preset.ts` (oxlint config, `typescript/no-explicit-any`): oxlint's own TS/JS
config loader can execute the raw `.ts` source directly via Node's native type-stripping when
imported by relative path (as this repo's own root `oxlint.config.ts` does) — but Node refuses
to strip types for any module resolved through a `node_modules` segment
(`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`), which is exactly how a real, non-workspace install
of this package resolves a bare-specifier deep import like `statebloom-lint-preset/oxlint/preset.js`.
So `oxlint/preset.ts` does have a `tsc` build (`dist/oxlint/preset.js` +
`dist/oxlint/preset.d.ts`), routed via this package's `exports` map — bare-specifier consumers
(e.g. `create-statebloom`'s template) get the compiled JS; relative-path consumers keep importing the
`.ts` source directly, unaffected.

The repo pins `ast-grep` as the root devDependency `@ast-grep/cli` (0.51.3 or later; it honours `// ast-grep-ignore`). `pnpm run` puts `node_modules/.bin` first on `PATH`, so the repo's scripts, and the justfile recipes that call them, use that pinned binary and never a system one.

## Template check

`statebloom-templates` checks what `tsc` does not look into: the markup of `` html`...` `` templates.

```bash
npx --no statebloom-templates         # reads ./tsconfig.json
npx --no statebloom-templates -p app  # reads app/tsconfig.json
```

It reports an unknown tag, attribute, property or event, a value or an attribute text of the wrong type,
a listener for another event type, and a tag whose declaring module the file does not import. An import
that TypeScript erases does not count: `import type`, `export type … from` and, without
`verbatimModuleSyntax`, an import or re-export whose names all carry `type`. A finding
has the form `file(line,column): error <rule>: <message>`. The exit status is 0 without a finding, 1 with
one, and 2 when the check could not run. It needs `typescript` 6 or later, `@ast-grep/cli` and
`@statebloom/view` in the project. A comment with `statebloom-templates-ignore` on the line above a
finding, or above its template, keeps the line.

**How it works.** `templates/rewrite.mjs` turns each binding into a typed call, on the same line:
`` html`<sb-button .label=${text}>` `` gets `$.property<'sb-button', 'label'>(text)` around the value.
`templates/check.mjs` writes the result into a temporary copy of the project, runs the project's own
`tsc` there, and maps each error back. The types are `TemplateChecks` in `@statebloom/view/element`
(`packages/view/src/template-checks.ts`). They read `HTMLElementTagNameMap` and the declaration of each
element, so there is no list of elements to keep.

A name comes from the type of the element:

- A `defineView` element and every element of the library declare their attributes and events.
- Any other custom element has an attribute for each property it adds, in kebab case. For an attribute
  without a property, add the member `templateSurface` with `AttributesWithoutProperty`, both from
  `@statebloom/view/element`.
- An event of another library goes on `HTMLElementEventMap`.

**What it does not check.** The attribute text of a native element (`<button type="buton">`), the
attributes of SVG and MathML, a value that only exists at run time, `.tsx` files, and a template whose
tag function is not called `html`, `svg` or `mathml`. A path alias from `imports` in `package.json` turns
the check for a missing import off for the files that reach it.

**Why it is not `lit-analyzer`.** The scaffold used `lit-analyzer` and `ts-lit-plugin` before. Measured on
2026-12-27 with `lit-analyzer` 2.0.3:

- It cannot read a type that is derived from another one. It reported every declared attribute and
  property of the library's elements, and of a component typed with `ElementOf<typeof View>`, as
  unknown.
- It loads the classic compiler API, which the `typescript` 7 package does not have. It held the scaffold
  on TypeScript 6.
- Its last release is from January 2024.

These were considered in its place:

- _Generated interfaces that `lit-analyzer` can read._ They would cover the library. A component
  of the application would still need a copy written by hand in place of `ElementOf`. The other two
  points stay.
- _A check over the manifests, or more ast-grep rules._ Both see names and no types, and neither sees a
  component of the application.
- _A TypeScript 7 content mapper._ It would show findings in the editor. TypeScript 7.1 refuses one for
  `.ts` files.
- _`ts7-lit-analyzer`, a rewrite on the TypeScript 7 API._ It was not published on npm and had one
  contributor. Look at it again when it has a release: it aims at an editor extension, which this check
  does not have.

What was lost with `ts-lit-plugin` is the finding in the editor while you type. The scaffold has a VS Code
task that puts the findings into the Problems panel instead.

## Rules

### `mount-host-compose` (ast-grep, `rules/mount-host-compose.yml`)

**Pattern doc:** [ADR-0006 — Reactive Controller protocol + scoped registry](../../adrs/0006-reactive-controller-protocol-scoped-registry.md).

Any exported top-level `mount<Name>(...)` function is the ADR's "imperative façade" — the stable
entry point a caller uses to wire up a stateful, composed view. The façade must not hand-roll its
own subscribe/render/teardown lifecycle; it must compose `MountHost` (directly, via
`new MountHost(...)`, or through a primitive that already does), so every consumer gets the same
correctness guarantees the protocol exists to provide, instead of a bespoke copy of the pattern that
can silently regress (the exact class of bug — an async-rebuild race — ADR-0006 cites as motivation).

The rule checks only a file that imports `MountHost` or `ReactiveController` from
`@statebloom/view/controllers`. Such a file has opted into the protocol. A file without either import,
for example an app that builds its components with `defineView`, can export `mount*` helpers without a report. In a checked file the rule matches the
violation directly: an exported `mount*` function whose entire body never
references the `MountHost` identifier. A function that only creates a custom element with
`document.createElement(...)`, configures it and appends it (`append`/`appendChild`, with no
`effect(...)` of its own) is exempt: the element's class owns its `MountHost`. The rule's code is
SB106. The rule has no allowlist: a helper of your own that owns a
`MountHost` does not satisfy it, because the `mount*` function calling it never names `MountHost`.
For such a function, put `// ast-grep-ignore: mount-host-compose` on the line above it.

**Tested via `ast-grep test`** (`rule-tests/mount-host-compose-test.yml` +
`rule-tests/__snapshots__/`): a direct-`MountHost` composition and a non-`mount*` export are the
`valid` (non-firing) fixtures, as is a `mount*` export in a file with no `MountHost` or
`ReactiveController` import; the hand-wired `push()`/manual-teardown pattern in a file with that
import is the `invalid` (firing) fixture.

### `custom-element-registration` (ast-grep, `rules/custom-element-registration.yml` +

`rules/custom-element-registration.tsx.yml`)

**Pattern doc:** the MDN [`CustomElementRegistry.define()`](https://developer.mozilla.org/en-US/docs/Web/API/CustomElementRegistry/define)
contract (a second `define()` call for an already-registered name throws `NotSupportedError`). This
is a platform-level fact rather than a framework convention, so it applies to any
custom-element-based app.
Catching it at build time beats finding out reactively, whenever the second `define()` call happens
to execute.

`customElements.define(tagName, ctor)` writes to the one global, page-wide registry. This rule is the
structural half of the guardrail: it identifies every literal-tag registration call site so a
companion aggregator can compare tags across every matched call site, including across files —
and flag any tag registered more than once. That cross-site/cross-file comparison is inherently _not_
expressible as a single ast-grep rule (ast-grep matches within one syntax tree at a time — it has no
"does this literal reappear in another file's match" primitive), so it lives in
`bin/find-duplicate-tags.jq` instead: a small, pattern-agnostic jq aggregator over the concatenated
`ast-grep --json` match arrays.

The `.tsx.yml` companion exists because ast-grep's TypeScript parser silently skips `.tsx` files,
so each rule that has to match `.tsx` ships as a `.tsx.yml` file next to its `.yml`.

A wrapped-registration-helper shape (a project's own `defineWidget(tag, ctor)` that itself calls
`customElements.define(name, ctor)` with a non-literal name) is common but app-specific: this generic
rule only matches the direct, literal-tag call shape. A consumer with its own wrapper adds a second,
local ast-grep invocation for that shape and merges its matches into the same aggregator.
`pnpm run check:element-registration` is a worked example: it scans with this rule plus local
pattern for `defineElement`, and compares the literal tags across every match.

**Tested via `ast-grep test`** for the structural half (`rule-tests/custom-element-registration-test.yml`):
a file with no registration call is `valid`; a file with one literal-tag `customElements.define(...)`
call is `invalid` (it fires as "found a registration site to feed the aggregator", which is no
violation in isolation; see the rule's own header comment). The cross-file duplicate behavior
(the actual violation the guardrail as a whole exists to catch) is exercised end-to-end by the
consuming script's own test coverage instead, since the aggregator, and no single ast-grep
rule, decides "duplicate", per the ast-grep limitation above.

### `no-bare-custom-element-define` (ast-grep, `rules/no-bare-custom-element-define.yml` +

`rules/no-bare-custom-element-define.tsx.yml`)

**Pattern doc:** ADR-0006 §2 (`adrs/0006-reactive-controller-protocol-scoped-registry.md`).

A genuinely different check from `custom-element-registration` above, and no severity bump of it:
`custom-element-registration` is a deliberately non-failing structural marker feeding the cross-file
duplicate aggregator (changing its severity would break that pipeline — see its own section above).
This rule is an actual, error-severity violation: a literal-tag `customElements.define($TAG, $CLASS)`
call site should never be authored directly. `@statebloom/view`'s `defineElement` (`define-element.ts`) is
the single registration authority — it wraps the same platform call with collision handling that is
fail-loud in dev/test and fail-soft (warn, keep the first registration) in production, instead of every
call site hand-rolling its own guard or leaving `customElements.define`'s `NotSupportedError` to throw
reactively on a collision. Call sites should register through `defineElement` directly, or through a
wrapper that itself calls `defineElement` (`defineView`'s `tag` option).

The rule constrains its `$TAG` capture to a string-literal argument (`constraints: TAG: kind: string`)
— the same "is this a literal-tag call" test the duplicate aggregator's own jq filter applies
— so it does not fire on `defineElement`'s own internal
`customElements.define(name, ctor)` call, where the arguments are function parameters instead of
literals: that is the registration authority's own implementation and no call site that should route
through itself. That constraint is the whole exemption: the rule carries no path-based `ignores:` list, so
it behaves the same in this monorepo and in an adopter's project.

**Tested via `ast-grep test`** (`rule-tests/no-bare-custom-element-define-test.yml` +
`rule-tests/__snapshots__/`): no registration call, the authority's own non-literal internal shape, and
a call already routed through `defineElement` are the `valid` (non-firing) fixtures; a literal-tag bare
`customElements.define(...)` call is the `invalid` (firing) fixture.

### `click-on-non-interactive` (ast-grep, `rules/click-on-non-interactive.yml`)

**Pattern doc:** the [Keyboard interaction](https://docs.statebloom.dev/accessibility/#keyboard) section of
the accessibility guide, and WCAG 2.1.1 (Keyboard).

A `@click` binding on a `<div>`, `<li>`, `<span>`, `<article>` or any other element that is not
focusable does nothing for a keyboard or switch user: the element takes no focus and no Enter or Space
press. The rule reports an `@click=` in an `html`/`svg`/`mathml`/`raw` template whose opening tag

- is not natively interactive (`button`, `input`, `select`, `textarea`, `summary`, `label`, `details`,
  `option`, `optgroup`, `audio`, `video`, `iframe`, `embed`, `object`, `datalist`), and
- has none of `role`, `tabindex`, `href` or a key handler (`@keydown`, `@keyup`, `@keypress`) anywhere
  in the same tag, before or after the `@click`, including across `${...}` interpolations.

An `<a>` without an `href` is reported; an `<a href>` is not. A custom element (`<sb-card>`) is never
reported, since it may be focusable on its own. The fix is a `<button>` (or an `<a href>` for
navigation). For another element, a `role` with `tabindex="0"` and a key handler for Enter and Space
makes it operable; the rule accepts any one of those attributes and does not check that they agree.

Severity is `warning`: a click handler on a static element is sometimes a mouse-only shortcut whose
keyboard path is elsewhere (a row that also holds the same action as a button). Put
`// ast-grep-ignore: click-on-non-interactive` on the line above the template to keep one. Like
`inert-key-attribute`, the rule reads the template's literal text pieces with regexes, because ast-grep
does not parse the markup. A tag whose name is itself interpolated (`<${tag} @click=...>`) is not
read, and an attribute value that contains text shaped like an attribute (`title="role=x"`) can hide a
tag. The rule has no SB code.

**Tested via `ast-grep test`** (`rule-tests/click-on-non-interactive-test.yml` +
`rule-tests/__snapshots__/`): `valid` cases are the native interactive elements, a role, tabindex or key
handler in the tag in every position (including across interpolations), a custom element and a
`role` on a neighbouring tag; `invalid` cases are static elements with a `@click`, with and without an
interpolation before it.

### Runtime-footgun rules (ast-grep, `rules/<rule>.yml`)

**Pattern doc:** the public [diagnostics page](https://docs.statebloom.dev/diagnostics/). Each
rule reports a mistake that otherwise shows only at runtime, or not at all. Its message carries the
mistake's stable `SB` code, names the fix, and links the page section for that code; the code and
link come from `@statebloom/view`'s diagnostic registry (`diagnostic-registry.ts`), which lists each
rule file among the code's sources.

| Rule                  | Code  | Severity | Reports                                                                                                       | Fix                                                                       |
| --------------------- | ----- | -------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `bare-signal-read`    | SB201 | error    | `${count}` in an `html`/`svg`/`mathml`/`raw` template, where `count` is declared from `signal()`/`computed()` | `${count()}`                                                              |
| `inert-key-attribute` | SB202 | error    | `key=`, `.key=` or `?key=` in an `html`/`svg`/`mathml`/`raw` template                                         | `keyedRepeat(items, keyFn, itemTemplate)`                                 |
| `signal-polling`      | SB204 | warning  | an inline `setInterval` callback that reads a signal and does not write it                                    | read it in `effect()`, or derive with `computed()`                        |
| `hand-built-overlay`  | SB403 | warning  | `<dialog>`, an overlay `role=`, `aria-modal` or `popover` in a template; `showModal()`                        | `dialog()`/`drawer()` from `@statebloom/ui`, `<sb-popover>`/`<sb-menu>`/… |
| `store-data-any-cast` | SB501 | error    | `as any` or `: any` on a store `project()`/`projectionAt()`/`logAt()` read                                    | type the store (`createLocalStore<Todo>`) or parse the value              |

**Errors and warnings.** A rule is an error when a match is wrong every time it occurs (a bare signal
renders the function, a `key=` reconciles nothing, the store read already has a type). It is a
warning when the pattern has legitimate uses: a periodic timer that reads a signal (an autosave), or
an overlay the library primitives cannot express. `ast-grep scan` fails on an error and reports a
warning without failing. To keep a flagged line, put `// ast-grep-ignore: <rule-id>` on the line
above it (ast-grep 0.51 honors it; the scaffold pins `@ast-grep/cli` ^0.51.3).

**What ast-grep can and cannot see.** ast-grep has no types and does not parse the markup inside a
template, so each rule trades some reach for precision:

- `bare-signal-read` proves a name is a signal from its initializer: a variable declared from
  `signal()` or `computed()` in an enclosing scope, or a `defineView` `state` member. A signal that
  arrives as a prop, an import or a store field is left to the runtime check
  (`SignalStringifiedError`). It skips property, event and boolean bindings (`.x=`, `@x=`, `?x=`),
  which pass the signal on purpose. The one false positive left, also of `signal-polling`, is a
  shadowed name: a parameter or variable that is no signal and reuses the name of a signal declared in
  a scope that encloses it.
- `inert-key-attribute` and `hand-built-overlay` match the template's literal text pieces
  (`string_fragment`) with a regex, and only inside an open tag: `key` for the first, `role`,
  `aria-modal` and `popover` for the second. The same text inside a quoted attribute value is a false
  positive.
- `signal-polling` inspects only a callback written inline; `setInterval(tick, 1000)` is not read.
  A callback that writes the signal it reads (a clock) is a timer and no poll, so it does not fire.
- `store-data-any-cast` matches the store's read methods by name, so another object's `project()`
  matches too.

These rules are `language: TypeScript`, which covers `.ts` files; ast-grep's TypeScript parser does
not read `.tsx`, and a StateBloom template lives in `.ts`.

**Tested via `ast-grep test`** (`rule-tests/<rule>-test.yml` + `rule-tests/__snapshots__/`): each
test file holds `valid` cases that must not fire (the correct form, and the near-misses each rule
is built to skip) and `invalid` cases that must.

### Security rules (ast-grep, `rules/<rule>.yml`)

**Pattern doc:** the [security model](https://docs.statebloom.dev/security/). `render()` refuses a
bound value that would run as script (SB209). These rules report the same mistake before the code
runs, and the import of the lit-html directives that `render()` does not check.

| Rule                      | Code  | Severity | Reports                                                                                                  | Fix                                 |
| ------------------------- | ----- | -------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `event-handler-attribute` | SB210 | error    | a value in an `on*` attribute, such as `onclick=${save}`                                                 | `@click=${save}`                    |
| `unmarked-markup-binding` | SB211 | error    | a value in `srcdoc`, `.srcdoc`, `.innerHTML`, `.outerHTML` or a script's text, without `trustedHtml()`   | a template, or `trustedHtml(value)` |
| `unmarked-script-address` | SB212 | error    | a value in `src`, `href` or `xlink:href` of a `<script>`, without `trustedUrl()`                         | a static address, or `trustedUrl()` |
| `unsafe-directive-import` | SB213 | error    | an import of `unsafeHTML`, `unsafeSVG`, `unsafeMathML` or `unsafeStatic`, from `lit-html` or `lit` paths | a template, or `trustedHtml(value)` |

**URL attributes are left to the runtime.** No rule reports `href=${url}`, `action=${url}`, a frame's
`src` or another URL attribute. Whether a URL is safe depends on its value, which ast-grep cannot
read, and a rule on every `href` would only be noise. `render()` checks the value, and `safeUrl()`
checks a link that comes from data.

What these rules cannot see, beyond the limits above:

- A value passes when it is a call of the wrapper, `nothing`, `noChange`, `undefined`, `null`, `''`,
  or a ternary of those. A marked value kept in a variable, or a `TrustedHTML` or `TrustedScriptURL`
  from your own policy, is reported: call `trustedHtml()` or `trustedUrl()` in the binding, which
  takes the policy value too.
- Only the first value of an attribute or of a script's text is checked.
- A finding is on the bound value. To keep one, put `// ast-grep-ignore: <rule-id>` inside the `${}`,
  on the line above the value.
- `event-handler-attribute` matches the names of events that Chromium, Firefox and WebKit have
  handlers for, so `online` and `one` on a custom element pass.
- A tag whose name is itself bound is not read.

**Tested via `ast-grep test`** (`rule-tests/<rule>-test.yml` + `rule-tests/__snapshots__/`).
`packages/view/src/script-sinks.lint.node.test.ts` also checks that every position the runtime guard
always refuses has a failing fixture.

### `typescript/no-explicit-any` (oxlint config entry, `oxlint/preset.ts`)

**Pattern doc:** "parse, don't validate" — `as any` (and bare `any`)
is the sharpest escape hatch from the type system and defeats every downstream type check a
parse-once boundary depends on.

This is not a custom ast-grep rule: oxlint already ships a built-in rule for exactly this
(`typescript/no-explicit-any`, ESLint-compatible alias `@typescript-eslint/no-explicit-any`), so
reimplementing it as an ast-grep pattern would just be a slower, parallel copy of a check the linter
you're already running does natively. This file is purely an oxlint config entry enabling that
built-in rule at `warn` severity.

Severity is `warn` and never `error`: this generic default only enables the rule with the mildest
useful severity; a consumer that wants a hard-blocking gate overrides it in their own `extends`
chain (see [oxlint's `extends` docs](https://oxc.rs/docs/guide/usage/linter/config.html) — later
entries in an `extends` array win).

## Using this preset from another oxlint config

Within this monorepo (a relative-path import; the root `oxlint.config.ts` uses this
form):

```ts
// oxlint.config.ts
import { defineConfig } from 'oxlint';
import statebloom from './packages/statebloom-lint-preset/oxlint/preset.ts';

export default defineConfig({
  extends: [statebloom],
  // ...your own rules; entries later in `extends`, and this file's own `rules`, win on conflict.
});
```

From a real `statebloom-lint-preset` install (e.g. `create-statebloom`'s scaffolded template) — a
bare-specifier deep import, which resolves to the compiled `dist/oxlint/preset.js` via this
package's `exports` map, and never the raw `.ts` source:

```ts
// oxlint.config.ts
import { defineConfig } from 'oxlint';
import statebloom from 'statebloom-lint-preset/oxlint/preset.js';

export default defineConfig({
  extends: [statebloom],
});
```

`create-statebloom`'s scaffold runs every ast-grep rule in this package: its `sgconfig.yml` lists
`node_modules/statebloom-lint-preset/rules` as the rule directory, its `lint` script ends with
`ast-grep scan src`, and it installs the [`ast-grep`](https://ast-grep.github.io/) binary through
the `@ast-grep/cli` dev dependency. To do the same in another project, copy that `sgconfig.yml` and
run `ast-grep scan src`. oxlint never runs these rules.

```yaml
# sgconfig.yml
ruleDirs:
  - node_modules/statebloom-lint-preset/rules
```

To run one rule without a project config, pass its file:

```bash
ast-grep scan -r node_modules/statebloom-lint-preset/rules/bare-signal-read.yml src
```

Inside this repository the rules are at `packages/statebloom-lint-preset/rules/`. Nothing at the
repository root runs them on StateBloom's own sources; the package's `ast-grep test` suite
(see "Testing this package") is what exercises them here.
`custom-element-registration` is a non-failing marker (severity `info`); on its own it reports every
literal-tag registration, and only the duplicate aggregator (`bin/find-duplicate-tags.jq`, see its
section above) turns the matches into a finding.

## Testing this package

```bash
cd packages/statebloom-lint-preset
ast-grep test          # or: pnpm --filter statebloom-lint-preset test
```

Uses `ast-grep test`'s own fixture/snapshot convention (`rule-tests/*.yml` + generated
`rule-tests/__snapshots__/`) rather than a parallel test mechanism — see
<https://ast-grep.github.io/guide/test-rule.html>.
