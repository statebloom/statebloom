// The store-coupling inversion seam. The inspector overlay needs the live `StoreHandle` (to poll
// `inspect()`), but a shippable package must not import an app's store
// registry. So the dependency is inverted: the consumer
// hands the devtools a small read seam over *their* store.
//
// This file holds no module state. A package has no "exactly one active store per page" invariant:
// with a module-level singleton, a second `installStatebloomDevtools()` call would overwrite the
// first installation's source, and either installation's teardown could clear the other's. Instead
// a caller assigns a `StoreSource` directly onto the `InspectorElement` instance it creates (its
// public `storeSource` property), before appending it to the DOM, so each installation's element
// instance owns its own value with nothing shared to clobber.
//
// The consumer passes an adapter over whatever holds their store (for example an active-store signal
// and its subscribe function). A store-less tool (the render
// HUD) never touches this seam and stays enableable with no store at all.
import type { StoreHandle, Unsubscribe } from '@statebloom/store';

/**
 * A minimal reactive read seam over the consumer's active store. `getStore` returns the current
 * handle (or `null` before boot / after teardown); `subscribe` fires `onChange` whenever the active
 * handle changes and returns an unsubscribe. Deliberately not the full store — the devtools only
 * ever read the redacted inspection snapshot.
 */
export interface StoreSource {
  getStore(): StoreHandle | null;
  subscribe(onChange: () => void): Unsubscribe;
}

/**
 * Convenience {@link StoreSource} over a single fixed handle that never changes — for adopters (and
 * tests) that hold one store for the page's lifetime. `subscribe` is a no-op (nothing ever changes),
 * so it correctly never fires.
 */
export function storeSourceFromHandle(handle: StoreHandle | null): StoreSource {
  return {
    getStore: () => handle,
    subscribe: () => () => {},
  };
}
