---
'@statebloom/testing': patch
---

The `boot` rung of `statebloom-verify` no longer fails on a module script from another origin in
`index.html`. It skips it, as it does a classic script, and lists it under "Not exercised" (#899).
