---
'@statebloom/router': patch
---

`navigate('')` of `createHistoryNavigator` drops the fragment and starts at the top of the page, as the other navigators do, instead of keeping the fragment and scrolling to its target again (#936).
