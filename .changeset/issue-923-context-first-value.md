---
'@statebloom/view': patch
---

A `ContextConsumer` with `subscribe: true` that is answered before its `ContextProvider` has connected, such as one
in the provider's own template, gets the value of a signal once. Before, its callback ran a second time with the
same value when the provider connected.
