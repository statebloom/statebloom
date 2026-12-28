---
'@statebloom/view': patch
---

The development warning for an unnamed menu of `sb-context-menu` (SB405) no longer says to give the
trigger text, which does not name that menu. It says to set `aria-label` or `aria-labelledby` on
`[data-context-menu-content]` or on the trigger. Issue 566.
