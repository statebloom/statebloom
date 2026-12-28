---
'@statebloom/view': patch
---

`MountHost.disconnect()` called from the render callback or from a `hostUpdate` or `hostUpdated`
hook ends the running flush. Before, the remaining hooks and the render still ran on the released
controllers, so a controller could subscribe or observe again with nothing left to release it. (#748)
