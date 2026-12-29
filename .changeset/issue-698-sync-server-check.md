---
'@statebloom/testing': minor
'@statebloom/store': patch
---

`expectSyncServer`, new in `@statebloom/testing`, checks an application's own server against the rules `@statebloom/store` relies on (#698). It takes the submit port and the sync source of the application, needs no browser and no PGlite, and reports for each rule what the server did: revisions, conflicts, a repeated `intent_id`, deletes, and the order of a snapshot. The README of `@statebloom/store` lists the cases, in "Check your server".

The worker in that README no longer parses the body of a 204, the answer to a delete. If you copied its `send`, do the same: `response.json()` throws on an empty body, and the store then sends the delete again without end.
