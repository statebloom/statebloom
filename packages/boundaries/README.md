# @statebloom/boundaries

`@statebloom/boundaries` is the types-only package that defines the contracts between a StateBloom store, its projections, and its commands.

The boundary-contract types of StateBloom: the four seams — `ProjectionSource` (store ↔ projection),
`ProjectionDelta`/`ProjectionRequest` (worker ↔ main-thread protocol), `Intent`/`IntentStatus`
(projection/command ↔ sync), and `CommandDefinition`/`ProjectionContext`/`CommandContext` (input ↔
action) — that keep every concrete engine (PGlite, a server-materialized shape, native SQLite, a
hand-rolled index) swappable and interchangeable behind the same shape.

This package contains no runtime code: no classes, no functions with a body beyond a handful of
pure type-narrowing helpers used only in its own tests. It is the thinnest of the three generic-core
packages: a single `.ts` file of interfaces and discriminated unions that `@statebloom/local-first` and `@statebloom/view`
both type-check against, so neither has to depend on the other to agree on what a "row", a "delta", or
an "intent" looks like.

## One entry point

| Entry point              | For                                                                                                                                                                                        | Stability                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| `@statebloom/boundaries` | Every boundary type: `ProjectionSource`, `ProjectionResult`, `ProjectionDelta`, `ProjectionRequest`, `Intent`, `IntentStatus`, `ProjectionContext`, `CommandContext`, `CommandDefinition`. | Stable, curated public API. |

There is no `/internal` seam here — unlike `@statebloom/local-first`, this package has no composition root to hide;
everything it exports is meant to be read by an external consumer. The
[`@statebloom/local-first` README](../local-first/README.md) documents how the kernel's own
concrete types build on these contracts. The other two generic-core packages sit alongside this one:
[`@statebloom/local-first`](../local-first) (the data-layer core: store handle, intent machine, write-path coordinator,
sync) and [`@statebloom/view`](../view) (signals + the owned custom-element renderer) — together the
three form the whole kernel.

## The 1-dependency external contract

- **`@statebloom/core`** — `EntityId` and `IntentId`, the two branded identifier types every boundary contract
  is keyed on. Type-only imports (`import type { EntityId, IntentId }
  from '@statebloom/core'`), so nothing from `@statebloom/core` ends up in this package's runtime output — there isn't
  one — but the published `.d.ts` imports it, so it is a regular `dependency`.

No engine (PGlite, SQL, lit-html, Zod) is imported here, directly or transitively. That is
the whole point: any of `@statebloom/local-first`'s external dependencies could be swapped out and this package
would not need to change a single line.

## Public API surface story

`@statebloom/boundaries` has no authoring idiom of its own — it is pure vocabulary. A consumer does not "use"
this package the way it uses `defineView` or a `ReactiveController` (see the
[`@statebloom/view` README](../view/README.md#public-api-surface-story)); it implements
`ProjectionSource<Params, Row>` once per engine and writes `CommandDefinition`s against
`ProjectionContext`/`CommandContext`. There is exactly one public surface: the type exports
themselves, and every one of them is intended for direct external use — there is no internal/eject
split to document.

## Size budget

Not yet measured or published. Given this package ships types only, its runtime contribution to any consumer's bundle is zero bytes.
Published `.d.ts`-only size figures are recorded when the package is first published, under the
[changelog and breaking-change policy (ADR-0040)](../../adrs/0040-statebloom-changelog-and-pre-1-0-breaking-changes.md).

## Maturity

Pre-publish. Version `0.1.0` and `private: true`; it is not published to any npm registry under any
name.
The interfaces are exercised by `boundary.test.ts` (an
in-memory `ProjectionSource` implementation proving the contract is drivable with zero engine
coupling) and by concrete projections in `@statebloom/local-first`, but there is no external adopter
yet, and the shape has not been through a public breaking-change cycle. Treat every export as subject
to change without a deprecation window until the package is actually published under `@statebloom/*`.

## What this package does _not_ do

- No runtime implementation of any boundary — no store, no worker, no sync client, no command
  registry. `@statebloom/local-first` and the consuming application supply those.
- No concrete row shapes, params, or commands — `Row`, `Params`, and `Change` are all consumer-supplied
  generics.
- No engine assumption of any kind — see "The 1-dependency external contract" above.
