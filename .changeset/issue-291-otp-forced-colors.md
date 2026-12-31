---
'@statebloom/ui': patch
---

`sb-otp-input` no longer paints the hidden input's digits, caret and selection over the boxes under
forced colors (Windows High Contrast) in Chromium. The focused field shows an outline in the system
`Highlight` color there. The native selection highlight is hidden in every mode (#291).
