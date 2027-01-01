---
'@statebloom/view': patch
---

After Escape in the content of `sb-popover`, NVDA with Firefox says "collapsed" for the trigger, where it
could say "expanded" for a closed popover. The trigger has `aria-expanded="false"` at once; the focus returns
to it and the content closes two frames later, so a test that looks right after the key has to wait (#1043).
