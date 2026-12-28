---
'@statebloom/view': patch
---

An `sb-accordion-panel` has `role="region"` and its name only while it is open. A collapsed panel was an
empty landmark in the accessibility tree. It keeps `hidden="until-found"`, so find in page still opens
it. A style or test that selects collapsed panels by `[role="region"]` selects
`sb-accordion-panel` instead (#536).
