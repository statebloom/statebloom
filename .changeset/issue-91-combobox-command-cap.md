---
'@statebloom/view': minor
---

`ComboboxElement` and `CommandElement` render at most 100 matches, followed by one "N more" line that is not an option (a `role="presentation"` row in the combobox listbox, a plain line beside the command grid). The `more` message changes its text. Keyboard navigation and Enter stay within the rendered options; type to narrow the list. The announced count, `aria-rowcount` and the command palette's live region still carry the full match count, and a capped combobox sets `aria-setsize` and `aria-posinset` on its options.

The matches for a query are now computed once per (query, options or items array) instead of in the key handler and again in every render, and each list uses one delegated `click` handler (`data-index`) instead of a handler per option. A custom `CommandConfiguration.filter` is called once per query, so it must be a pure function of `items` and `query`. `CommandElement` rows gain a `data-index` attribute.

`render()` keys its handler-wrapper cache by host first, so an inline `@click=${() => ...}` re-rendered over the same `host` no longer allocates a `WeakMap` per handler.
