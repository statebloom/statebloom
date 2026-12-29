---
'@statebloom/core': minor
'@statebloom/observe': patch
'@statebloom/store': patch
---

**Breaking:** a `ParseError` that `safeParse` (and so `parseRows`) builds from a thrown parser now has the fixed message `parser threw` and carries the thrown value in its new optional `cause` field. Its message used to be the exception's message, which can quote the input, and `summarizeError` passed it on to traces and inspection snapshots. Migration: code that read the exception text from `error.message` reads it from `error.cause`. The `DomainError` TSDoc now states that a domain error's `message` must be fixed text naming no user data, with raw exception or transport text in `cause` (#20).

A trace event from `@statebloom/observe` for a thrown value that is not a domain error now keeps only the error's `name`, plus its `code` when that is a string of at most 64 word characters (`Error (ECONNREFUSED)`). It used to keep the message with quoted and `=(...)` values replaced, which let an unquoted value such as an email address through (#20).

A failure recorded through `traceNetwork` in `@statebloom/store` now has a fixed message (`stream dropped`, `connect refused` or `request failed`), and the adapter's `reason` is the `SyncError`'s `cause`, which the trace event leaves out. The reason used to be the message that reached the trace (#20).
