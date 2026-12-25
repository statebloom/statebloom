---
'@statebloom/view': patch
---

VoiceOver with Safari reads the title of a dialog that opens on a `sb-select` in full. It was cut off by
"collapsed" and the selected value, because the trigger wrote its unchanged state to `ElementInternals`
again and WebKit reports that as a change. `AriaDefaults` now writes a default there only when it differs
from the last one (#466).
