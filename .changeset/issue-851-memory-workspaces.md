---
'@statebloom/local-first': patch
---

With `createMultiTabRuntime`, a tab that opens another workspace on `memory://` now has a store of its
own, and leads it (#851). It shared the store of the first tab before: it read that workspace's rows, and
its writes were stored and sent for that workspace. Tabs of one workspace still share one store. The lock
and the channel of a store in memory now have the workspace id in their names, so a page that was loaded
before the update does not share its `memory://` store with one loaded after it.
