---
'@statebloom/ui': minor
---

New `rejectNotice()` and `syncStatus()` template primitives for a local-first store (#60).
`rejectNotice({ rejects, store, reapply, describe?, messages?, returnFocus? })` lists every write
that did not go through in the application's words, never the audit label, each with Retry (for a
refused write: `reapply`, then `acknowledgeReject`; for an `'unanswered'` one: `retryUnanswered`)
and Discard (`acknowledgeReject`, or `discardUnanswered`), announces new rejects politely and moves
focus to the next notice when one is resolved. `syncStatus({ offline, pending, retrying?, unanswered?, messages? })` shows saving, offline, retrying or not-sent writes in one line that is
empty when everything is saved, and announces a change into or out of offline, retrying or not
sent. `syncStatusState()` derives its numbers from an intent log. Also exported:
`rejectNoticeClass`, `rejectNoticeItemClass`, `syncStatusClass`, `syncStatusPhase` and the types
`RejectNoticeReject`, `RejectNoticeReason`, `RejectNoticeStore`, `RejectNoticeMessages`,
`RejectNoticeOptions`, `SyncStatusPhase`, `SyncStatusState`, `SyncStatusSource`,
`SyncStatusMessages` and `SyncStatusOptions`. The prebuilt `styles.css` carries their utilities.
