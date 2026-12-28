// The two reasons PGlite's WebAssembly does not start, neither of which PGlite reports.
//
// A Content-Security-Policy that does not allow WebAssembly: PGlite never settles under one, because
// it drops the browser's refusal to compile, so `openEngine` checks first. A worker reports it as an
// `error` event whose `context.failure` is `WASM_BLOCKED_FAILURE`.
//
// A `pglite.wasm` that cannot be loaded: PGlite drops that rejection too, so `openEngine` loads the file.
// The `context.failure` is then `WASM_DOWNLOAD_FAILURE`. Kept apart from `engine.ts`, which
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

/** `context.failure` of an `error` event: the store worker could not load `pglite.wasm`. */
export const WASM_DOWNLOAD_FAILURE = 'wasm-download';

/**
 * PGlite's `pglite.wasm` could not be downloaded or compiled: the server answered with an error, with
 * another content type than `application/wasm` or with a part of the file, or the device is offline.
 * Thrown by `openEngine` before it opens anything, with the browser's error as its `cause`, and the
 * rejection of `createStore` when the worker reports it, without one. The message is fixed.
 */
export class WasmDownloadError extends Error {
  readonly failure = WASM_DOWNLOAD_FAILURE;

  constructor(options?: ErrorOptions) {
    super('[store] pglite.wasm could not be loaded', options);
    this.name = 'WasmDownloadError';
  }
}
