---
'@statebloom/view': patch
---

An `OverlayElement` that closes itself, is re-opened and closes again before either `close` event has fired now reports exactly two closes. It counts its own pending `dialog.close()` events instead of holding one flag, so the second event is no longer taken for a native close that ran `onClose` a third time.
