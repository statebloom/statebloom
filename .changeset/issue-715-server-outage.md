---
'@statebloom/local-first': minor
---

**Breaking:** a server outage no longer stops the waiting writes (#715). A `retry` verdict counts towards `retryAttemptCap` only in a flush in which the server accepted or refused another write, as a submit that throws already did. Before, three `retry` answers in a row, about four seconds of a restarting server, listed every waiting write as `'unanswered'` until the user retried each one. A write that is alone in the queue and always gets `retry` is now retried without end and is not listed. `IntentRetrying.attempt` counts all its attempts, also those that do not count towards the cap.

A 429 also ends the flush, and no flush sends anything until its delay is over, so a rate limit no longer uses up the attempts of the writes behind it. `toServerResult` marks it with the new optional field `rateLimited` of the `retry` result.

Migration: an application that waited for an `'unanswered'` entry to learn that the server is down reads `listRetrying()` instead. A submit port of your own returns `{ type: 'retry', retryAfterMs, rateLimited: true }` when the server limits the rate of all writes.
