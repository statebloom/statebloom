# @statebloom/core

`@statebloom/core` is the shared foundation of `Result`, branded identifiers, and parse helpers that every StateBloom package builds on.

The generic, app-agnostic domain-primitives foundation of StateBloom: the `Result` type, a closed
domain-error taxonomy, the branding primitive and the few branded identifiers StateBloom itself uses,
`Result`-returning parse helpers (including a Zod-backed `Parser` implementation), and `AsyncState`.
It holds only foundational, app-agnostic utilities. An application's own domain code (entity brands,
business policy, domain helpers) belongs in the application.

## One entry point

| Entry point        | For                                                                                                                                                                                                                                                                                       | Stability                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `@statebloom/core` | Every generic domain primitive: `Result`/`Ok`/`Err`, `DomainError` and its constructors, `Brand`, `Uuid`/`isUuid`, the `EntityId`/`IntentId`/`WorkspaceId`/`ProjectId` brands and their `as*` constructors, `ParseResult`/`Parser`/`ZodParser`/`safeParse`/`parseRows`, and `AsyncState`. | Stable, curated public API. |

There is no `/internal` seam here — unlike `@statebloom/store`, this package has no composition root
to hide; everything `src/index.ts` re-exports (from `async.ts`, `errors.ts`, `ids.ts`, `parse.ts`,
`result.ts`) is meant to be read and used directly by an external consumer.

## Role in the five-unit publish closure

The v0.1 StateBloom publish closure is five
npm-resolvable units: `@statebloom/view`, `@statebloom/store`, `@statebloom/boundaries`,
`@statebloom/core` and `@statebloom/observe`. `@statebloom/store` imports branded-id
constructors (`asEntityId`, `asIntentId`) and `conflictError` from this package at runtime, and
`@statebloom/boundaries`'s published `.d.ts` type-imports `EntityId`/`IntentId` from it, as
`@statebloom/view`'s does `AsyncState`. So
`@statebloom/core` is an independently installable package that no dependent inlines;
otherwise the closure does not resolve outside the workspace (`pnpm pack`'s `workspace:*` rewrite
would point at a package npm cannot find). Each dependent declares `@statebloom/core` as a real
dependency rather than duplicating its branded-id, error, result and async-state primitives.

## The 1-dependency external contract

- **Zod** — schema-backed parsing machinery: `ZodParser`/`zodParser` (a `Parser<unknown, T>`
  implementation backed by a Zod schema) and `parseEnv` (`parse.ts`). A failure is a `ParseError`
  with fixed message text (`validation failed: invalid_type, expected number`) that names no input;
  the first issue's `path` and the full `ZodError` (`cause`) carry the keys and Zod's issue text,
  which can quote user data. This package ships no schemas of its own — see "What this package does
  _not_ do" below.

No sync engine, query builder, template library, date library, or transport of any kind is imported
here, directly or transitively — this package is the dependency-free foundation everything else in
the closure builds on.

## What this package does _not_ do

- **No concrete Zod schemas.** `parse.ts` supplies parsing _machinery_ (`Parser`, `safeParse`,
  `ZodParser`/`zodParser`, `parseEnv`, `parseRows`, `unwrapOrThrow`) — the schemas themselves are
  consumer-supplied.
- **No I/O, network, or persistence.** Every export is pure, synchronous domain logic — `async.ts`'s
  `AsyncState` models the _state_ of an async operation (`idle`, `loading`, `refreshing`, `success`,
  `error` or `stale`), it does not perform one.
- **No dependency on any sibling StateBloom package.** `@statebloom/store`, `@statebloom/boundaries`,
  `@statebloom/view`, and `@statebloom/observe` all depend on (or type-depend on) this package —
  dependencies flow one direction only; this package imports none of them.

## Maturity

Pre-publish. Version `0.1.0` and `private: true`; it is not published to any npm registry under any
name.
Every export is exercised by per-module unit tests (`src/errors.test.ts`, `src/ids.test.ts`,
`src/parse.test.ts`), but there is no external adopter yet and the shape has not been through a
public breaking-change cycle. Treat every export as subject to change without a deprecation window
until the package is actually published under `@statebloom/*`.

## Development

```bash
pnpm exec vitest run packages/core/src/ids.test.ts   # one module's tests (any file under src/)
pnpm --filter @statebloom/core build              # tsc, also the typecheck
cd site && npm ci && npm run gen:api              # regenerates the gitignored API.md
pnpm check:pack                                   # packs the closure and installs it outside the workspace
```
