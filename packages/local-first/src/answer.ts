// How the worker's side names the request an event answers. Types only from `protocol.ts`, whose Zod
// schemas these need not load.
import type { StoreEvent, StoreRequest } from './protocol.js';
import { REQUEST_FAILURE } from './request-failure.js';

/** The `requestId` field of an answer to `req`: empty when the request has none. */
export function answering(req: { readonly requestId?: string }): { requestId?: string } {
  return req.requestId === undefined ? {} : { requestId: req.requestId };
}

/**
 * The `error` a tab receives for a request the store core rejected. The text is fixed: the thrown
 * error's message may quote user data, so it never leaves the worker.
 */
export function requestFailedEvent(req: StoreRequest): StoreEvent {
  const context: Record<string, unknown> = { failure: REQUEST_FAILURE, request: req.kind };
  if (req.kind === 'emit') context['intentId'] = req.spec.id;
  if (req.kind === 'subscribe' || req.kind === 'subscribeSyncState') {
    context['subscriptionId'] = req.subscriptionId;
  }
  return {
    kind: 'error',
    message: '[store] the store core failed to handle a request',
    context,
    ...answering(req),
  };
}
