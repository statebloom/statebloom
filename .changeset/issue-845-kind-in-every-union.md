---
'@statebloom/core': minor
'@statebloom/boundaries': minor
'@statebloom/store': minor
'@statebloom/testing': minor
'@statebloom/view': minor
'create-statebloom': patch
---

**Breaking:** an application switches on `kind` in every union, and a value is spelled one way (#845).

- `AsyncState` of `@statebloom/core`, `ProjectionDelta` and `ProjectionRequest` of `@statebloom/boundaries`, and
  `ServerResult` of `@statebloom/store` have `kind` where they had `type`. So have the answers of `scriptedSubmitPort` and
  `expectSyncServer` in `@statebloom/testing`, and the deltas that `apply` of a table or a virtual list takes.
  `RowChange` keeps `op`, which names an operation on the database.
- The `code` of a `ParseError` is `'parse-error'` or `'validation-failed'`. It was `'parse_error'` or
  `'validation_failed'`.
- The message to the store worker that evicts a project has the kind `'evictProject'`. It was `'evict-project'`.

Migration: write `{ kind: 'ack', … }` for `{ type: 'ack', … }`, and read `state.kind`, `delta.kind` and `result.kind`.
Change the two codes and the message kind where you compare with them.
