---
'@statebloom/testing': minor
---

`expectStoreCore` checks two more rules of a store core (#589): a `setAuth` for another user or workspace
than the store's is answered with an `error` whose `context.failure` is `'store-owner'` or
`'store-workspace'`, and a `flush` with no write to send is answered. If your own core fails the first,
compare `userId` and `workspaceId` with those of its `boot` before you keep the credentials.
