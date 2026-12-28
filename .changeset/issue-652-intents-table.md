---
'@statebloom/local-first': minor
'@statebloom/boundaries': minor
---

**Breaking:** the library creates and upgrades the `intents` table, and every write names the table of
its entity (#652). A new column of the library no longer costs you a schema version, and a new version
of your schema no longer touches the unsent writes.

Your schema:

- Remove `CREATE TABLE intents` and its indexes from `ClientSchema.sql`. A schema that still declares
  the table is refused with the new `ClientSchemaError` (`failure` `'client-schema'`).
- Add `entities` to `ClientSchema`: each table you write to, with its id column, such as
  `{ notes: 'id' }`. Write the schema with `satisfies ClientSchema` to keep the names in its type.
- A store that an earlier build created holds an `intents` table the library did not make, and does not
  boot. Remove it with `removeDataDir`. No released version is affected.

Your writes:

- `emit` takes `entityTable`, and so do `NewIntent`, `WireNewIntent` and `Intent`. A table that
  `entities` does not name is refused before anything is stored. `IntentConflict`, `IntentReject` and
  `IntentRetrying` have the field too.
- `createStore`, `StoreHandle`, `WritePath`, `WritePathCoordinator` and `bootCoordinator` have a type
  parameter for the tables. Migration: on the page call
  `createStore<keyof typeof schema.entities>(…)`; without it `emit` accepts no table.
- `createWritePathCoordinator` takes `entities`, `createPgliteIntentPersistence` takes them as its third
  argument, and `bootCoordinator` takes them when it is called without `schema`.
- `createLocalStore` has an option `entityTable` for the intents its `update` makes. The default is
  `'local'`.

Removed, because the table of a write replaces them:

- `createAuditLabel` and `sharedLog` of `EntityOverlayDescriptor`, and `createAuditLabel` of
  `SyncBackSinkOptions` and `SyncBackSinkEntry`. Migration: delete them. `createAuditLabel` of
  `EntityMutationAdapter` stays.
- `OverlayIntentsTable`. `optimisticEntity` takes a query builder of any `DB`.
- `BOOT_CRITICAL_TABLES`, and `intentCount`, `preservedIntents` and `quarantined` of
  `StaleSchemaCheck`: a stale schema is discarded without touching the log. Rows that cannot be loaded
  are counted in `BootReport.quarantinedAtLoad`.

`intents` holds ids as text. The id column of the entity's own table still decides the id scheme: an id
its type does not accept rejects the `emit`. A workspace id matches in any spelling of its UUID.
