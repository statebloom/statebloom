---
'@statebloom/view': patch
---

A `defineView` element inside another one, both defined before the page finished loading, connects once.
It used to render twice for each change, and to keep rendering after it was removed (#721).
