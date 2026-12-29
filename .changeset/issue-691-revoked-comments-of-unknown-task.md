---
'@statebloom/store': minor
---

**Breaking:** `evictProject` now also deletes a row whose project the store cannot tell because the row it
depends on is not there, such as a comment whose task has not arrived or is gone (#691). Such a comment stayed
readable after its project was revoked, and an unsent write to it was still sent. Every write to it goes too,
refused ones included.

These comments can be another project's. The table they were in then refuses changes until a snapshot:
`applyChanges` rejects until a batch with a `reset`. An unsent write to such a comment is lost.

Migration: after `evictProject` resolves, start the feed of what the user may still read again, so that it
sends a `reset`, every row and a `snapshot-end`. A feed that connects again and sends a snapshot when
`applyChanges` rejects needs no change.
