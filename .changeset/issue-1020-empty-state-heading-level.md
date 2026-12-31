---
'@statebloom/ui': minor
---

**Breaking:** `emptyState()` requires `headingLevel` (#1020). The default, `h3`, skipped a level under a page's
`<h1>`, and only the caller knows the outline. Migration: pass the level that follows the heading above it, such
as `headingLevel: 2` under an `<h1>`. `<sb-empty-state>` still renders an `h3` without `heading-level`.
