---
'@statebloom/view': minor
'@statebloom/ui': patch
---

**Breaking:** `<sb-combobox>` opens its list on a click or tap on the field or its label, and has a
button (`data-combobox-toggle`) that opens and closes it. Until the user edits the text, the list
shows every option with the selected one highlighted, also when Arrow Up or Arrow Down opens it. So
Enter in a filled field that a click opened now selects the highlighted option instead of submitting
the form. The
button is named with `label`, so a query by that label now finds two elements. Migration: in tests,
query the field by role `combobox` and that name. `@statebloom/ui/styles.css` has the utilities for
the button. (#551)
