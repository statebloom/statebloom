---
'@statebloom/local-first': patch
---

With several tabs on one `dataDir`, a sign-out can no longer delete the store of another user. A
`wipe()` that waited for a new leader tab ran on whatever store that leader served, even when another
user had taken the store over with `takeOver` meanwhile, and that user's unsent writes were deleted
with it. The leader now serves a tab only once it has accepted that tab's boot. Requests a tab sent
before the answer wait, run in order when the tab is accepted, and are dropped when it is refused; a
write of a tab that closes meanwhile is still stored. A refused tab's `wipe()` resolves, because its
user's store is gone.

- `takeOver` counts for one boot only. A tab that took a store over no longer does so again when the
  leader tab changes.
- A held `wipe()` rejects, and removes nothing, when its tab becomes the leader and cannot open the
  store, since the store may belong to another user by then (#642).
