---
'@statebloom/ui': patch
---

`tabs()`, `<sb-tabs>`, and the actions of `dialog()`, `alertDialog()` and `drawer()` keep the keyboard focus on
the same tab or action when the list changes. Before, removing the item in front of the focused one moved the
focus to the next item, so Enter could select another tab or press "Delete" in place of "Retry". An action is
known by its `id`, else by its `label`: give an `id` to one whose label changes while it has the focus (#771).
