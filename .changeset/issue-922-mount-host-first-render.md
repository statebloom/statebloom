---
'@statebloom/view': patch
---

`MountHost` renders for the first time only after the `hostConnected` of every controller. Before, a controller
that called `requestUpdate()` from its `hostConnected` started a render at once, and the controllers after it got
`hostUpdate` and `hostUpdated` before they were connected. The updates requested meanwhile are now served by that
first render.
