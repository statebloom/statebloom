---
'@statebloom/view': minor
'@statebloom/ui': minor
---

Three status paths now speak (#49):

- `ComboboxElement` renders a visually hidden `role="status"` region with the match count ("3 results", "1 result", or the `noMatchLabel` for zero). It speaks 400 ms after the last keystroke or after the list opens, not on every key. The listbox is now named by the combobox `label`. The `results` message replaces the wording.
- The range `DatePickerElement` announces "Selected range: X to Y" when a range is committed by two calendar clicks, a preset or typed entry. The dialog's own live region closes with the dialog, so the picker said nothing before. The `rangeSelected` message replaces the sentence; it receives the endpoints formatted for `locale`.
- `spinner()` renders its `label` as visually hidden text inside the `role="status"` node and no longer sets `aria-label` on it. A live region announces content, not the name of an empty node. Code that read `aria-label` from a spinner should read its text content.
