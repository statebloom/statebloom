---
'@statebloom/store': patch
---

`createHttpIntentSubmitPort` logs a failure of your `EntityMutationAdapter` with `console.error` (#734): a `createPath`, `updatePath`, `readAck`, `readRevision` or `readConflict` that throws, and a 2xx response in which no revision is read. Until now nothing said why such a write did not go through. The message names the callback, the write's `auditLabel` and what becomes of the write, never its change or the response body.
