---
'@statebloom/router': patch
---

`createNavigationApiNavigator()` returns the History navigator in a browser without the Navigation
API, and warns once in development. It threw a `TypeError` there before (#673).
