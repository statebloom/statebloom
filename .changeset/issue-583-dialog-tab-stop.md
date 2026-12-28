---
'@statebloom/view': patch
---

The content of `sb-overlay`, and so of `dialog()` and `drawer()`, is a Tab stop only while it
scrolls. A dialog whose content fits no longer stops there, and an alert dialog without a body has no
empty stop. Text that grows after the dialog opened makes the stop when it starts to scroll.
