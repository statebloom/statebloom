---
'@statebloom/local-first': minor
---

A store worker whose Content-Security-Policy blocks WebAssembly now fails its boot at once (#575). `openEngine` rejects with the new `WasmBlockedError` (`failure` `'wasm-blocked'`, exported as `WASM_BLOCKED_FAILURE`), and `createStore` rejects with the same class. It used to wait for `bootTimeoutMs`, 60 seconds by default, and then name no cause. Add `'wasm-unsafe-eval'` to `script-src` in the policy sent with the worker's own script: a worker does not inherit the page's policy.

The package no longer tests whether `eval` is allowed, so a store boots under `script-src 'self' 'wasm-unsafe-eval'` without a reported violation.
