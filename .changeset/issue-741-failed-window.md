---
'@statebloom/local-first': patch
---

`setWindow` runs the query again when it asks for the window whose query failed (#741). A store of `createStoreCore` took that window for shown and answered without its rows, so the page kept its placeholders until a table changed or the user scrolled elsewhere.
