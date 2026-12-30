// Runs a store core in a worker: hands it the page's requests through the two lanes (`lanes.ts`) and
// reports the ones it rejects.
//
// A rejection stops no lane. The page gets an `error` of fixed text naming the request's kind or, for a
// boot that failed with one of this package's own errors, that error's `failure`; a `sync` with a
// `requestId` gets a failed ack as well. Then the next request runs.
//
// A window request is latest-wins: a `setWindow` for a subscription whose previous `setWindow` is still
// queued replaces that one, in its place in the queue, so a fast scroll does not leave a backlog of
// windowed queries nobody will see. Every other request keeps its place in its lane. A `subscribe` or
// `unsubscribe` of the subscription ends the replacement, so a window never moves across them. An
// `unsubscribe` that finds its `subscribe` still queued takes it out, with its window, and the core sees
// none of them.
import { answering, requestFailedEvent } from './answer.js';
import { ClientSchemaError } from './client-schema-error.js';
import { createLanes, laneOf, type Step } from './lanes.js';
import type { StoreCore, StoreEvent, StoreRequest } from './protocol.js';
import { noteArrival } from './sync/batch-arrival.js';
import { WasmBlockedError, WasmDownloadError } from './wasm-blocked.js';

/** A request in its lane. */
interface Queued extends Step {
  /** A later `setWindow` of the subscription replaces it until it starts. */
  req: StoreRequest;
}

// This package's own boot errors are recognised by class, not by a `failure` property an application's
// error could carry too. Their messages hold no user data.
function rejectionEvent(req: StoreRequest, thrown: unknown): StoreEvent {
  if (req.kind !== 'boot') return requestFailedEvent(req);
  const isOwn =
    thrown instanceof ClientSchemaError ||
    thrown instanceof WasmBlockedError ||
    thrown instanceof WasmDownloadError;
  return {
    kind: 'error',
    ...(isOwn
      ? {
          message: thrown.message,
          context: {
            failure: thrown.failure,
            ...(thrown instanceof WasmDownloadError && { file: thrown.file }),
          },
        }
      : { message: '[store] the store core failed to boot' }),
    ...answering(req),
  };
}

/**
 * Runs the store core `createCore` returns, in a worker or in a test. `emit` posts an event to the page.
 * Pass the returned function every message of the page, in order:
 *
 * ```ts
 * const handle = runStoreCore(createCore, (event) => self.postMessage(event));
 * self.onmessage = (event) => handle(event.data);
 * ```
 *
 * It hands the core one request of each lane at a time, as `StoreCore.handle` says, and answers `ping`
 * itself.
 */
export function runStoreCore(
  createCore: (emit: (event: StoreEvent) => void) => StoreCore,
  emit: (event: StoreEvent) => void
): (req: StoreRequest) => void {
  const core = createCore(emit);
  const lanes = createLanes();
  // The `setWindow` and the `subscribe` of each subscription that have not started, by its id.
  const queuedWindows = new Map<string, Queued>();
  const queuedSubscribes = new Map<string, Queued>();

  async function run(req: StoreRequest, betweenChunks: () => Promise<void>): Promise<void> {
    try {
      await core.handle(req, betweenChunks);
    } catch (error) {
      // The thrown error stays in this worker's console.
      console.error('[store] the store core rejected a %s request:', req.kind, error);
      emit(rejectionEvent(req, error));
      if (req.kind === 'sync' && req.requestId !== undefined) {
        const { requestId } = req;
        emit({ kind: 'synced', requestId, error: 'the store core failed to apply this batch' });
      }
    }
  }

  /** Takes a `subscribe` that has not started, and its window, out of the lane. */
  function dropSubscribe(
    subscriptionId: string // parse-once-exempt: worker-protocol sub id
  ): boolean {
    const subscribe = queuedSubscribes.get(subscriptionId);
    if (subscribe === undefined) return false;
    queuedSubscribes.delete(subscriptionId);
    lanes.drop(subscribe);
    const window = queuedWindows.get(subscriptionId);
    if (window !== undefined) lanes.drop(window);
    queuedWindows.delete(subscriptionId);
    return true;
  }

  return (req) => {
    // Not in a lane: it shows that the worker's event loop turns, however busy the core is.
    if (req.kind === 'ping') {
      emit({ kind: 'pong' });
      return;
    }
    if (req.kind === 'sync') noteArrival(req.changes);
    if (req.kind === 'setWindow') {
      const waiting = queuedWindows.get(req.subscriptionId);
      if (waiting !== undefined) {
        waiting.req = req;
        return;
      }
    } else if (req.kind === 'unsubscribe' && dropSubscribe(req.subscriptionId)) {
      if (req.requestId !== undefined) emit({ kind: 'answered', requestId: req.requestId });
      return;
    } else if ('subscriptionId' in req) queuedWindows.delete(req.subscriptionId);

    const queued: Queued = {
      followsWrites: req.kind === 'flush',
      lane: laneOf(req.kind),
      req,
      async run(betweenChunks) {
        const { req: started } = queued;
        if ('subscriptionId' in started) {
          for (const waiting of [queuedSubscribes, queuedWindows]) {
            if (waiting.get(started.subscriptionId) === queued) {
              waiting.delete(started.subscriptionId);
            }
          }
        }
        await run(started, betweenChunks);
      },
    };
    if (req.kind === 'setWindow') queuedWindows.set(req.subscriptionId, queued);
    else if (req.kind === 'subscribe') queuedSubscribes.set(req.subscriptionId, queued);
    lanes.add(queued);
  };
}
