---
'@statebloom/view': patch
---

The command palette (`sb-command`, `command()`) says its match count 400 ms after the last keystroke,
as the combobox does, so VoiceOver says "0 results" when a search finds nothing. The default
`results` message says "1 result" for one match (#459).
