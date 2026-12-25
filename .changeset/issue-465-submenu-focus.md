---
'@statebloom/view': patch
---

VoiceOver with Safari reads the first item of a submenu, and of a menu in the menubar. It said only the
name of the item that opened it. In `sb-menu`, `sb-context-menu` and `sb-menubar` the opened item is
highlighted at once and gets the focus 200 ms later; a key pressed before that acts on it. A test that
reads `document.activeElement` after opening one has to wait (#465).
