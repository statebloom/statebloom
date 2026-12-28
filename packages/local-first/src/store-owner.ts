// Which user, and which workspace of theirs, a local store belongs to. The first boot stamps both in
// `statebloom_meta` (`schema-loader.ts`); a later boot by another user fails with `StoreOwnerError`, and
// one of another workspace with `StoreWorkspaceError`, before any intent is loaded. When both differ it
// is the owner error, so nothing about another user's store is told. A worker reports these failures as an `error` event whose `context.failure` is one of
// the values below, so an application tells them apart without reading the message.
import type { StoreEvent } from './protocol.js';

/** `context.failure` of an `error` event: the store belongs to another user than the one given. */
export const STORE_OWNER_FAILURE = 'store-owner';

/** `context.failure` of an `error` event: the store holds another workspace than the one given. */
export const STORE_WORKSPACE_FAILURE = 'store-workspace';

/** `context.failure` of an `error` event: another tab wiped the store, which is now closed. */
export const STORE_WIPED_FAILURE = 'store-wiped';

/**
 * `context.failure` of an `error` event: a wipe failed, because the store core could not delete the
 * data or because the data directory could not be removed.
 */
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

/**
 * A boot named a workspace other than the one the store holds: the application gave one `dataDir` to two
 * workspaces of its user. Thrown by `bootCoordinator` before it loads any intent, and the rejection of
 * `createStore` when the worker reports it. Nothing is deleted, and the store still boots for its own
 * workspace. The message is fixed and names no workspace.
 */
export class StoreWorkspaceError extends Error {
  readonly failure = STORE_WORKSPACE_FAILURE;

  constructor() {
    super('[store] the local store belongs to another workspace');
    this.name = 'StoreWorkspaceError';
  }
}

// The events are marked as pure, so that a page's bundle, which uses the classes alone, leaves them out.
const refusalEvent = ({ failure, message }: StoreOwnerError | StoreWorkspaceError): StoreEvent => ({
  kind: 'error',
  message,
  context: { failure },
});

/** The `error` event a boot refused for its workspace crosses the worker and tab boundaries as. */
export const WORKSPACE_ERROR_EVENT = /* @__PURE__ */ refusalEvent(
  /* @__PURE__ */ new StoreWorkspaceError()
);

/** The `error` event a refused boot or `setAuth` crosses the worker and tab boundaries as. */
export const OWNER_ERROR_EVENT = /* @__PURE__ */ refusalEvent(
  /* @__PURE__ */ new StoreOwnerError()
);

/** The `error` event a tab that asked for a wipe receives when it failed. */
export const wipeFailedEvent = (message: string): StoreEvent => ({
  kind: 'error',
  message,
  context: { failure: WIPE_FAILURE, request: 'wipe' },
});

/** The `error` event a tab receives when another tab wiped the store. */
export const WIPED_ERROR_EVENT: StoreEvent = {
  kind: 'error',
  message: '[store] another tab wiped the local store',
  context: { failure: STORE_WIPED_FAILURE },
};
