// Kept apart from `protocol.ts`, which builds its Zod schemas when it loads: the page's `createStore`
// needs a value of these, and would bundle Zod to get it from there.

/**
 * `context.failure` of an `error` event: the store core rejected a request the tab sent, and did
 * not finish handling it. `context.request` is the request's kind; for an `emit`,
 * `context.intentId` is the intent's id (that write was not stored, and no tab replays it), and for a
 * `subscribe` or `subscribeSyncState`, `context.subscriptionId` is the tab's subscription id.
 */
export const REQUEST_FAILURE = 'request';

/**
 * `context.failure` of an `error` event: an open subscription could not be read again after a change,
 * so it shows its last window until the next change. `context.projection` names the projection.
 */
export const PROJECTION_FAILURE = 'projection';
