---
'@statebloom/local-first': minor
---

A write confirmed after a reload is collected when its row had synced before the reload (#856). The coordinator compared the write only with rows the feed had sent since the boot, so its intent stayed in the store until the feed sent that entity again. `flush`, `gc` and the boot now read the revision of the stored row when there is no such row. `createStoreCore` needs no change. If you call `bootCoordinator` yourself and a table's revision column is not `revision`, name it in the new `revisionColumns` option. An `IntentPersistence` of your own can have the new optional method `handedOff`.
