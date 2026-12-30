---
'@statebloom/store': minor
---

A store whose `pglite.wasm` or `initdb.wasm` cannot be loaded now fails its boot at once (#649). `openEngine` rejects with the new `WasmDownloadError` (`failure` `'wasm-download'`, exported as `WASM_DOWNLOAD_FAILURE`), and `createSyncedStore` rejects with the same class. It used to wait for `bootTimeoutMs`, 60 seconds by default, and then name no cause. The server may not have the file, send it as another type than `application/wasm`, or break off while it sends it. A slow download that succeeds still boots. The message and the error's `file` name the file.

A worker that hands requests to its core without `runStoreCore` adds `WasmDownloadError` to the errors it reports by their `failure`.
