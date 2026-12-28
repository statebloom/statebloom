---
'@statebloom/view': patch
---

A cleanup that runs while another effect is running no longer becomes part of that effect. Before, an
effect that disposed another effect, or read a computed with cleanups, also subscribed to the signals
those cleanups read. In `keyedMap`, a cleanup that read and wrote the same signal threw a false
`ReactiveCycleError` when its key was removed, and the key stayed. (#720)
