---
'@statebloom/observe': minor
---

**Breaking:** renamed, with no alias (#840).

- `parentId` on a trace event, and in the `detail` of its performance measure, is now `parentSpanId`.
- `sourceMapResolver` is now `createSourceMapResolver`.
