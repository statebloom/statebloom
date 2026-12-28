# ADR-0044: What enters the public API

- Status: Proposed
- Date: 2026-12-28
- Scope: every name a published package offers: exports and entry points, element tags, attributes,
  properties, events, `:state()` and `data-*` hooks, design tokens, commands and lint rules.
- Related: [ADR-0040](0040-statebloom-changelog-and-pre-1-0-breaking-changes.md) (how a name changes after
  it is published) and [ADR-0043](0043-what-statebloom-is-for.md) (what StateBloom is for).

> **One-line rule.** A public name needs a user who needs it now, or a written reason why it cannot wait.
> Adding a name later breaks nobody. Removing one always does.

## Context

A public name has to be documented, tested, kept accessible and migrated for as long as anyone uses it.
Writing one is now the cheap part.

Between 2026-12-15 and 2026-12-28 `@statebloom/view` went from 6 entry points to 22. Most of that was a
useful split of one large entry into named ones. In the same days `@statebloom/local-first` exported a
runtime that shares a store between tabs. #220 had looked for a use of its election outside the store and
found none, and ADR-0042 then removed the runtime before its first release. No rule had asked who needed it.

## Decision

### 1. The test for a new name

A new public name is accepted when one of these is true, and the issue says which:

1. **An application needs it.** The issue names the application or describes the screen, and says what its
   authors have to do without the name. An example written for the purpose does not count.
2. **It fixes a defect.** The published behavior is wrong or not accessible, and no fix works without the name.
3. **A published contract needs it.** Without the name an existing one cannot be used or typed: the type of a
   parameter, the event that pairs with a property, the token that completes a set.
4. **It cannot wait.** Adding it after the release would break something. The issue says what.

These are not reasons: another library has it, it completes a list, it was easy to write, or it might be
useful. The answer to those is "not yet", and the issue stays open or is closed with that reason.

A change that adds no public name does not need this test.

### 2. The test comes before the code

The issue answers the test before work starts. A pull request that adds a name its issue did not mention says
so in its description, and answers the test there. A reviewer declines a name with no answer.

### 3. Every name has one address

- The root entry of `@statebloom/view` holds what the author of a component calls. Everything else is on a
  subpath with one subject. `entry-surface.node.test.ts` lists the names, so that adding one is a decision.
- A name is on one entry. The two exceptions, `/signals` and `/announcer`, are listed in that test with
  their reasons in `packages/view/DESIGN.md`.
- An `/internal` entry is for the packages of this repository and for the author of a store core. It
  carries no promise of stability and its documentation says so.

### 4. A name without a user is marked

An element or a function that ships before an application has used it is listed under "Unproven surface" in
the README of its package. It leaves the list when an application uses it, or leaves the package.

### 5. Before each minor release, look for names to remove

Below 1.0 a name can still go in a minor release (ADR-0040). Before each one, the unproven list and the
names no document mentions are read again, and each is kept for a stated reason or removed.

## Applied to the current API

| Name                                 | Test                                                                                                         | Result                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `on`                                 | No use outside its own tests. `effect` and `untrack` do the same in one line.                                | Removed (#1012)         |
| `reducerSignal`                      | No use outside its own tests, and no peer ships one.                                                         | Removed (#1012)         |
| `keyedMap`                           | No application uses it. It keeps one scope per row when a list changes, which is hard to write correctly.    | Stays, marked unproven  |
| `createDebouncedCallback`            | An application uses it.                                                                                      | Stays on `/async`       |
| `fromObject`                         | The documentation teaches it as the way to make several signals, and it is in the core set approved in #622. | Stays in the root entry |
| `createMultiTabRuntime` and election | No application uses them.                                                                                    | Removed (#1007)         |

## Consequences

- Some good ideas wait for a second person to ask.
- A maintainer can say "not yet" by pointing at one page.
- The first users shape the API. A need that only one application has can still pass the test, so its name
  and form should suit the audience of ADR-0043 and carry nothing of that application's domain.
- The test is applied by people and agents who read this page. The list of root names is the only part a
  script holds today.

## Rejected alternatives

- **Freeze the API until 1.0.** It would hold back names that a real screen needs, in the period when change
  is cheapest.
- **Two applications for every name.** A better proof, and not reachable while there are few adopters.
- **Publish everything as experimental.** People depend on what they can import, whatever the label says.
- **A script that finds unused exports and fails.** It cannot tell a missing user from a new one. It may
  later produce the list that §5 reads.
