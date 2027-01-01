# ADR-0048: Each kind of thing is named by one rule

- Status: Accepted
- Date: 2026-12-29
- Scope: the names of TypeScript exports, elements and what belongs to them, files, packages, scripts and
  stored data.
- Related: [ADR-0041](0041-component-contract.md) (attributes, events, factories and tags),
  [ADR-0008](0008-headless-state-exposure-styling-contract.md) (`data-*` hooks and custom states),
  [ADR-0044](0044-what-enters-the-public-api.md) (which names exist, and that each has one address),
  [ADR-0046](0046-design-tokens.md) (design tokens) and issues #832 and #833 (the audit these rules were read
  from).

> **One-line rule.** A name is guessable from the names beside it. A thing that HTML, ARIA or a library our
> users know already names keeps that name.

## Context

An audit of the packages, the element manifests, the scripts and the docs on 2026-12-28 found that most
conventions were held by a clear majority and that none of them was written down. Each new name was a guess,
and some guesses went another way: eight handles had `dispose()` and five had `destroy()`.

Nothing is published yet, so a rename costs no alias (ADR-0040). After the release it costs every user a
change.

## Decision

A rule here states what a new name looks like. A rule that another record owns is only pointed to. Each later
task of #832 adds its rule here in the change that carries it out.

### 1. TypeScript exports

**An element's exports lead with its name.** For `sb-callout` they are `calloutDeclaration`, `CalloutElement`,
`defineCallout(tag)`, the factory `callout()`, `CALLOUT_DEFAULT_TAG`, `CalloutOptions` and, since it has
built-in text, `CalloutMessages`. Whoever knows one element can import any other. The factory follows ADR-0041
§7, with `switchControl()` as its one exception.

**`DEFAULT` goes last for a tag and first for anything else.** An element's constant is
`<ELEMENT>_DEFAULT_TAG` (`CALLOUT_DEFAULT_TAG`), because an element's exports lead with the element. Any other
default is `DEFAULT_<WHAT>` (`DEFAULT_DEBOUNCE_MS`).

**A class helper is `<part>Class()`** and returns a string of classes. One for a part takes
`<Part>ClassOptions`: `accordionTriggerClass(options: AccordionTriggerClassOptions)`. One for the root of an
element may take the options of the element, as `badgeClass(options: BadgeOptions)` does. `<Name>Options` alone
is what a factory takes.

**Reactive primitives and template helpers are bare words:** `signal`, `computed`, `effect`, `batch`,
`untrack`, `onCleanup`, `html`, `svg`, `nothing`, `ref`, `createRef`, `ifDefined`, `live`, `watch`. They are written on
every line of a view, and they are the words of Preact Signals, Solid and Lit. `watch` is the directive of
`@lit-labs/signals` and `@lit-labs/preact-signals`, and does the same.

**Context and controllers use the names of the community protocol and of Lit:** `createContext`,
`ContextProvider`, `ContextConsumer`, `ContextRequestEvent`, `ReactiveController`, `ReactiveControllerHost`,
`updateComplete` and the attribute `defer-hydration`. Code written for the protocol works with ours only when
the names agree.

**The handle of the modal element is opened with `open…`.** `openDialog()`, `openAlertDialog()` and
`openDrawer()` show at once, so they do not have the bare noun of a factory that returns a template. The
element is `sb-dialog`, the word its `<dialog>`, its pages and its openers use; "overlay" is the family, as in
`@statebloom/view/overlays`. Its parts follow it: `data-dialog-content`, `data-dialog-stacked`,
`--sb-dialog-padding` and the message catalog's `dialog.close`.

**`create<Thing>` makes something that holds state or has to be released.** Its result has `dispose` or
`subscribe`, or keeps a cache or a timer: `createAsyncResource()`, `createMemoryNavigator()`. The verb tells the
caller that there is something to keep and to let go of. A function that shows something at once starts with
`open` or `mount` (`mountCommand()`). A bare noun is for a result that is a value passed to something else, such
as a declaration, a codec, a parser or an option: `urlCodec`, `zodParser`, `shadowRoot`, `formValue`,
`springTransition`, `enumProp`, `eventType`, `messageSource`. A name taken from another library keeps its
spelling (`createContext`, `createRef`, `createPath`), and the reactive primitives stay bare.

**Two factories for one kind of thing each name what differs.** `createLocalStore` keeps its log on the page, and
`createSyncedStore` starts a worker with a database and sync. Neither is a bare `createStore`, which in Redux and
Zustand is synchronous and in memory. Prose uses the same word, "the synced store" (#844).

**Other verbs each have one meaning.**

| Name               | Meaning                                                                                                                                          | Example                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `get<X>`, `set<X>` | Read and write a setting of the whole module                                                                                                     | `getBudgetMode`              |
| `subscribe<X>`     | Call the listener with the state on each change; returns what ends it. Its comment says whether the listener also gets the current state at once | `subscribeSyncState`         |
| `on<X>`            | Report events only, and nothing at the start                                                                                                     | `onWatchdogMiss`             |
| `load<X>`          | Read what is stored or remote into memory                                                                                                        | `loadExportIndex`            |
| `list<X>`          | Return several of what is held                                                                                                                   | `listRejects`                |
| `apply<X>`         | Bring a given change or schema into a store or a log                                                                                             | `applySchema`                |
| `append<X>`        | Return the log with one more                                                                                                                     | `appendIntent`               |
| `clear<X>`         | Remove what the user has dealt with                                                                                                              | `clearConflict`              |
| `describe<X>`      | Return what to show of a thing, and change nothing                                                                                               | `describeConflict`           |
| `revoke<X>`        | Have everything of it leave the store, for good: the page asks for it, and the store core carries it out                                         | `revokeWorkspace`            |
| `install<X>`       | Hook into something global                                                                                                                       | `installStatebloomDevtools`  |
| `register<X>`      | Add to a registry                                                                                                                                | `registerIcons`              |
| `observe<X>`       | Measure what the platform reports, until the result is ended                                                                                     | `observeMainThread`          |
| `dispose()`        | Release what a handle holds and end its use                                                                                                      | `dispose()` on `AbortHandle` |

**One operation has one name on every layer.** The page's handle, the message to the worker, the coordinator, the
local store and the pure function over the log all say `clearConflict`, `emit`, `applyServerResult`,
`acknowledgeReject`. A pure function names the kind of thing it changes, since it stands alone in an import:
`emit` appends with `appendIntent`, and `abandonIntent` is not `cancel`. What the server says of a row is
`serverRevision` and `serverValue` everywhere, and the table under an overlay is its `baseTable` (#847).

`dispose` is also the word of TC39's explicit resource management (`Symbol.dispose`). A handle has no
`destroy()`.

**Partners and siblings share their words.** `mountAnnouncer()` is ended by `unmountAnnouncer()`. The setting that
`getTagPrefix()` reads is written by `setTagPrefix()`. A constructor type is `…Class` (`DefinedViewClass`), and what a
call gives back is `…Result` (`RouteTransitionResult`). `<x>Parser()` returns a parser and `parse<X>()` returns what
was parsed: `zodParser(schema)`, `parseEnv(schema, env)`. The two directions of a codec are `parse` and `serialize`,
and `canonicalize` is both in turn, on the codec and on the state bound to a navigator. A span names the one above it
`parentSpanId`, as OpenTelemetry does beside `traceId` and `spanId`.

**The other ways to end something keep their own verbs.** `cancel()` stops pending work on a handle that stays
usable (`AnimationHandle`, `DebouncedCallback`). `disconnect()` and `stop()` end an observer, `unmount()` a
test fixture, and `close()` something that has `open`.

**A function that returns a teardown names its type.** `Unsubscribe`, declared once in
`@statebloom/boundaries`, ends a subscription to a source of data: a `ProjectionSource`, a `SyncSource`, a
store or its coordinator, and what is built over one of them. `Dispose` of `@statebloom/view/signals` is every
other teardown, including a subscription to what the page keeps itself, such as toasts, navigation or a meter.
Every exported `subscribe…` declares one of the two.

**A type's suffix says what it is for.**

| Suffix        | What it is                               | Example               |
| ------------- | ---------------------------------------- | --------------------- |
| `…Options`    | An options object                        | `SkipLinkOptions`     |
| `…Handle`     | What an imperative call returns          | `MountHandle`         |
| `…Detail`     | The `detail` of an event                 | `TabsTabChangeDetail` |
| `…Messages`   | Built-in text                            | `DatePickerMessages`  |
| `…Controller` | A reactive controller, as in Lit         | `AnchorController`    |
| `…Error`      | A class that is thrown, as in JavaScript | `ReactiveCycleError`  |
| `…Like`       | The part of another type that is needed  | `WorkerLike`          |

**A union is told apart by `kind`:** `AsyncState`, `ProjectionDelta`, `ServerResult`, `DomainError` and each message
between the page and the worker. `RowChange` has `op`, because its values name an operation on the database. A format
that somebody else defines keeps its own field, as the `type` of a speedscope profile (#845).

**The value of a union has one of two shapes.** A state, a reason or a failure is kebab-case: `'validation-failed'`,
`'not-stored'`. A message that mirrors a method has the name of the method: `'revokeProject'`, `'setWindow'`. No value is
snake_case.

**An acronym is written as a word:** `safeUrl`, `trustedHtml`, `isUuid`. Two in a row stay readable that way,
and Google's TypeScript style guide asks for the same. A name of the platform keeps the platform's
spelling (`HTMLElementBase`), and a constant is in capitals throughout. The brand inside an identifier is
`Statebloom`, as in `installStatebloomDevtools`.

**A number that is a time says which kind.** A duration ends in `Ms` (`durationMs`) and a point in time in `At`
(`enqueuedAt`), because the type of both is `number`.

**The router and the test helpers keep the names their users know.** `@statebloom/router` has react-router's
`RouteObject`, `RouteMatch`, `Location`, `To`, `matchRoutes`, `parsePath` and `createPath`.
`@statebloom/testing` has `cleanup` from Testing Library. `matchPath(pattern, pathname)` takes what react-router's
takes: a path or `{ path, end }`.

**An option or callback that means the same has one spelling** (#836), on every element and factory that
has it:

| What it says         | Spelling                                                              |
| -------------------- | --------------------------------------------------------------------- |
| One or many          | boolean `multiple`, as in HTML, Base UI and Ark UI                    |
| Accessible name      | `label`                                                               |
| Text under a field   | `hint`                                                                |
| Error text           | `errorMessage`, the attribute `error-message`                         |
| Heading text         | `heading`                                                             |
| Where a popup sits   | `placement`, with values such as `bottom-start`                       |
| Callback of an event | `on` and the event: `onRowActivate`, `onCursorChange`, `onSortChange` |

`type` stays the control type, as in HTML. `multiselectable` on the table and the virtual list mirrors
`aria-multiselectable`. Rejected: Radix's `type="single|multiple"`, which gives `type` a second meaning.

**One colour has one word** (#837): the red tone is `danger`, in the `tone` value, the Tailwind keys
(`--color-danger*`, `bg-danger`), the group of `tokens.json` and the `--sb-danger-*` tokens, beside `info`,
`success` and `warning`. It is for an action that deletes or revokes, and for validation. Rejected: keeping
`destructive` as an alias, and renaming the tokens to it.

### 2. Elements

The tag, its attributes, its events and its factory follow ADR-0041, and its hooks follow ADR-0008. This is the
short form.

- **A tag** is a noun phrase with the head noun last: `sb-number-input` (ADR-0041 §7).
- **An attribute** is kebab-case: `error-message`. One that HTML has keeps HTML's spelling (`maxlength`,
  `readonly`, `inputmode`, `enterkeyhint`), so that what an author knows of `<input>` holds. `labelledby` and
  `describedby` are one word, as in ARIA. A boolean is false by default, as in HTML, and `hide-label` is how an
  author opts out (ADR-0041 §2).
- **An event** of a value control is the native `input` or `change`. A custom event is lowercase `noun-verb` in
  the present tense, without `sb-`: `page-change`. The hyphen keeps it clear of native events (ADR-0041 §5,
  which has the one exception, `dismiss`). The factory's callback is `on` and the event: `onPageChange`.
- **The type of an event's detail** is `<Element><Event>Detail`: `PaginationPageChangeDetail` for `page-change`
  of `sb-pagination`. An event that the table and the virtual list share has one type, named after the event:
  `RowActivateDetail`.
- **A custom state** is an adjective for the true side alone, `:state(open)`, since a state is present or absent
  (ADR-0008 §6). There is no `closed`.
- **A `data-*` hook** is an attribute without a value for a flag (`data-disabled`, `data-invalid`), and
  `data-state` for `open|closed` and `checked|unchecked|indeterminate`, as in Radix. A hook for a part is
  `data-<component>-<part>`: `data-app-shell-toggle`.
- **A custom property** is `--sb-<family>-<variant>`: `--sb-danger-strong`. It inherits through the page of
  somebody else, so it needs the prefix (ADR-0046 §2). A key of Tailwind's theme has the name Tailwind reads
  (`--color-surface`).
- **A size** is `sm`, `md` or `lg`, as in Tailwind: `SelectSize`. A component with more steps adds `xs` or
  `xl`.
- **A generated id** is `sb-<component>-<n>`, with `-<part>` after it for a part: `sb-date-picker-1`. An `id` is
  one namespace for the page, so it has the prefix.
- **A test id that the library derives** from the author's is `<id>.<part>`, the part in camelCase, as devtools
  writes `dev.timeTravel.slider`. Authors mostly write kebab-case ids, so a hyphen would not show where the
  author's id ends. A derived form name keeps its hyphen (`{name}-start`), since it is sent to a server and
  matches the attribute `value-start`.

- **A node the library adds outside its own elements**, such as the live region it adds to `<body>`,
  carries `data-sb-`: `data-sb-live-region`. A bare name could meet the page's own there.

- **"Virtual list" and "table" are the two elements; "grid" is the layer they share and the ARIA role they
  have.** A name of that layer says `Grid` (`GridKeymap`, `GridMessages`). A name of one element spells it in
  full (`VirtualListColumn`, `data-virtual-list`), never `vlist`.

### 3. Files, packages and tooling

- **A source file** is kebab-case: `roving-tabindex-controller.ts`. File systems differ in whether case
  counts, and a public subpath is often the name of its file.
- **An element's module** is its tag without the prefix: `date-picker.ts`. A module that registers the parts of
  a compound too is named after the compound: `accordion.ts`. `<name>-element.ts` is only for a module beside a
  `<name>.ts` that holds the imperative API of the same component: `table-element.ts` beside `table.ts`, which
  has `createTable`. The rule is also what the subpaths of `@statebloom/ui` are made from.
- **A test** is `<module>[.<aspect>].test.ts` beside its module (`date-picker.disabled.test.ts`), and a helper
  that tests share is `*.test.support.ts`. CONTRIBUTING.md says which aspects choose the environment.
- **A library** is `@statebloom/<name>`: `@statebloom/router`. Only `create-statebloom` has no scope, because
  `npm create statebloom` looks for that name.
- **The Vite plugin** is `@statebloom/vite-plugin`, since Vite asks for `vite-plugin-` in the name of a Vite-only
  plugin. Its one factory has the name of the framework, `statebloom()`, so later Vite work joins it without a
  second package. A plugin it returns is named `statebloom:<what>`: `statebloom:define-view-hmr` (#842). The
  exports of `@statebloom/view/dev` that the plugin writes into modules say `Hmr` as it does
  (`installDefineViewHmr`), and prose may say "hot reloading".
- **A command** is `statebloom-<topic>`: `statebloom-help`. All commands of a project share one directory, so
  each has the brand.
- **A subpath that is a module** has no file extension: `@statebloom/view/overlays`. The extension would
  promise a file, and `exports` promises a module. The oxlint config is
  `@statebloom/lint-preset/oxlint` (#843). A stylesheet or a JSON file keeps its extension
  (`@statebloom/ui/tokens.css`), because the bundler and the reader both go by it.
- **A script of the repository** is `check:*`, `gen:*`, `test:*` or `bench:*`: `check:component-names`. One that
  verifies is `check:<what>`, and the file it runs has the same words: `check-pack.mjs` for `check:pack`, or
  `component-names.mjs` in the guards' directory. `gen:generated` writes what `check:generated` compares. A file
  name does not say `statebloom-`, since every file here is StateBloom's; `create-statebloom-*` names the package,
  and `scripts/statebloom-guards/` keeps its name. A flag is kebab-case, as npm's and pnpm's are, and `--write`
  writes what the script otherwise compares.
- **A list of accepted findings** is `<check>-exceptions.*`: `prose-exceptions.json`. "Baseline" stays for the
  web-platform Baseline and the benchmark numbers.
- **A changeset** is `issue-<n>-<topic>.md`, with the pull request's number when there is no issue.
- **A diagnostic** has a code of `SB` and three digits: `SB101`. A code can be searched for, and its message can
  still be reworded. It has one name, the anchor of its section: the exported constant is the anchor in capitals
  (`TOP_LEVEL_SIGNAL_READ`), there is no `name` field, and the file of its check and its error class take the same
  stem where they are its own (`top-level-signal-read-check.ts`, `BareSignalReadError`). A lint rule's id is that
  anchor too. A rule without a code is listed as advisory in the registry, and no rule id starts with `no-` (#841).
- **An environment variable** starts with `STATEBLOOM_`: `STATEBLOOM_ENGINES`. `FORBIDDEN_PATTERNS` is the
  exception, since it has the name of the repository secret it is read from.
- **A table the library creates** in the application's database is `statebloom_*`: `statebloom_intents`,
  `statebloom_staged_rows`. The other table names belong to the application, `intents` too. A name in any other
  store that a page shares carries the brand too.
- **A time that is stored** has a column in `_at` and a field in `At` (§1): `created_at` is `Intent.createdAt`
  (#846).

### 4. What holds the rules

`pnpm check:naming` reads seven of them from the code: file names, custom properties, events and their detail
types, `destroy`, subpaths, element modules, and the `create` rule. Its header says how each is read.
`pnpm check:component-names` and `pnpm check:component-contract` hold ADR-0041. A reviewer holds the rest, and
the half of the `create` rule that a type does not show: a cache or a timer inside the result.

What does not follow a rule is listed in `scripts/naming-exceptions.json` with its reason. An entry with an
`issue` is a name that the issue changes, and the entry goes in the same change. One without an `issue` stays.
An entry that matches nothing fails the check, so the list cannot outlive what it excuses.

## Consequences

- A reader who has used one element, handle or script can guess the next.
- A name that follows another library's convention can break a rule here. The other library wins, and the
  exception says so.
- Until the tasks of #832 have landed, the tree has names that break these rules. The list of exceptions shows
  the ones a script can find; the issues have the rest.
- A new rule needs an example in the code and a change to this record.

## Rejected alternatives

- **Test ids as `<id>-<part>`.** An author's own ids have hyphens, so the two could not be told apart.
- **A `testIds` option with an entry for each part.** More to write and to document, for ids that follow from
  one.
- **`DEFAULT_` first in every constant.** The tag would be the one export of an element that does not lead with
  the element.
- **`<ELEMENT>_TAG`.** It stops saying that the tag is only a default, which a configured prefix changes.
- **`-element.ts` on every element module of `@statebloom/view` and `@statebloom/devtools`.** Two conventions,
  one for each package, and most modules already went without.
- **No rule for element modules.** The public subpaths of `@statebloom/ui` need one.
- **`create` on every factory.** `createUrlCodec` and `createEnumProp` would suggest something to release where
  there is only a value.
- **A list of the functions that start with `create`, without a rule.** It answers for the names on it and for
  no new one.
- **The tables `statebloom_*` with `intents` and its column `ts` as an exception,** or renaming the table alone. The
  first takes a common name from every application, and both leave two spellings for a time.
- **`type` for data and `kind` for messages and errors.** The code did not follow it: `DomainError` is data and has
  `kind`.
- **`createWorkerStore`.** It names a mechanism, which a store core outside a worker would make wrong.
- **`sb-overlay` with a note on the Dialog and Drawer pages.** A reader who looks for `sb-dialog` still finds
  nothing.
- **`createDialog()`, or `dialog()` as a recorded exception.** Every other bare noun of `@statebloom/ui` shows
  nothing until it is rendered.
- **`destroy()` on every handle, or both words under a rule.** Most handles had `dispose()`, and two words for
  one act have to be looked up each time.
- **Rules in CONTRIBUTING.md alone.** It says what to do. The reasons and the rejected names need a record.
