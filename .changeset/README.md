# Changesets

Until 0.1.0 is published, a change needs no changeset, and the ones still here are deleted as the last step
before that release (CONTRIBUTING.md, "Before the first publish"). `pnpm release` refuses to publish while
one is pending. The rules below hold from then on.

Every change to a published package carries a changeset: a Markdown file in this directory naming
each package it changes, the bump level, and the changelog entry. Create one with `pnpm changeset`
and commit it with the change, under the name `issue-<n>-<topic>.md` in place of the random one:
`issue-581-size-tokens.md`. `<n>` is the number of the issue, or of the pull request when there is no
issue, and `<topic>` is kebab-case. `pnpm run version-packages` turns the pending changesets into version
bumps and `CHANGELOG.md` sections (CONTRIBUTING.md, "Releasing"); `pnpm changeset publish` publishes
the bumped packages. The convention is ADR-0040.

## Bump level

- `patch`: a fix or an internal change that breaks nothing.
- `minor`: a new export, element, attribute, event, `:state()` hook or token name, and, while the
  package is below 1.0, any breaking change.
- `major`: a breaking change in a package at 1.0 or later. Below 1.0, `major` would publish `1.0.0`;
  do not use it there.

A change to `view`, to a package the `create-statebloom` templates name, or to what one of those
depends on also names `create-statebloom` here or in another pending changeset
(`pnpm run check:starter-release`).

`view`, `store`, `ui`, `router`, `devtools`, `vite-plugin` and `template-check` are a `linked` group: a `minor` of
`view` gives `ui`, `router`, `devtools`, `vite-plugin` and `template-check` a minor as well, and a `minor` of
`store` gives `devtools` one, because their peer range moves. When the versions of the group differ, the next
release of `view` or `store` is a `minor` too (ADR-0040, Decision 3).

A patch of `store` releases no new `devtools`, so it keeps what `devtools` imports from
`@statebloom/store/internal/inspect` working.

A change is breaking when code or a stylesheet written against the previous version can stop
working: a removed or renamed export, element tag, attribute, property, event, `:state()` hook or
design-token name; a parameter or field that became required; a changed default behaviour; a new
case in a union that consumers switch on.

## Writing the entry

Write for the person upgrading. Say what changed in terms of public names, not how it was built.

- A breaking change starts with `**Breaking:**`, names every affected identifier in backticks, and
  ends with a `Migration:` sentence saying what to change at the call site.
- When a breaking change takes an export away or renames it, its entry says so in one of two forms:
  ``Removed export: `oldName` from `@statebloom/view`.`` or
  ``Renamed export: `oldName` from `@statebloom/view` to `newName` from `@statebloom/view`.`` The same change adds a
  row for each to `packages/view/removed-exports.json`, with the version it ships in and the `Migration:` sentence of
  the entry. `statebloom-help <oldName>` answers from that table (`pnpm run check:removed-exports`).
- A deprecation starts with `**Deprecated:**` and names the replacement.
- Cite the issue or pull request when there is one.

```md
---
'@statebloom/observe': minor
---

**Breaking:** `TraceEventBase` requires `traceId` and `spanId`. Migration: an event built by hand
passes the `traceId` and `spanId` of the `TraceContext` it belongs to.
```
