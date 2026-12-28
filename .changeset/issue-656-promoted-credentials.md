---
'@statebloom/local-first': patch
---

A tab that becomes the store leader sends its writes with the credentials its own page set last with
`setAuth` (#656). Before, a tab that did not lead dropped them, so the store stopped sending after the
first tab closed until the application called `setAuth` again.

Call `setAuth` once in every tab, whether it leads or not. A call in `onRole` for this is no longer
needed. A `setAuth` for another user than the store's is now refused in a tab that does not lead too.
