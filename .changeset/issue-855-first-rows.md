---
'@statebloom/local-first': patch
---

`createOptimisticStore` stops applying a write once the first rows of a subscription contain it, also when the first query of that subscription failed (#855). A subscription opened while the write was unanswered kept showing it over every later value, from this tab, another one or the server, until the page unsubscribed.
