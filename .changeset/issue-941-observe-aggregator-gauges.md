---
'@statebloom/observe': patch
---

`createTraceAggregator` leaves gauge samples (`recordGauge`) out of `stats()` and `percentile()`, where they showed as an op with 0 ms latency and took one of the `maxKeys` keys. `export` still receives them (#941).
