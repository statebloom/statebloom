---
'@statebloom/ui': patch
---

`sb-otp-input` accepts digits typed with an IME. Full-width and other Unicode decimal digits, typed or
pasted, become ASCII digits instead of being dropped, and the field no longer rewrites its value while a
composition is in progress, which cancelled it. The boxes show the digits being composed; `onInput` is
called once, when the composition ends, and no longer when a rejected character leaves the code
unchanged (#298).
