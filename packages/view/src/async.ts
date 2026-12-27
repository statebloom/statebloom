// The `@statebloom/view/async` entry point: work that finishes later. One request at a time with
// cancellation (`createAbortHandle`), the same as `{ data, loading, error }` signals
// (`createAsyncResource`), a component loaded on demand (`createLazyComponent`) and a callback that
// waits for a pause in typing (`createDebouncedCallback`).
//
// Its module graph is `signals.ts` and these four files: no lit-html and no renderer. Synced data is
// not here: it comes from `@statebloom/local-first`.
export { createAbortHandle, type AbortHandle } from './abort-handle.js';
export {
  createAsyncResource,
  type AsyncResource,
  type AsyncResourceOptions,
  type AsyncRun,
} from './async-resource.js';
export {
  createDebouncedCallback,
  DEFAULT_DEBOUNCE_MS,
  type DebouncedCallback,
} from './debounce.js';
// Loading happens once however many callers ask, which `createAsyncResource`'s cancel-and-restart
// `run()` does not do; see packages/view/DESIGN.md, `lazy-component.ts`.
export {
  createLazyComponent,
  type LazyComponent,
  type LazyComponentOptions,
} from './lazy-component.js';
