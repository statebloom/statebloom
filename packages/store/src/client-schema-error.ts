// A mistake in the `ClientSchema` a store boots with. A worker reports it as an `error` event whose
// `context.failure` is `CLIENT_SCHEMA_FAILURE`. Kept apart from `schema-loader.ts`: the page's
// `createSyncedStore` needs these values and not the loader.

/** `context.failure` of an `error` event: the application's `ClientSchema` has a mistake. */
export const CLIENT_SCHEMA_FAILURE = 'client-schema';

/**
 * The `ClientSchema` declares a table the library creates itself (`statebloom_intents`, for one), or its
 * `entities` name a table its `sql` does not define. Thrown before anything is created, and
 * the rejection of `createSyncedStore` when the worker reports it. The message names the tables and says
 * what to change; it holds no user data.
 */
export class ClientSchemaError extends Error {
  readonly failure = CLIENT_SCHEMA_FAILURE;

  constructor(message: string) {
    super(message);
    this.name = 'ClientSchemaError';
  }
}
