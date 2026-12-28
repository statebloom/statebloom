---
'@statebloom/view': patch
---

`sb-select` no longer sorts its options by document position on every navigation and type-ahead key;
it keeps their order until an option is added, removed or moved (#804).
