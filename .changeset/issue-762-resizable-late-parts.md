---
'@statebloom/view': patch
---

`sb-resizable` waits until both panes and the handle are there. When the second pane or your own step
buttons arrived after the handle, as in a streamed page, the pane was never sized and the element added
a second pair of step buttons (#762).
