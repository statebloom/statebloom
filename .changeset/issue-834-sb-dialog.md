---
'@statebloom/view': patch
'@statebloom/ui': patch
---

**Breaking:** the modal element is `<sb-dialog>`, and the functions that open one start with `open` (#834).
There is no alias.

| Old                                            | New                                          |
| ---------------------------------------------- | -------------------------------------------- |
| `<sb-overlay>`                                 | `<sb-dialog>`                                |
| `OverlayElement`                               | `DialogElement`                              |
| `defineOverlay`                                | `defineDialog`                               |
| `OVERLAY_DEFAULT_TAG`                          | `DIALOG_DEFAULT_TAG`                         |
| `overlayDeclaration`                           | `dialogDeclaration`                          |
| `OverlaySize`                                  | `DialogSize`                                 |
| `OverlayPlacement`                             | `DialogPlacement`                            |
| `OverlayMessages`                              | `DialogMessages`                             |
| event `overlay-close`                          | `dialog-close`                               |
| `dialog()`                                     | `openDialog()`                               |
| `alertDialog()`                                | `openAlertDialog()`                          |
| `drawer()`                                     | `openDrawer()`                               |
| `data-overlay-content`, `data-overlay-stacked` | `data-dialog-content`, `data-dialog-stacked` |
| `--sb-overlay-padding`                         | `--sb-dialog-padding`                        |
| message catalog key `overlay`                  | `dialog`                                     |
| default `data-testid` `overlay`                | `dialog`                                     |
