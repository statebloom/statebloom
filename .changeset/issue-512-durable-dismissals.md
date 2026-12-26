---
'@statebloom/local-first': patch
---

`discardUnanswered`, `acknowledgeReject` and `resolveConflict` on the write-path coordinator delete the stored write before they drop it from memory (#512). When the delete failed they used to reject with the write already gone from the lists, so calling again did nothing, and the next boot sent the discarded write or listed the dismissed notice again. Now the write stays listed and the call can be made again. While a discard is under way the write is not sent, and `retryUnanswered` leaves it alone.
