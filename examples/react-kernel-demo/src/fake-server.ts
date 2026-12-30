// The "fake sync harness": stands in for the synced tier's server so the kernel-lite demo can
// drive confirm/reject without any backend. Each helper is a one-liner over the store's
// `applyServerResult` seam. In the real synced tier this verdict arrives from the write-path
// coordinator over HTTP; here a button click supplies it.
import type { IntentId } from '@statebloom/core';
import type { LocalStore, ServerResult } from '@statebloom/store';

/** The server accepted the pending write: confirm it (it keeps overlaying until base handoff). */
export function confirm<V extends object>(
  store: LocalStore<V>,
  id: IntentId,
  serverRevision = 2
): void {
  store.applyServerResult(id, {
    type: 'ack',
    serverRevision,
    rebaseSiblings: true,
  } satisfies ServerResult<V>);
}

/** The server refused the pending write: reject it. The overlay drops and an `IntentReject` is
 *  recorded in `store.log.rejects` — surfaced to the UI, never a silent revert. */
export function reject<V extends object>(store: LocalStore<V>, id: IntentId): void {
  store.applyServerResult(id, { type: 'reject' } satisfies ServerResult<V>);
}
