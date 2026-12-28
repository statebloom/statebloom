---
'@statebloom/view': patch
---

A `defineView` element that is removed while it is connecting (by a signal its `state()` writes, or by a
child that connects in its first render) no longer keeps rendering, and no longer acquires its
controllers. The disposers it registered run. An element moved while it is connecting keeps one state and
renders once (#722).
