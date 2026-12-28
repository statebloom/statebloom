---
'@statebloom/ui': patch
---

`<sb-file-input>` does less work at each step of an upload: it keeps its number formatters and checks the
limits of the files once per render (#769). A size just under a unit is shown in the next one: 999,999 bytes
are `1 MB` and no longer `1,000 kB`.
