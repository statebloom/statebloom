// How the worker's side names the request an event answers. Types only from `protocol.ts`, whose Zod
// schemas these need not load.
import type { StoreEvent, StoreRequest } from './protocol.js';
import { REQUEST_FAILURE } from './request-failure.js';
import { STORE_LOCKED_FAILURE, StoreLockedError } from './store-locked.js';

/** A request, or an answer to one, as far as the id that pairs them. */
interface Paired {
  requestId?: string; // parse-once-exempt: worker-protocol request id, compared for equality only
}

/** The `requestId` field of an answer to `req`: empty when the request has none. */
export function answering(req: Readonly<Paired>): Paired {
  return req.requestId === undefined ? {} : { requestId: req.requestId };
}

/**
 * The `error` a tab receives for a request the store core rejected. The text is fixed: the thrown
 * error's message may quote user data, so it never leaves the worker. Of `thrown` it says only whether the
 * store is locked.
 */
export function requestFailedEvent(req: StoreRequest, thrown?: unknown): StoreEvent {
  const isLocked = thrown instanceof StoreLockedError;
  const context: Record<string, unknown> = {
    failure: isLocked ? STORE_LOCKED_FAILURE : REQUEST_FAILURE,
    request: req.kind,
  };
  if (req.kind === 'emit') context['intentId'] = req.spec.id;
  if (req.kind === 'subscribe' || req.kind === 'subscribeSyncState') {
    context['subscriptionId'] = req.subscriptionId;
  }
  return {
    kind: 'error',
    message: isLocked
      ? new StoreLockedError().message
      : '[store] the store core failed to handle a request',
    context,
    ...answering(req),
  };
}
