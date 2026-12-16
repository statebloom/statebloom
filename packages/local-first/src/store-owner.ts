// Which user a local store belongs to. The first boot stamps its user in `statebloom_meta`
// (`schema-loader.ts`); a later boot by another user fails with `StoreOwnerError` before any intent
// is loaded. A worker reports these failures as an `error` event whose `context.failure` is one of
// the values below, so an application tells them apart without reading the message.
import type { StoreEvent } from './protocol.js';

/** `context.failure` of an `error` event: the store belongs to another user than the one given. */
export const STORE_OWNER_FAILURE = 'store-owner';

/** `context.failure` of an `error` event: another tab wiped the store, which is now closed. */
export const STORE_WIPED_FAILURE = 'store-wiped';

/** `context.failure` of an `error` event: the store core could not wipe the store. */
export const WIPE_FAILURE = 'wipe';

/**
 * A boot, or a `setAuth`, named a user other than the one the store belongs to. Thrown by
 * `bootCoordinator` before it loads any intent, and the rejection of `createStore` when the
 * worker reports it. The message is fixed and names no user.
 */
export class StoreOwnerError extends Error {
  readonly failure = STORE_OWNER_FAILURE;

  constructor() {
    super('[store] the local store belongs to another user');
    this.name = 'StoreOwnerError';
  }
}

/** The `error` event a refused boot or `setAuth` crosses the worker and tab boundaries as. */
export const OWNER_ERROR_EVENT: StoreEvent = {
  kind: 'error',
  message: new StoreOwnerError().message,
  context: { failure: STORE_OWNER_FAILURE },
};

/** The `error` event a tab receives when another tab wiped the store. */
export const WIPED_ERROR_EVENT: StoreEvent = {
  kind: 'error',
  message: '[store] another tab wiped the local store',
  context: { failure: STORE_WIPED_FAILURE },
};
