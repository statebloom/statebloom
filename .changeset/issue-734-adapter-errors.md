---
'@statebloom/local-first': patch
---

`createHttpIntentSubmitPort` logs a failure of your `EntityMutationAdapter` with `console.error` (#734): a `createPath`, `updatePath`, `readAck`, `readRevision` or `readConflict` that throws, and a 2xx response in which no revision is read. The write is still listed as refused, although the server may have applied it, and until now nothing said why. The message names the callback and the write's `auditLabel`, never its change or the response body.
