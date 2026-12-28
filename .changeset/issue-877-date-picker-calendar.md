---
'@statebloom/ui': minor
---

**Breaking:** `sb-date-picker` shows the calendar of its `locale`. For `fa-IR` it drew the days of a Gregorian
month under a Persian heading. Now the heading, the day numbers, the month and year steps and the default
"This month" preset are Persian, and a `th-TH` picker steps through Buddhist years. Day numbers have the
digits of the locale, also in a Gregorian one such as `ar-EG`. `text-entry` reads the numeric date
of that calendar (`1404/10/25` for `fa-IR`, `15/1/2569` for `th-TH`) beside the Gregorian `YYYY-MM-DD`, and refuses
a year that could belong to the other calendar, so `1404-10-25` is refused for `fa-IR` and no longer taken
for the Gregorian year 1404. `value`, `min`, `max` and the submitted text stay a Gregorian `YYYY-MM-DD` (#877).
Migration: to keep Gregorian months, name them in the locale, for example `locale="fa-IR-u-ca-gregory"`; code
that reads a day number from the text of `[data-dp-day]` reads the `data-date` attribute instead.
