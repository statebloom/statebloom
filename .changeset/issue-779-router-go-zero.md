---
'@statebloom/router': patch
---

`go(0)` of `createHistoryNavigator` no longer reloads the page, and `go()` of all three navigators
does nothing for `NaN`, infinity and a fraction between -1 and 1 (#779).
