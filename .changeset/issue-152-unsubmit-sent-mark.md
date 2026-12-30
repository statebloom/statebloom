---
'@statebloom/store': patch
---

A write that was sent, whose response was lost, is no longer replaceable by a later write to the same fields after a later attempt to send it failed to record its `pending` status. The coordinator put such a write back as if it had never been sent, so a later edit could supersede it, its `intent_id` was not sent again, and the later edit conflicted with the user's own earlier one. It now keeps its place and is sent again by `intent_id` first. A write that was never sent can still be replaced as before (#152).
