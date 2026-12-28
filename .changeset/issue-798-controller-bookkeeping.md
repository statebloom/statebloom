---
'@statebloom/view': patch
---

A render of an element with no controller attached allocates nothing for controllers, and the parts of a
compound (a select item, a radio, an accordion part) share one settled `updateComplete` promise (#798).
