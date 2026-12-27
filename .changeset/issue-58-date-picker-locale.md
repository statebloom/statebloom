---
'@statebloom/ui': minor
---

`date-picker` now follows the locale end to end. With no `locale` configured, the runtime default
locale is resolved once and used for the month and day names, the first day of the week and the order
typed dates are read in, so a German browser gets a Monday-first grid. Text entry accepts the
all-numeric date in the locale's order (`20/06/2026` for `fr-FR`) as well as `YYYY-MM-DD`, in any
Unicode decimal digits (`٢٠٢٦-٠٦-٢٠`); locales with a non-Gregorian calendar read `YYYY-MM-DD` only. A
new `parse: (text) => Date | null` option replaces the built-in reading for other formats.
The `outOfRange` message is a function that receives the bounds formatted for the locale (#58).

**Breaking:** a numeric date such as `03/04/2026` typed into a text-entry field was rejected and is
now read in the locale's order (March 4 for `en-US`). If you relied on the rejection, pass `parse` to
accept only the formats you want.
