// The `@statebloom/view/async` entry point: work that finishes later. One request at a time with
// cancellation (`createAbortHandle`), the same with its status, data and error as signals
// (`createAsyncResource`), a component loaded on demand (`createLazyComponent`), a callback that
// waits for a pause in typing (`createDebouncedCallback`) and writes that wait for the next frame
// (`createFrameWriter`).
//
// Its module graph is `signals.ts` and these five files: no lit-html and no renderer. Synced data is
// not here: it comes from `@statebloom/store`.
export { createAbortHandle, type AbortHandle } from './abort-handle.js';
export {
  createAsyncResource,
  type AsyncResource,
  type AsyncResourceOptions,
  type AsyncRun,
} from './async-resource.js';
// The type of `AsyncResource.status`, so that typing a function that takes one needs no dependency on
// `@statebloom/core`.
export type { AsyncState } from '@statebloom/core';
export {
  createDebouncedCallback,
  DEFAULT_DEBOUNCE_MS,
  type DebouncedCallback,
} from './debounce.js';
export { createFrameWriter, type FrameWriter } from './frame-writer.js';
// Loading happens once however many callers ask, which `createAsyncResource`'s cancel-and-restart
// `run()` does not do; see packages/view/DESIGN.md, `lazy-component.ts`.
export {
  createLazyComponent,
  type LazyComponent,
  type LazyComponentOptions,
} from './lazy-component.js';
