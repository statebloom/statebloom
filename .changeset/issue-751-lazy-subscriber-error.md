---
'@statebloom/view': patch
---

`createLazyComponent` no longer reports a component that loaded as failed when a subscriber of its
signals throws, for example a view whose template fails on the first render. `load()` resolves, `error`
stays `undefined`, `onError` is not called and the loader does not run again. The subscriber's error is
reported as an uncaught error. (#751)
