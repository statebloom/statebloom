# @statebloom/store design notes

This document records why the package's source files are built the way they are: the trade-offs and the
measurements that the file headers leave out. The consumer-facing API is in [README.md](./README.md), and
what the synced store promises in [ADR-0042](../../adrs/0042-online-first-store.md). Each section here
names the source file it explains.

## local-store.ts

`createLocalStore` keeps the writes, the row and a signal of each entity apart, and puts the whole log
together only when somebody reads it (#595). Before, the log was one value in one signal: each write copied
and searched the writes of every entity, and woke every reader.

The table counts the elements of arrays, maps and sets that the code visits. Each entity was created and
edited once and no write was answered, so an application without a server, which never calls `resolve`, is
the worst case. "One write, every row read" is a write followed by `project` of each entity that has to be
read again. Both columns of a pair were counted with the same test helper, `test/count-visits.ts`.

| Entities | One write, before | After | One `project`, before | After | One write, every row read, before | After |
| -------- | ----------------- | ----- | --------------------- | ----- | --------------------------------- | ----- |
| 250      | 319,521           | 62    | 1,012                 | 16    | 570,272                           | 70    |
| 500      | 1,264,021         | 62    | 2,012                 | 16    | 2,265,522                         | 70    |
| 1,000    | 5,028,021         | 62    | 4,012                 | 16    | 9,031,022                         | 70    |

A write woke every reader before, and wakes those of its entity now, beside the readers of `log`, `logAt`,
`projectionAt` and `stepCount`.

The numbers are those of the commit that made the change (`0a8ec338`). Counted again on 2026-12-29, a write
visits 62 elements and a `project` 16 at each of the three sizes. `local-store.entities.test.ts` holds what
matters: the work is the same with 100 and with 2,000 entities. They are counts because a count is the same on
every machine. The time a write takes was not measured again.

The price is that a write has to be found by its entity, by its id and by its place in the order of the log.
The store holds a map for each, and `commit` is the one place that changes them.
