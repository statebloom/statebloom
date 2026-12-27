---
'@statebloom/local-first': minor
---

A store worker whose Content-Security-Policy blocks WebAssembly now fails its boot at once (#575). `openEngine` rejects with the new `WasmBlockedError` (`failure` `'wasm-blocked'`, exported as `WASM_BLOCKED_FAILURE`), and `createStore` rejects with the same class. It used to wait for `bootTimeoutMs`, 60 seconds by default, and then name no cause. Add `'wasm-unsafe-eval'` to `script-src` in the policy sent with the worker's own script: a worker does not inherit the page's policy.

The leader of `createMultiTabRuntime` now reports a `StoreOwnerError`, `SchemaDowngradeError` or `WasmBlockedError` that a store core throws on boot by its `failure`, so `createStore` rejects with that class. A leader whose core throws one of the first two steps down, as it did when the core reported them. Any other thrown error still crosses as the fixed text `[store] the store core failed to boot`. A worker that hands requests to its core without the runtime reports a rejected boot itself, as the README's "Content-Security-Policy" shows.

The package's own schemas no longer test whether `eval` is allowed, so a store boots under `script-src 'self' 'wasm-unsafe-eval'` without a reported violation.
