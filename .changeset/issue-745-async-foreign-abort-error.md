---
'@statebloom/view': minor
---

**Breaking:** `createAsyncResource` treats an `AbortError` it did not cause as a failure: when the
fetcher rejects with one while the run's signal is not aborted, `error` is set and `onError` is
called. Before, the run ended with no error. Migration: a fetcher that aborts its own request and
means no failure by it catches that `AbortError` and resolves. (#745)
