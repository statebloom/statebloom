// The engine commits in memory and then writes to storage, so a full or failing storage leaves the
// engine ahead of it. Kept apart from `engine.ts`, which imports PGlite: `intent/store.ts` needs this
// value, and an application without a worker store has no PGlite.

/**
 * The engine could not write to the `dataDir`'s storage. The call that rejects with this is not
 * stored, although PGlite had already committed it. The engine then closes PGlite and opens it again
 * from storage before the next call runs, so no query reads what was not stored. While storage cannot
 * be opened again, every call rejects with this, and each one tries again. `cause` is the error of
 * the browser or of PGlite.
 */
export class StorageFlushError extends Error {
  constructor(cause: unknown) {
    super('[store] the local store could not be written to storage', { cause });
    this.name = 'StorageFlushError';
  }
}
