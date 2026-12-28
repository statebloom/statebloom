---
'@statebloom/view': patch
---

A host that a `hostDisconnected` hook connects again keeps its controllers connected. Before, the
controllers attached before that one were released after the reconnect, so the host was connected
while they had no listeners or subscriptions. (#794)
