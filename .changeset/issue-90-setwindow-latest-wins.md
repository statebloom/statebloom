---
'@statebloom/local-first': patch
---

A fast scroll no longer leaves a backlog of stale windowed queries. A source's `setWindow` now posts at most once per animation frame (once per microtask where `requestAnimationFrame` does not exist, or through the `schedule` option when given), with the latest window asked for; before, every call was posted. The worker replaces a queued `setWindow` that has not started with a newer one for the same subscription instead of running both; other requests keep their order. The default `schedule` falls back to a microtask where `requestAnimationFrame` does not exist, for delta frames too (#90).
