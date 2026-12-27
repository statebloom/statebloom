---
'@statebloom/view': patch
---

A scrolled `sb-table` or `sb-virtual-list` no longer goes blank in Chromium when `rowHeight`,
`overscan`, `multiselectable`, `keymap` or the set of `columns` changes. The rows at the restored
scroll position show at once, and `window-change` asks for them (#660).
