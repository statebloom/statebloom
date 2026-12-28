---
'@statebloom/router': patch
---

`stripBasename` strips a `basename` that ends in a slash, such as `'/app/'` from a `<base href>` or
Vite's `BASE_URL`. It returned the pathname unchanged before (#891).
