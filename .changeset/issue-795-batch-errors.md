---
'@statebloom/view': patch
---

`batch()` no longer loses the error of its function when an effect of its writes throws too. Both arrive
as one `AggregateError`, the function's error first. This also holds for a template `@event` handler and
for `render()`, which run in a batch. A single error is thrown unchanged. (#795)
