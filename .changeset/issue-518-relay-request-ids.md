---
'@statebloom/local-first': patch
---

A tab that does not lead the store no longer loses a request it holds when an intent id equals one of its internal request ids, such as `req-0` (#518). The two shared one namespace, so an `emit` and, say, a `flush` made before a leader was known could replace each other, and an answer to one released the other. Any string is now safe as an intent id.
