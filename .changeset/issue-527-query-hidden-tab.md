---
'@statebloom/local-first': patch
---

A one-shot `query()` on a projection source settles as soon as the worker's answer arrives. It waited
for the next animation frame, so in a hidden tab, which runs none, it stayed pending with its
subscription open until the tab was shown. `subscribe` and `subscribeFrames` still deliver once per
frame (#527).
