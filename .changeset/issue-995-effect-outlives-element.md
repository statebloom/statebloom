---
'@statebloom/view': minor
'@statebloom/lint-preset': minor
---

Development reports an `effect()` that `state()` created and that still runs after its element was removed (SB215,
#995). It names the component and the fix, `host.addDisposer(effect(...))` or a controller. An effect that is
registered, stopped, started by a controller or created inside `unowned()` is not reported, and neither is a move
of the element. The new lint rule `effect-without-disposer` (warning) finds an `effect(...)` in `state` whose result
is thrown away.
