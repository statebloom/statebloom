---
'@statebloom/view': minor
'@statebloom/ui': patch
---

Accessible names now match what is on screen and stay current (#399).

- `sb-resizable` keeps its separator's name in step with the host's `aria-label` and
  `aria-labelledby`, and development builds report an unnamed separator (SB405).
- `fieldArray()` takes `removeText`, the visible text of the Remove buttons.
- `createVirtualList` takes `label`, the accessible name of the grid.
- `pagination()` with its own `previous` or `next` text and no matching name now uses that text as the
  accessible name, unless it is only a symbol.
- The `slider` documentation no longer says a `<label for>` names the thumb; use `label`,
  `ariaLabelledby` or `ariaLabel`.
