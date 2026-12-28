---
'@statebloom/view': patch
---

A scroll that brings no other row into view costs a list or table next to nothing (#756). It used to bind every
rendered row again and to write `aria-activedescendant` and `aria-labelledby` with the values they had, which
assistive technology and observers hear of. A row height in CSS units is no longer measured on each scroll.
