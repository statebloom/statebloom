---
'@statebloom/local-first': patch
---

A tab no longer opens a store again that another tab has just wiped. The leader tab gave up the lead right after it announced the wipe, and a browser could let a waiting tab lead before that tab had heard of it. That tab then booted the emptied store and replayed to it what it held, and its own `wipe()` could take up to 30 s to settle while something else had the data directory open. The leader now waits for the other tabs to close first, at most 5 s, so `wipe()` on the leader tab resolves after they have closed (#449).
