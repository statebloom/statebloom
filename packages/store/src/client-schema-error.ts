// A mistake in what an application gives a store to boot with. A worker reports it as an `error` event whose
// `context.failure` is `CLIENT_SCHEMA_FAILURE`. Kept apart from `schema-loader.ts`: the page's
// `createSyncedStore` needs these values and not the loader.

/** `context.failure` of an `error` event: the application's schema, or what goes with it, has a mistake. */
export const CLIENT_SCHEMA_FAILURE = 'client-schema';

/**
 * A store cannot boot with what the application gave it: its `ClientSchema`, the table map or the projections
 * of its store core, or what the page declares `optimistic`. For example, the schema declares a table the
 * library creates itself, or the map names a column that a table does not have. It is the rejection of
 * `createSyncedStore` when the worker reports it. The message names the tables and says what to change; it
 * holds no user data.
 */
export class ClientSchemaError extends Error {
  readonly failure = CLIENT_SCHEMA_FAILURE;

  constructor(message: string) {
    super(message);
    this.name = 'ClientSchemaError';
  }
}
