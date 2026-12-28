---
'@statebloom/view': patch
'@statebloom/ui': patch
---

After a failed save, `value` of a `FormAssociatedElement` and what an outer form submits are the draft again
(#808). They stayed the value that was never committed until the next edit.
