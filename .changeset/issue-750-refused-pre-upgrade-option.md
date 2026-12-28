---
'@statebloom/view': patch
'@statebloom/ui': patch
---

A value that `checkOption()` refuses, written to a `declaredOptions()` element before its tag is
defined, no longer breaks the element for good. The error is passed to `reportError`, that option
stays unset and the upgrade goes on, so a later valid value takes effect. This includes `fields` of
`<sb-declarative-form>` with an empty or repeated name. (#750)
