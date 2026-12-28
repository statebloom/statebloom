---
'@statebloom/view': patch
---

A published element leaves an attribute that the host wrote on its tag as it is. `disabled="disabled"` or
`disabled="true"` used to be rewritten to `disabled=""`, and moved to the control inside the tag, while
`disabled` stayed. Every spelling is now reported in development when the control is the author's (#861).
