---
'@statebloom/view': minor
---

Every attribute of an element now has a property, so `.placement=${...}` and the like work.

- `sb-menu` and `sb-context-menu` have `placement`, `sb-toaster` has `duration`, and `sb-resizable`
  has `decreaseLabel` and `increaseLabel`. None of them writes its attribute.
- A change of `placement` (also on `sb-tooltip`) or of `align` on `sb-popover` now takes effect after
  the element is connected, and moves an open popup.
- A `placement` or `align` that is not one gives the default.
- A property written before the element is defined now wins over its attribute on `sb-tooltip` and
  `sb-popover`.
