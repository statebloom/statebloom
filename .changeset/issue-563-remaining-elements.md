---
'@statebloom/ui': minor
---

**Breaking:** `sb-avatar`, `sb-badge`, `sb-breadcrumb`, `sb-card`, `sb-data-list`, `sb-empty-state`,
`sb-error-state`, `sb-item`, `sb-pagination`, `sb-progress`, `sb-reject-notice`, `sb-skeleton`,
`sb-sparkline`, `sb-spinner`, `sb-sync-status` and `sb-tabs` have no `configuration` property. Each
option is a property of its own, and an attribute when it is text, a number, a boolean or a choice
(#563). The `…Configuration` types, `DataListElementItem`, `ErrorStateAction` and
`ErrorStateElementAction` are removed. `avatar()` and `tabs()` are new and return their tag.

**Breaking:** names that changed. `title` is `heading` on `emptyState()`, `item()` and their elements.
`badge({ ariaLabel })` is `badge({ label })`. `online` is `offline` in `syncStatus()`,
`SyncStatusState` and the result of `syncStatusState()`, whose input still takes `online`.
`sparkline(data, color, options)` is `sparkline({ data, color, label })`.
`errorState({ action, secondaryAction })` is `actionLabel`, `actionPending`, `secondaryActionLabel`,
`secondaryActionPending`, `testIds` and `onActionActivate({ action })`, and the event
`error-state-action` is `action-activate`. A breadcrumb entry has no `onClick`: use
`onItemActivate` or the `item-activate` event, which can be cancelled and is not fired for a modified
or middle click. `onPageChange` of `pagination()` receives `({ page }, event)`.

**Breaking:** `sb-pagination` goes to the page the user chose: it sets its own `page` and then fires
`page-change`. It therefore works from HTML alone. A `page` you write always applies, so write the
previous one in the listener to stay on it.

**Breaking:** `sb-tabs` uses `value` and `defaultValue` in place of `selected`, takes `label` and
`labelledby` in place of `ariaLabel` and `ariaLabelledby`, and `root-class` in place of the tablist's
`class`. It fires `input` and `change` when the selection changes. Choosing the selected tab again
reports nothing.

**Breaking:** the elements render after the current task when an option is written, so await
`updateComplete` before you read the DOM.

Migration: replace `element.configuration = { … }` with `Object.assign(element, { … })`, using the
names above, or write the attributes in HTML. Replace a callback in a configuration with a listener
for the event.
