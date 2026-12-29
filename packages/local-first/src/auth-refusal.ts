// The answer to a `setAuth` for another user or workspace than the store's: an `error` event whose
// `context.failure` is one of the values below, so an application tells the two apart without reading the
// message. The messages are fixed and name nobody.
import { idKey } from './id-key.js';
import type { StoreEvent } from './protocol.js';

/** `context.failure` of an `error` event: a `setAuth` named another user than the store's. */
export const STORE_OWNER_FAILURE = 'store-owner';

/** `context.failure` of an `error` event: a `setAuth` named another workspace than the store's. */
export const STORE_WORKSPACE_FAILURE = 'store-workspace';

/** Whose a store is, or whose a `setAuth` says it is. */
export interface StoreIdentity {
  readonly userId: string; // parse-once-exempt: the application's opaque user id, compared for equality only
  readonly workspaceId: string; // parse-once-exempt: compared as an `idKey`
}

/**
 * The event that refuses `asked` in the store of `own`; undefined when it is of the same user and
 * workspace, in any spelling of a UUID. When both differ it names the user.
 */
export function refusalOf(asked: StoreIdentity, own: StoreIdentity): StoreEvent | undefined {
  if (asked.userId !== own.userId) {
    return {
      kind: 'error',
      message: '[store] the store belongs to another user',
      context: { failure: STORE_OWNER_FAILURE },
    };
  }
  if (idKey(asked.workspaceId) === idKey(own.workspaceId)) return undefined;
  return {
    kind: 'error',
    message: '[store] the store belongs to another workspace',
    context: { failure: STORE_WORKSPACE_FAILURE },
  };
}
