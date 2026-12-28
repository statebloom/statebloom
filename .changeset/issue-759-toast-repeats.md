---
'@statebloom/view': patch
---

A toast without an action that equals one still in the queue of `sb-toaster` (same type, message and
options) joins it: it shows, is announced and is dismissed once, and `toast.retract()` takes the id of
every call. At most 20 toasts wait, not counting `persistent` ones; then the oldest is dropped. A loop that
raises errors no longer fills the queue without limit (#759).
