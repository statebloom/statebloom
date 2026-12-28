---
'@statebloom/view': patch
---

When the `state()` of a `defineView` element throws, the children written between its tags stay on the
page, with the focus. They used to disappear until a later connect succeeded (#749).
