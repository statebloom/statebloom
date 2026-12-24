---
'@statebloom/view': minor
'@statebloom/ui': minor
---

An element behaves the same whichever order a page or a framework sets it up in (#437):

- A `configuration` assigned before the tag is defined is applied when it is. `sb-avatar`, `sb-date-picker`, `sb-slider`, `sb-tabs`, `sb-combobox`, `sb-command` and `sb-overlay` stayed empty and ignored every later one. The same holds for `align` on `sb-popover` and `placement` on `sb-tooltip`.
- `sb-overlay` can be configured before it is in the document, as a framework does; it opens when it is inserted. Before, it threw.
- `hidden` on the tag hides the element, and a `display` written on the tag is kept. The elements that give their tag a `display` (`sb-avatar`, `sb-checkbox`, `sb-date-picker`, `sb-input`, `sb-input-otp`, `sb-slider`, `sb-switch`, `sb-textarea`, `sb-combobox`, `sb-command` and `sb-resizable`) overrode both, so Vue's `v-show` did not hide them on the first render.
- The parts of the compound elements take as properties what their markup takes as attributes, which is how React, Preact and Vue write them: `value` on `sb-radio`, `sb-toggle`, `sb-select-item` and `sb-accordion-item`, `type` and `collapsible` on `sb-accordion`, `type` and `orientation` on `sb-toggle-group`, and `orientation`, `min`, `max` and `step` on `sb-resizable`. They were read-only, so React threw and Vue dropped the value with a warning. `align` on `sb-popover` and `placement` on `sb-tooltip` can now be set from Svelte.
- `sb-menu`, `sb-menubar`, `sb-context-menu`, `sb-popover` and `sb-tooltip` work when their trigger and popup are added after the element, as Angular and the HTML parser do. Before, they stayed inert.

`@statebloom/view` exports the two helpers behind this for hand-written elements: `upgradeProperties(host, names)` and `setDefaultDisplay(host, display)`.
