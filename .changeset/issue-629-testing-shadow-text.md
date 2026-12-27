---
'@statebloom/testing': patch
---

`renderSnapshot()` and the keyboard helpers report what an open shadow root shows. Before, they read the host's own children, so a select with a chosen option still read as its placeholder. A snapshot of an element with a shadow root now lists the shadow content, with each slot replaced by the nodes it shows. Update inline snapshots that contain such an element. jsdom has no manual slot assignment, which a select trigger uses, so there a snapshot of one shows the placeholder before the label. happy-dom and browsers show the label alone.
