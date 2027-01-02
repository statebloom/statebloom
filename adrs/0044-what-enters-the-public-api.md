# ADR-0044: What enters the public API

- Status: Accepted
- Date: 2026-12-28
- Amended: 2026-12-29 (#1026: §4 says that an application needs no `/internal` entry, since a store worker has one
  of its own); 2026-12-31 (#1081: §4 says that `devtools` imports `store/internal/inspect` across a version range); 2027-01-01 (#1146: six
  helpers with no known user read again; #1120: `stripTableWhitespace`)
- Scope: every name a published package offers: exports and entry points, element tags, attributes,
  properties, events, `:state()` and `data-*` hooks, design tokens, commands and lint rules.
- Related: [ADR-0040](0040-statebloom-changelog-and-pre-1-0-breaking-changes.md) (how a name changes after
  it is published) and [ADR-0043](0043-what-statebloom-is-for.md) (what StateBloom is for).

> **One-line rule.** A component is in the catalog because the audience needs it and it is built well. Any
> other public name needs a user who needs it now, or a written reason why it cannot wait.

## Context

A public name has to be documented, tested, kept accessible and migrated for as long as anyone uses it.
Writing one is now the cheap part.

Between 2026-12-15 and 2026-12-28 `@statebloom/view` went from 6 entry points to 22. Most of that was a
useful split of one large entry into named ones. In the same days `@statebloom/store` exported a
runtime that shares a store between tabs. #220 had looked for a use of its election outside the store and
found none, and ADR-0042 then removed the runtime before its first release. No rule had asked who needed it.

## Decision

### 1. Components are judged by quality

A component is an element or a template function that a person sees or operates, with its options, events and
styling hooks. A catalog is useful because the part is there before somebody needs it, so the lack of a user is
never a reason to remove one. When a missing component is built is a question of priority, and a request counts.

A component belongs in the catalog when both are true:

1. **The audience of ADR-0043 commonly needs it.** Other catalogs for the same kind of application have it, or a
   screen of such an application is hard to build without it.
2. **It meets the bar.** It follows the component contract (ADR-0041), its keyboard, focus and name behavior is
   tested in three engines, it has a conformance record that says what was not tested, it works in every
   theme, with a coarse pointer and from right to left, and it has a usage page.

A component that falls below the bar is repaired. It is removed only when it cannot be repaired, or when another
component replaces it.

### 2. The test for any other new name

A helper, a type, an entry point, a store function, a command or a lint rule is accepted when one of these is
true, and the issue says which:

1. **An application needs it.** The issue names the application or describes the screen, and says what its
   authors have to do without the name. An example written for the purpose does not count.
2. **It fixes a defect.** The published behavior is wrong or not accessible, and no fix works without the name.
3. **A published contract needs it.** Without the name an existing one cannot be used or typed: the type of a
   parameter, the event that pairs with a property, the token that completes a set.
4. **It cannot wait.** Adding it after the release would break something. The issue says what.

These are not reasons: another library has it, it completes a list, it was easy to write, or it might be
useful. The answer to those is "not yet", and the issue stays open or is closed with that reason.

Why the difference: a component that nobody has used yet stands by itself, and its bar can be checked without a
user. A helper or a type shapes the code around it, and only use shows whether its shape is right.

A change that adds no public name needs neither test.

### 3. The test comes before the code

The issue answers the test before work starts. A pull request that adds a name its issue did not mention says
so in its description, and answers the test there. A reviewer declines a name with no answer.

### 4. Every name has one address

- The root entry of `@statebloom/view` holds what the author of a component calls. Everything else is on a
  subpath with one subject. `entry-surface.node.test.ts` lists the names, so that adding one is a decision.
- A name is on one entry. The two exceptions, `/signals` and `/announcer`, are listed in that test with
  their reasons in `packages/view/DESIGN.md`.
- An `/internal` entry is for the packages of this repository and for the author of a store core. It
  carries no promise of stability and its documentation says so. An application needs nothing from it: a name
  one does need moves to a supported entry. The module of a store worker imports from `@statebloom/store`
  and `@statebloom/store/worker` (#1026).
- One `/internal` entry crosses a version range: `@statebloom/devtools` takes `store` as a peer and imports
  `@statebloom/store/internal/inspect`. A change there that an installed `devtools` cannot take ships in a
  minor of `store`, not in a patch (ADR-0040, Decision 3).

### 5. A name without a user is marked

What ships before an application has used it is listed under "Unproven surface" in the README of its package.
The list is a statement to the reader: its tests pass, and no real screen has tried it. It is no list of things
to remove.

### 6. Before each minor release, read the helpers again

Below 1.0 a name can still go in a minor release (ADR-0040). Before each one, the names that are not components
and have no known user are read again, and each is kept for a stated reason or removed.

## Applied to the current API

| Name                                                                                     | Test                                                                                                                                                                                                                                       | Result                  |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `on`                                                                                     | No use outside its own tests. `effect` and `untrack` do the same in one line.                                                                                                                                                              | Removed (#1012)         |
| `reducerSignal`                                                                          | No use outside its own tests, and no peer ships one.                                                                                                                                                                                       | Removed (#1012)         |
| `keyedMap`                                                                               | No application uses it. It keeps one scope per row when a list changes, which is hard to write correctly.                                                                                                                                  | Stays, marked unproven  |
| `isOk`, `isErr`, `unwrapOrThrow`, `listRoutePaths`                                       | No application uses them. The first two only repeat `result.ok`.                                                                                                                                                                           | Removed (#1146)         |
| `syncError`, `permissionError`                                                           | A published contract needs them (§2.3): each member of `DomainError` has a constructor.                                                                                                                                                    | Stay                    |
| `createDebouncedCallback`                                                                | An application uses it.                                                                                                                                                                                                                    | Stays on `/async`       |
| `fromObject`                                                                             | The documentation teaches it as the way to make several signals, and it is in the core set approved in #622.                                                                                                                               | Stays in the root entry |
| The command types of `@statebloom/boundaries`                                            | No use outside their own test. An application that began from them ended with another shape.                                                                                                                                               | Removed (#1014)         |
| Keyboard shortcuts                                                                       | An application needed them, and had to build them.                                                                                                                                                                                         | Added (#1015)           |
| The entry `@statebloom/store/worker`                                                     | A published contract needs it (§2.3): without it no application can run `createSyncedStore`, except on `/internal`, which promises nothing.                                                                                                | Added (#1026)           |
| `conflictIntentId` on `NewIntent` and `WireNewIntent`                                    | It fixes a defect (§2.2): when the server's row is at revision 1, a second save of the same form and the user's choice to keep it are the same message, and one of them overwrites another client's row (owner, 2026-12-31).               | Added (#1128)           |
| `conflict` on the `insert` of `IntentChange`                                             | A published contract needs it (§2.3): without it an `IntentPersistence` cannot store such a conflict with its row in one write, and a revocation reads from that row whose it is.                                                          | Added (#1128)           |
| `enableReorderableRows`, `/reorderable-rows` and `ItemMoveDetail`                        | `reorder-column` is part of a component (§1). It needs code that few grids use, so an application asks for it, as with `enableGrowingRows`. A published contract needs the type (§2.3): it is the detail of `item-move` on three elements. | Added (#1160)           |
| The option `stripTableWhitespace` of `statebloom()` and its type `StatebloomOptions`     | It cannot wait (§2.4): a new project has it on, and turning it on after the release could change a page whose CSS gives a cell another `display`. A published contract needs the type (§2.3): it is the parameter of `statebloom()`.       | Added (#1120)           |
| `createMultiTabRuntime` and election                                                     | No application uses them.                                                                                                                                                                                                                  | Removed (#1007)         |
| The components listed as unproven, such as `sb-accordion`, `sb-resizable` and the drawer | The audience needs them, and §1 asks for quality and not for a user.                                                                                                                                                                       | Stay                    |

## Consequences

- The catalog may be ahead of the applications that use it. The cost is evidence for each component, which has to
  be kept current.
- Some good ideas for helpers wait for a second person to ask.
- A maintainer can say "not yet" by pointing at one page.
- The first users shape the API. A need that only one application has can still pass the test, so its name
  and form should suit the audience of ADR-0043 and carry nothing of that application's domain.
- The test is applied by people and agents who read this page. The list of root names is the only part a
  script holds today.

## Rejected alternatives

- **Freeze the API until 1.0.** It would hold back names that a real screen needs, in the period when change
  is cheapest.
- **One test for everything, a named user.** It would remove good components from the catalog for the wrong reason,
  and an adopter who looks for one would find the shelf empty.
- **Two applications for every name.** A better proof, and not reachable while there are few adopters.
- **Publish everything as experimental.** People depend on what they can import, whatever the label says.
- **A script that finds unused exports and fails.** It cannot tell a missing user from a new one. It may
  later produce the list that §5 reads.
