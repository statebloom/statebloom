---
'@statebloom/lint-preset': patch
'create-statebloom': patch
---

The ast-grep rule `mount-host-compose` (SB106) now checks only a file that imports `MountHost` or `ReactiveController` from `@statebloom/view/controllers`. Before, it reported every exported `mount*` function in the scaffold, although an application that uses `defineView` has no `MountHost` and the view README calls `mount*` internal. The rule stays an error where it applies. The scaffold README lists it with the other active rules (#68).
