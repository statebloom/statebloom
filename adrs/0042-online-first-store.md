# ADR-0042: The synced store is online-first and keeps nothing on disk

- Status: Accepted
- Date: 2026-12-28
- Scope: what the synced store of `@statebloom/store` promises about writes, reloads and tabs.
  `createLocalStore` is in memory already and does not change.
- Related: [ADR-0040](0040-statebloom-changelog-and-pre-1-0-breaking-changes.md) (nothing is published,
  so the removal needs no deprecation).
- Amended: 2026-12-29. Points 7 and 8 are new: the store sends deletes (#1024), and what counts as a failed
  attempt at a write (#715, #1025). Point 5 says what a revocation does with a comment of an unknown task (#691).
  2026-12-31: point 5 says what happens to an edit of a row whose create was refused (#1128), and of one
  whose create was not stored (#1125).
- Implementation: #1006 asks before the page unloads. #1007 removed the code this record takes out. The
  tag `last-disk-store` names the last commit that has it.

> **One-line rule.** The synced store holds its data in the memory of the page's worker. It shows writes
> at once, sends them through a brief disconnect and reports conflicts. It does not survive a reload.

## Context

The store is a PGlite database in a worker, fed by the application's server. It grew two separate jobs:

1. **Fast interaction.** Filtering, searching and opening a record read local data, and a write shows
   before the server answers.
2. **Working offline.** The database is kept on disk, unsent writes are recovered at the next boot, and
   one tab leads the others because they share a directory.

StateBloom is for applications behind a login that run in the browser: dashboards, admin consoles and
internal tools. They need the first job. Their connection drops for a moment and comes back; nobody was
found who edits in them while offline for longer. #220 looked for a use of the tab election outside the
store and found none.

The second job is the expensive one. It brings recovery from a crash at each step of a write, data that
has to be removed at sign-out and after a revocation, plaintext on the device, changes of schema against
stored data, changes of the leading tab, and storage the browser may delete. Several defects found in the store since 2026-12-25 came from here (#642, #643, #651, #656). It would also make the first release a promise about
a format on disk.

## Decision

1. **The database is in memory, one per tab.** The library opens it on `memory://`. Nothing of the
   application's data is written to browser storage.
2. **A brief disconnect loses nothing while the page is open.** Unsent writes stay in memory, keep
   showing, and are sent again when the connection returns.
3. **A reload starts empty.** The store syncs again from the server. A write the server has not answered
   is lost with the page.
4. **The browser asks before that happens.** While a write is unanswered, the store holds a `beforeunload`
   listener, which makes the browser show its own dialog when the tab closes, reloads or leaves. The
   listener exists only during that time. It is on without any code of the application's, and
   `warnBeforeUnload: false` turns it off.
5. **Conflicts and revocation stay.** A stale write is reported and never overwrites a newer one. An edit or a
   delete of a row whose create was refused or dropped is a conflict when another client's row has its id, and is
   not sent until the user chooses. A create that could not be stored counts as refused. After the notice is
   dismissed an edit at a revision the create's write could have had stays a conflict until the other row has
   moved past it or the user keeps a change over it, also when it was made on that row: the two cannot be told
   apart (owner, 2026-12-31, #1125). The write that carries the choice names the conflict, because nothing else
   tells it from a second save of the same form (owner, 2026-12-31, #1128). Losing
   access to a workspace or a project removes its data from the open store. A comment whose task the store does
   not know may be of the revoked project, so it goes with every write to it, whichever project it is of (owner,
   2026-12-29, #691). The feed brings back the rows of other projects, from a snapshot. The writes that the
   server had not accepted are lost.
6. **PGlite stays the engine.** One file imports it (`packages/store/src/engine.ts`), and the
   projections are SQL.
7. **A write creates, updates or deletes its row, and says which in `op`.** A delete hides the row at once. It
   can be answered with a conflict, refused, sent again and revoked like any other write, and the row returns
   when the server does not accept it. The rules that are particular to it:
   - It is the last write to its row: while it hides the row, the store refuses another one. The user cannot
     see the row, and the server could only refuse a write queued behind the delete.
   - Unsent edits made before it are sent before it and not dropped, so a refused delete loses none.
   - The server says that it applied a delete with a 204, or with a revision like any other write. Any other
     2xx may come from a proxy, so the delete is sent again.
   - A 404 is a refusal. It can also mean a wrong path or missing access, which the store cannot tell from a
     row that is gone, so the server accepts the delete of a row that is gone.
8. **A write stops being sent only while the server decides others.** After a number of failed attempts the
   store lists a write as unanswered and leaves it to the user. An attempt counts when the server decided
   another write in the same flush. One that the server answered without deciding it, a 5xx for example, also
   counts when the server decided any write since the attempt before. Without that, a write that always gets a
   500 is sent for ever in flushes of its own while the rest of the user's work is saved. An outage decides
   nothing, so it uses up no attempts. A failed connection and a 429 say nothing about the write, so they
   count only within a flush. The accepted cost: a write is retried without end while the user makes no
   other one.

### What leaves the package

- Data directories in browser storage, and the registry, removal, ownership and takeover of stores.
- Recovery of the intent log, the conflicts and the quarantine at boot.
- The version stamp of the schema, the discard of a stale database and the refusal of a downgrade.
- The multi-tab runtime: election, leader and follower. The separate lane for the user's writes stays,
  since it also keeps one tab responsive during a sync.
- The offline limit, the durability report and the sign-out across stores.

The tag `last-disk-store` names the last commit with this code (#1007).

## What the dialog cannot do

`beforeunload` is the only standard way for a page to ask before it closes, and it is a request:

- The browser writes the text, and asks only once the user has interacted with the page.
- Nothing asks when the browser crashes, when it discards a background tab, or when the device loses power.
  Mobile browsers often close a page without the event.
- It covers writes given to the store. Text still being typed is the application's to guard.

So it lowers the chance of a loss and does not remove it. Sending the unsent writes as the page is hidden,
with `fetch` and `keepalive`, would cover part of the rest: #1008.

## Consequences

- The release makes no promise about a format on disk, and an upgrade of the application or of PGlite never
  meets old data.
- Signing out is closing the store. Data at rest needs no encryption by the library.
- Every load downloads the engine, from the browser's cache after the first, and syncs from the server. The
  time that takes is the main cost of this decision. A lighter engine is the answer if it proves too much.
- Each tab has its own database and its own connection to the server. An application with many tabs open can
  share the connection in a `SharedWorker`.
- The server still has to treat a repeated `intent_id` as the same write, because a lost answer is sent
  again while the page is open.
- A server that lets a deleted id be used again keeps its revisions rising: the new row starts above the last
  revision of the old one. A snapshot after a reconnect does not say that a row was deleted in between, so the
  revision is all the store has to tell the new row from a late copy of the old one (#1105, decided by the
  owner).

## Rejected alternatives

- **Leave deletes to the application** (#1024). A delete sent beside the store does not hide the row until the
  feed removes it, and a soft delete made as an update shows the row until the server answers. Adding the kind
  after the first release would change `emit`, every submit port, the intents table and every server.
- **Keep both jobs.** The code exists and most of it is tested. Nobody was found who needs it, and it is
  where the risk and the remaining work of the first release are.
- **Keep the disk as an option, off by default.** Every step of a write would still have to be right in both
  modes, and an option that is published has to be supported.
- **TanStack DB instead of PGlite.** It is much smaller to download. It has no `EXISTS`, and two natural
  ways to write one gave wrong rows without an error when they were tried on version 0.7. Without the
  offline job its missing offline support in a second tab no longer counts against it, so it is a candidate
  if the engine has to change.
- **Server-rendered pages without a store.** Each filter and each keystroke of a search becomes a request.

## What would reopen this

- An application that has to keep edits made offline across a reload names itself and the need. The tag
  `last-disk-store` is the starting point.
- The first load of a real application is too slow, and the engine is what makes it so. That reopens
  point 6 and not the rest.
