// A store written by a newer version of the application: its stamped schema version is higher than
// the version of the schema booting it, or its `intents` table is of a later version of this
// library. Discarding it as stale would delete the newer version's tables, and two tabs on
// different bundles would discard and re-sync each other's store, so the boot is refused instead
// (`schema-loader.ts`). A worker reports the refusal as an `error` event whose `context.failure` is
// `SCHEMA_DOWNGRADE_FAILURE`.

/** `context.failure` of an `error` event: the store was written by a newer schema version. */
export const SCHEMA_DOWNGRADE_FAILURE = 'schema-downgrade';

/**
 * A boot whose schema version, or whose version of the library's `intents` table, is lower than the
 * one stamped in the store. Thrown by `bootCoordinator` (and `discardStaleSchema`) before anything
 * is dropped, loaded or sent, and the rejection of `createStore` when the worker reports it. The
 * message is fixed.
 */
export class SchemaDowngradeError extends Error {
  readonly failure = SCHEMA_DOWNGRADE_FAILURE;

  constructor() {
    super('[store] the local store was written by a newer version of the application');
    this.name = 'SchemaDowngradeError';
  }
}
