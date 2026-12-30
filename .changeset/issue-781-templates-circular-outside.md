---
'@statebloom/template-check': patch
---

`statebloom-template-check` no longer crashes with a `TypeError` when a circular type is reported outside
every template, for example at a template function that calls itself and has no return type. It
reports the `unchecked` finding (#781).
