---
'@statebloom/ui': patch
---

`sb-date-picker` with a malformed `locale`, such as `en_US`, uses the default locale and reports `SB302`, as
`sb-number-input` does. It rendered nothing before (#878).
