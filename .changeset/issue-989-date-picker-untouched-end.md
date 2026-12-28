---
'@statebloom/ui': patch
---

Editing one end of a range in `sb-date-picker` with `text-entry` no longer refuses the other end. The
`YYYY-MM-DD` text the picker had written there was read again, so a `parse` hook for another format, or a
`locale` with a calendar that could claim the year, such as `fa-IR` with `1404-10-25`, marked it as unreadable
(#989). A field the user has not changed now keeps its date.
