// A `useSyncExternalStore`-shaped adapter that polls `store.inspect()` while it has listeners.
// Dev-only. The timer lives inside `subscribe` (an imperative
// subscription), not an effect deriving data into state — consistent with the no-effect-driven-
// data-flow rule. Headless and framework-free.
import type { InspectionSnapshot, StoreHandle, Unsubscribe } from '@statebloom/store';

export interface InspectionStore {
  /** The last `store.inspect()` rejection (worker terminated, store disposed), cleared by the next
   * successful poll; the last good snapshot is kept meanwhile. */
  getError(): unknown;
  getSnapshot(): InspectionSnapshot | null;
  subscribe(listener: () => void): Unsubscribe;
}

export interface InspectionStoreOptions {
  cancel?: (handle: number) => void;
  /** The time between polls, 500 ms if left out: above 0 and at most 2^31-1. */
  intervalMs?: number;
  schedule?: (poll: () => void) => number;
}

export function createInspectionStore(
  store: StoreHandle,
  options: InspectionStoreOptions = {}
): InspectionStore {
  const intervalMs = options.intervalMs ?? 500;
  // A timer runs a time it cannot hold without a pause.
  if (!(intervalMs > 0 && intervalMs <= 2 ** 31 - 1)) {
    throw new RangeError(`[devtools] intervalMs cannot be ${intervalMs}`);
  }
  const schedule =
    options.schedule ?? ((poll) => setInterval(poll, intervalMs) as unknown as number);
  const cancel = options.cancel ?? ((handle) => clearInterval(handle));

  const listeners = new Set<() => void>();
  let snapshot: InspectionSnapshot | null = null;
  let timer: number | null = null;
  let error: unknown = null;
  let inFlight = false;

  async function poll(): Promise<void> {
    if (inFlight) return;
    inFlight = true;
    try {
      snapshot = await store.inspect();
      error = null;
    } catch (cause) {
      // A dead store must not surface as an unhandled rejection every tick; expose it instead.
      error = cause ?? new Error('store.inspect() rejected');
    } finally {
      inFlight = false;
    }
    for (const listener of listeners) listener();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (timer === null) {
        void poll();
        timer = schedule(() => void poll());
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && timer !== null) {
          cancel(timer);
          timer = null;
        }
      };
    },
    getSnapshot() {
      return snapshot;
    },
    getError() {
      return error;
    },
  };
}
