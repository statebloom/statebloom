---
'@statebloom/ui': patch
---

Page Up, Page Down and Shift with an arrow key on `sb-slider` without a `large-step` move ten whole steps (#932).
With `step="0.09"` they moved nine, to 0.81 instead of 0.9.
