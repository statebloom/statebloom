---
'@statebloom/view': minor
'@statebloom/devtools': minor
---

In development, `RenderStat.lastCauses` of `@statebloom/view/dev` says why a host rendered last (#703): the
signals that were written, with their name or the place where they were created, an input of the element, a
context value, `requestUpdate()`, or its connect. The type is `RenderCause`, and `recordRender()` takes the causes
as a third argument. The render HUD of `@statebloom/devtools` shows them. A production bundle has none of it.
