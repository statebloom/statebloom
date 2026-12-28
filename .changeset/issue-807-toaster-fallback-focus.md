---
'@statebloom/view': patch
---

When focus leaves the toasts of `sb-toaster` and the page's `main` landmark cannot take it, for example
because it is hidden, `main` no longer keeps a `tabindex="-1"`, and F6 or Escape no longer leaves the
focus on the toast (#807).
