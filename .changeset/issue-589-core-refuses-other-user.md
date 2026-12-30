---
'@statebloom/testing': minor
---

`expectStoreCore` checks more rules of a store core (#589). A `setAuth` for another user or workspace
than the store's is answered with an `error` whose `context.failure` is `'store-owner'` or
`'store-workspace'`. If your own core fails this, compare `userId` and `workspaceId` with those of its
`boot` before you keep the credentials. A `flush` is answered with no write to send, and once the server
has answered the write it sent, and a read is served in between.

**Breaking:** the samples of `expectStoreCore` need `submit`, the port the core sends its writes through. Migration: make `const submit = scriptedSubmitPort()`, give it to your core in place of its own port, and pass it as `submit`.
