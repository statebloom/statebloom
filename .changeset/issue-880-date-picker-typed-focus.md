---
'@statebloom/ui': patch
---

A date typed into `sb-date-picker` while its calendar is open no longer moves focus to the calendar button when it
is committed (#880). Shift+Tab goes to the control before the picker, Enter stays in the field, and both close the
calendar. A click on a day after typing takes that day. `change` for typed text can now fire before the calendar
closes; for a choice in the calendar it still fires after.
