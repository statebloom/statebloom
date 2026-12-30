---
'@statebloom/store': minor
'@statebloom/boundaries': minor
'@statebloom/testing': minor
'@statebloom/view': minor
'@statebloom/devtools': patch
---

**Breaking:** the table that holds the writes is `statebloom_intents`, and its time is `created_at` (#846). The table was
`intents`, the column `ts` and the field `ts`. Every table of the library now starts with `statebloom_`.

- `Intent.ts`, `NewIntent.ts` and `InspectedIntent.ts` are `createdAt`. So are the `ts` that `LocalStore.update` takes in
  its third argument, that of a write in `devSnapshot()`, and that of the writes `@statebloom/testing` makes and takes.
- `ClientSchemaError` refuses a schema that declares `statebloom_intents`. One may now declare a table `intents`.

Migration: write `createdAt` where a write has `ts`, and read `statebloom_intents` and `created_at` in a query of your own.
A store that a checkout before this change left on disk has to be wiped: nothing renames its table.
