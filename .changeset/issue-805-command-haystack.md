---
'@statebloom/view': patch
---

The default command filter builds each item's search text once instead of on every keystroke. It is
kept per item object: to change an item's `label` or `keywords`, pass a new object, as the `readonly`
fields of `CommandItem` already ask (#805).
