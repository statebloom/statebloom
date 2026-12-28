---
'@statebloom/ui': minor
---

`sb-avatar`, `sb-badge`, `sb-breadcrumb`, `sb-card`, `sb-data-list`, `sb-empty-state`,
`sb-error-state`, `sb-item`, `sb-pagination`, `sb-progress`, `sb-reject-notice`, `sb-skeleton`,
`sb-sparkline`, `sb-spinner`, `sb-sync-status` and `sb-tabs` work from HTML (#563). `avatar()` and
`tabs()` are new and return their tag. **Breaking:** `DataListElementItem`, `ErrorStateAction` and
`ErrorStateElementAction` are removed.

**Breaking:** names that changed. `title` is `heading` on `emptyState()`, `item()` and their elements.
`badge({ ariaLabel })` is `badge({ label })`. `online` is `offline` in `syncStatus()`,
`SyncStatusState` and the result of `syncStatusState()`, whose input still takes `online`.
`sparkline(data, color, options)` is `sparkline({ data, color, label })`.
`errorState({ action, secondaryAction })` is `actionLabel`, `actionPending`, `secondaryActionLabel`,
`secondaryActionPending`, `testIds` and `onActionActivate({ action })`, and the event
`error-state-action` is `action-activate`. A breadcrumb entry has no `onClick`: use
`onItemActivate` or the `item-activate` event, which can be cancelled and is not fired for a modified
or middle click. `onPageChange` of `pagination()` receives `({ page }, event)`. Migration: rename each as listed.

**Breaking:** `sb-pagination` goes to the page the user chose: it sets its own `page` and then fires
`page-change`. It therefore works from HTML alone. A `page` you write always applies, so write the
previous one in the listener to stay on it.

**Breaking:** `sb-tabs` uses `value` and `defaultValue` in place of `selected`, takes `label` and
`labelledby` in place of `ariaLabel` and `ariaLabelledby`, and `root-class` in place of the tablist's
`class`. It fires `input` and `change` when the selection changes. Choosing the selected tab again
reports nothing.
