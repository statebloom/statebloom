---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** state the library writes is styled off a `data-*` attribute, no longer off its ARIA
attribute (#496). The ARIA attributes themselves are unchanged. New hooks:

- `data-state="open"` or `"closed"` on `[data-menu-trigger]`, `[data-popover-trigger]`,
  `[data-menubar-item]` and an item that owns a submenu;
- `data-submenu` on an item that owns a submenu;
- `data-orientation` on `[data-resizable-handle]`, and `data-disabled` on a `[data-resizable-step]`
  button at `min` or `max`;
- `data-disabled` on Previous and Next of `pagination()` at the first and last page, and
  `data-current` on the current page.

`menuTriggerClass()`, `menubarTriggerClass()`, `menuItemClass()`, `popoverTriggerClass()`,
`resizableHandleClass()`, `resizableStepClass()`, `pagination()` and the options of `sb-combobox` use
these hooks. `aria-disabled` on a menu or menubar item, and `aria-pressed` and `aria-disabled` on a
button, are still styled, because your application writes them.

Migration: a class passed to one of these functions to override its look uses the new variant:
`data-[state=open]:` for `aria-expanded:`, `data-[submenu]:` for `aria-[haspopup=menu]:`,
`data-[orientation=vertical]:` for `aria-[orientation=vertical]:`, `data-[disabled]:` for
`aria-disabled:` on a step button, and `data-[current]:` for `aria-[current=page]:`. If you use these
classes without the StateBloom element, write the `data-*` attribute where you wrote the ARIA one. An
`aria-disabled` you write on your own `[data-resizable-step]` button no longer mutes it.
