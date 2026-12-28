---
'@statebloom/local-first': minor
---

A submit that never settles no longer blocks its entity, and the rest of the flush, until a reload (#729). `CoordinatorOptions`, `bootCoordinator` and `createStoreCore` take `submitTimeoutMs`, 30 s by default (`DEFAULT_SUBMIT_TIMEOUT_MS`). A submit without an answer by then is handled as one that threw: `onSubmitError` gets a `TimeoutError`, the write is queued again and sent later by the same `intent_id`, and the flush goes on. An answer that arrives after that is ignored.

`IntentSubmitPort.submit` is passed an `AbortSignal` as its second argument, and the `send` of `createHttpIntentSubmitPort` gets it as `request.signal`. Give it to `fetch`, so the request is cancelled at the deadline. A server that takes longer than 30 s to answer a write needs a higher `submitTimeoutMs`.
