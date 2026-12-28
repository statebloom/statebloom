---
'@statebloom/view': minor
---

New: `createFrameWriter()` from `@statebloom/view/async`, for data that arrives faster than the
screen draws. `set(signal, value)` and `update(signal, fn)` keep one value per signal, and all are
applied in one `batch()` before the next paint, or after a timer on a hidden page. `flush()` applies
them now, and `dispose()` applies them and writes later values at once.

In development, a view that renders more than 20 times between two frames, outside an input event,
is now reported once as SB214.
