// The registry of stores (`store-registry.ts`) could not be read or written, for example because the
// browser blocks IndexedDB. A worker reports it as an `error` event whose `context.failure` is
// `STORE_REGISTRY_FAILURE`. Kept apart from the registry, which only the worker needs: the page's
// `createStore` needs these values.
import type { StoreEvent } from './protocol.js';

/** `context.failure` of an `error` event: the registry of stores could not be read or written. */
export const STORE_REGISTRY_FAILURE = 'store-registry';

/**
 * The browser did not let the store worker read or write its registry of stores. Without it a tab
 * cannot tell whether its store was wiped meanwhile, so nothing is opened. It is the rejection of
 * `createStore` when the worker reports it. The message is fixed.
 */
export class StoreRegistryError extends Error {
  readonly failure = STORE_REGISTRY_FAILURE;

  constructor(options?: ErrorOptions) {
    super('[store] the registry of local stores could not be read or written', options);
    this.name = 'StoreRegistryError';
  }
}

/** The `error` event a {@link StoreRegistryError} crosses the worker and tab boundaries as. */
export const registryErrorEvent = (): StoreEvent => ({
  kind: 'error',
  message: new StoreRegistryError().message,
  context: { failure: STORE_REGISTRY_FAILURE },
});
