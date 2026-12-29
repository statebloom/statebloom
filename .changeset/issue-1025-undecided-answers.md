---
'@statebloom/store': minor
---

**Breaking:** an answer that does not show whether the server applied a write is no longer listed as a refusal (#1025). `createHttpIntentSubmitPort` sends the write again under the same `intent_id` after every 5xx, a 500 included, and after a 2xx in which your `EntityMutationAdapter` reads no revision. Before, such a write was listed with `reason` `'refused'` although the server may have committed it, and Retry on the notice wrote it again under a new id, which the server could not recognise.

Migration: answer a write you refuse with a 4xx, since a server that refuses with a 5xx now gets the write again. Give every 2xx a revision your adapter can read. A submit port of your own answers `reject` only when nothing was applied, and `retry` otherwise. The README says, under "The server is bring-your-own", what the server answers to a repeated `intent_id`.
