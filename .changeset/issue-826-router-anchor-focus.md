---
'@statebloom/router': patch
---

Focus moves to a fragment's `<a name>` anchor without `href`, and to an `audio` or `video` element
without `controls`, so the next Tab continues from there. This applies to `createHistoryNavigator`
and `createRouteTransition` (#826).
