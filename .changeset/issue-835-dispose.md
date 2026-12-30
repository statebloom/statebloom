---
'@statebloom/view': patch
'@statebloom/ui': patch
'@statebloom/store': patch
'@statebloom/boundaries': patch
'@statebloom/router': patch
'@statebloom/devtools': patch
---

**Breaking:** every handle is released with `dispose()` (#835). There is no alias.

| Old                      | New                      |
| ------------------------ | ------------------------ |
| `DialogHandle.destroy()` | `DialogHandle.dispose()` |
| `DrawerHandle.destroy()` | `DrawerHandle.dispose()` |
| `TableHandle.destroy()`  | `TableHandle.dispose()`  |
| `VirtualList.destroy()`  | `VirtualList.dispose()`  |
| `StoreAdmin.destroy()`   | `StoreAdmin.dispose()`   |
| `ControllerDispose`      | `Dispose`                |

The errors of a disposed store say "after dispose" and "disposed before" where they said "destroy".

`Unsubscribe` is declared once, in `@statebloom/boundaries`. Every exported `subscribe*` names what it returns:
`Unsubscribe` for a subscription to a source of data, `Dispose` for any other.
