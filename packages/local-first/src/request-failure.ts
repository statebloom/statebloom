// Kept apart from `protocol.ts`, which builds its Zod schemas when it loads: the page's `createStore`
// needs this value, and would bundle Zod to get it from there.

/**
 * `context.failure` of an `error` event: the store core rejected a request the tab sent, and did
 * not finish handling it. `context.request` is the request's kind; for an `emit`,
 * `context.intentId` is the intent's id (that write was not stored, and no tab replays it), for a
 * `subscribe` or `subscribeSyncState`, `context.subscriptionId` is the tab's subscription id, and for a
 * request that carried a `requestId`, `context.requestId` is that id.
 */
export const REQUEST_FAILURE = 'request';
