---
'@statebloom/view': minor
---

New entry `@statebloom/view/shortcuts` for the keyboard shortcuts of an application (#1015).
`bindShortcuts(() => [{ keys: 'mod+k', run, disabled? }], { scope? })` listens and matches: `mod` is Command on a
Mac and Ctrl elsewhere, `g i` is a sequence, `?` matches the character on every layout, and a letter works on a
Cyrillic, Greek or Hebrew layout. Nothing runs while the user types without a modifier, during the composition of
an input method, or on the page behind a modal dialog. The list follows the signals it reads, so a setting can
switch a shortcut off or change it. `shortcutText()` writes `⌘K` or `Ctrl+K`, and `shortcutAria()` the value of
`aria-keyshortcuts`. Development reports a shortcut that cannot work (SB414).

The message catalog has a new group `shortcut` with the names of the keys. A translation typed with
`MessageCatalog` needs it.
