---
'@statebloom/ui': minor
---

`sparkline()` takes an optional `label`. With one, the chart is exposed as
an image with that name (`role="img"` and `aria-label` on the `<svg>`, and on the placeholder shown
without enough data) instead of being hidden from assistive technology. Without one, the output is
unchanged. The new `SparklineOptions` type names the options (#371).
