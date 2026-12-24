---
'@statebloom/view': patch
---

`keyedRepeat` and the toast stack (`sb-toaster`) remove every node of a row or toast they take out.
Each one used to leave an empty comment node behind, so a list that lived long and changed often
kept growing in the DOM. (#448)
