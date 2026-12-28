// A Content-Security-Policy that does not allow WebAssembly: PGlite never settles under one, because
// it drops the browser's refusal to compile, so `openEngine` checks first. A worker reports it as an
// `error` event whose `context.failure` is `WASM_BLOCKED_FAILURE`. Kept apart from `engine.ts`, which
// imports PGlite: the page's `createStore` needs these values.

/** `context.failure` of an `error` event: the store worker's policy blocks WebAssembly. */
export const WASM_BLOCKED_FAILURE = 'wasm-blocked';

/**
 * The Content-Security-Policy the store's engine runs under does not allow WebAssembly. Thrown by
 * `openEngine` before it opens anything, and the rejection of `createStore` when the worker reports
 * it. The message is fixed.
 */
export class WasmBlockedError extends Error {
  readonly failure = WASM_BLOCKED_FAILURE;

  constructor() {
    super(
      "[store] a Content-Security-Policy blocks WebAssembly: add 'wasm-unsafe-eval' to script-src " +
        "in the policy sent with the store worker's own script, which does not inherit the page's"
    );
    this.name = 'WasmBlockedError';
  }
}
