---
'@statebloom/view': patch
---

`createAsyncResource` no longer stays `loading` without fetching when an effect on its signals or
`onChange` throws as a run starts. `run()` never rejects for such an error, or for one from
`onError`: the run goes on and the error is reported as an uncaught error. (#744)
