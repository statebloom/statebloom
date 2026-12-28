---
'@statebloom/router': patch
---

**Breaking:** `navigate()` and `createHref()` of all three navigators, and `resolveTo()`, throw a
`TypeError` for a `blob:` URL and for a URL with a username or password, also on the current origin
(#892). Migration: pass the path alone, and open a `blob:` URL with `location.assign()` or a plain
link.
