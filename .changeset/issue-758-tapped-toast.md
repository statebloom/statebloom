---
'@statebloom/view': patch
---

A toast tapped on a touch screen goes away 3 seconds and its duration after the tap. It stayed until
something else was tapped, and held up the toasts behind it. An `sb-toaster` moved in the page while the
pointer or the focus was on a toast no longer keeps that hold (#758).
