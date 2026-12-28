---
'@statebloom/view': minor
'@statebloom/ui': minor
---

An empty attribute of a number option, such as `min=""` or `maxlength=""`, now counts as absent and gives the
default, as in HTML. It was read as 0 before, so `<sb-input maxlength="">` took no text. This also applies to
number `props` of `defineView` and to the `value` attribute of a `formValue()` with a number as its default. White
space alone counts as empty. Write `0` where you mean it. A `parse` of your own still gets the empty text.
