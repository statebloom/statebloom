---
'@statebloom/observe': patch
---

A trace sink or a `createTraceAggregator` `export` callback that throws no longer makes a successful
`traced()` or `instrument()` operation reject, or replaces the operation's own error. Its error is
rethrown from a microtask, so it is reported as an uncaught error. This applies to `startSpan()` and
`recordGauge()` too (#780).
