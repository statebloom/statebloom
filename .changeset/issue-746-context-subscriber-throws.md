---
'@statebloom/view': patch
---

A context subscriber that throws no longer keeps the other subscribers of its `ContextProvider` from
the value, and one that throws while the provider reconnects no longer stops the provider's later
updates or its `context-provider` announcement. The errors are thrown once every subscriber has been
called: one as it is, several as an `AggregateError`. (#746)
