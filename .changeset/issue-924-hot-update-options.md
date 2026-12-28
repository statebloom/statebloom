---
'@statebloom/view': patch
---

A hot update applies a changed `schedule`, `properties` default and `devtools.redact` of a `defineView`. Before, it
reported `swapped` and the old ones stayed in effect until a reload. A new default applies to the elements created
after the update; live elements keep their values.
