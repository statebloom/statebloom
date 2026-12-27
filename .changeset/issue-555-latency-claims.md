---
'@statebloom/view': patch
---

The README no longer says that CI enforces interaction latency: no check measures a real interaction
yet. The grid's latency budget, named in its `SB601` warning, times the synchronous key handler and
stops before paint, and is now `grid-key-handler`. `observeInputLatency` measures input to paint.
(#555) Migration: code that matches `grid-keypress-to-paint` in that warning matches
`grid-key-handler`.
