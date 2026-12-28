---
'@statebloom/ui': minor
'@statebloom/view': minor
---

**New:** regions of a card, and a footer in dialogs and drawers (#583, #535).

- A child of a card with `data-card-media`, `data-card-header`, `data-card-body` or `data-card-footer`
  is a region, and `card()` takes `media`, `header` and `footer`. The media reaches the edges and is
  clipped to the corners, and the footer has a line above it. A card without regions looks as before.
- `dialog()`, `alertDialog()` and `drawer()` take `rootClass` for the panel. The token
  `--sb-overlay-padding` sets the padding of every dialog and drawer.
- `<sb-overlay>` has a `footer` property.
- Fixed: the content of a dialog or drawer no longer cuts the focus ring of a control at its edge.

**Changed:** the actions of a dialog or drawer are a footer under the content. They stay in view while a
long body scrolls, and they wrap when the panel is narrow. A text with no control in it still opens with
the focus on the close button, and on the first action only when all of the text shows.

**Breaking:** `dialogBody()` no longer renders the actions. If you give it to an `<sb-overlay>` yourself,
set its `footer` to `dialogFooter(options)`. The actions are no longer inside `[data-overlay-content]`
or inside the element your `class` option styles.

If a card has a child with one of the four `data-card-*` attributes for your own use, rename it.
