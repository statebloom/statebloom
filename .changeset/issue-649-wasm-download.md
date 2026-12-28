---
'@statebloom/local-first': minor
---

A store whose `pglite.wasm` cannot be loaded now fails its boot at once (#649). `openEngine` rejects with the new `WasmDownloadError` (`failure` `'wasm-download'`, exported as `WASM_DOWNLOAD_FAILURE`), and `createStore` rejects with the same class, in the leader tab and in the tabs that wait for it. It used to wait for `bootTimeoutMs`, 60 seconds by default, and then name no cause. The server may not have the file, send it as another type than `application/wasm`, or break off while it sends it. A slow download that succeeds still boots.

A worker that hands requests to its core without `createMultiTabRuntime` adds `WasmDownloadError` to the errors it reports by their `failure`, as the README's "Content-Security-Policy" shows.
