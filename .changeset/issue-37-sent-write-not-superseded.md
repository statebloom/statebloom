---
'@statebloom/local-first': patch
---

A queued write that was already handed to the submit port is no longer replaced by a later write to the same fields. Before, a write requeued after a transport failure or a retryable status could be superseded: if the server had applied it and only the response was lost, its `intent_id` was never sent again, and the later write went out at the old `expectedRevision` and came back as a conflict with the user's own edit. Now the earlier write is sent again by `intent_id` and the later one is sent after it (#37).
