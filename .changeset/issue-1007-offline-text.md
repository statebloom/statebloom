---
'@statebloom/ui': patch
---

The offline text of `syncStatus` and `<sb-sync-status>` with no write waiting is now "Offline. Changes will be sent when you are back online." (#1007). It said that changes are kept on this device, which no store of `@statebloom/local-first` does over a reload.
