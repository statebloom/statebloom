---
'@statebloom/observe': minor
'@statebloom/local-first': minor
---

**Breaking:** the snapshot of `store.inspect()` shows entity ids, audit labels, intent ids and subscription ids as tags such as `‹entity 1›` (#650). An application may use an email address as an id, and it reached the snapshot. A tag stays the same until the store is opened again, so two steps on one entity show one tag. Projection names and statuses stay as they are. `buildInspectionSnapshot` takes the tags as its new fourth argument. Migration: to see the ids while you develop, pass `showRawIds: import.meta.env.DEV` to `createStoreCore`. A store core of your own calls `createIdTags()` once, when it opens the store, and passes the result to `buildInspectionSnapshot`.

**Breaking:** a trace event keeps the text of an error only for the new class `SpanError` of `@statebloom/observe` (#650). The text of a thrown `queryError(...)`, or of any other domain error, no longer shows in a trace: these are plain records, which any object can look like, so only their `kind` is kept. Any other error shows the name of its class, and no longer the `name` or `code` set on it. Migration: to see a fixed text in a trace, throw `new SpanError(kind, message, cause)`, with nothing of the user in `message`.
