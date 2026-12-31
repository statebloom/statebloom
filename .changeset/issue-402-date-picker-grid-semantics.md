---
'@statebloom/ui': minor
---

`sb-date-picker` exposes today, the range and invalidity to assistive technology (#402).

- Each calendar day is now the focusable `gridcell` itself, a `<td>` that carries `data-dp-day`,
  `data-date` and the state attributes, instead of a `role="button"` span inside it. Update CSS or
  tests that rely on the span.
- Today has `aria-current="date"`. A range grid has `aria-multiselectable="true"`, and every day from
  start to end is `aria-selected`.
- A picker-only trigger no longer carries `aria-invalid`, which a button does not take. An `invalid`
  one now renders `errorMessage` under it, and its description carries that message, or the new
  `invalidValue` message ("Invalid", visually hidden) when there is none.
