---
'@statebloom/view': patch
---

A collapsed `sb-accordion` panel is now hidden in browsers without `hidden="until-found"`, such as
Safari before 26.2. Its content stayed visible, in the Tab order and exposed to assistive technology
there (#389).
