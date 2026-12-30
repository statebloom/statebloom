---
'@statebloom/ui': patch
---

`dialog.js` and the module that opens its overlay no longer import each other (#820). `dialog`, `alertDialog`, `dialogBody`, `dialogFooter` and `drawer` behave as before.
