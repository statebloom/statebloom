---
'@statebloom/view': minor
'@statebloom/ui': minor
---

A development build now warns once about each interactive element or composite widget that has no accessible name (SB405), and says how to name it. Before, only a resizable separator was reported. The warning can appear for code that was silent: an icon-only button or toggle, a slider or field without a `label`, a toggle group or menubar without `aria-label`, or a select whose only text is its placeholder. Production builds contain none of the check.

`tabs()` now asks for a `label` or a `labelledby`. Add one if `tsc` reports it.

`ElementDeclaration` has a new optional member, `names`: a selector of the rendered controls that need a name, for a declared element where that is not `control.rendered`.
