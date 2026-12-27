---
'@statebloom/local-first': minor
'@statebloom/testing': minor
---

An application can refuse a store that has been offline too long (#644). Give `createStoreCore` an
`offlineLimitMs` and call `store.confirmAccess()` each time your server has confirmed the user's access.
Past the limit the store is locked in every tab, at a boot and while it is open. Reads and writes reject with
`StoreLockedError`, open subscriptions get an empty result, and nothing is sent. Nothing is deleted:
`confirmAccess()` brings the rows back and sends the unsent writes. `store.onLock(listener)` tells the page.
`evict`, `evictProject`, `wipe` and `destroy` work while the store is locked.

- It is a barrier in the application. A person with the browser profile can still read the files.
- A clock set back by more than five minutes locks the store as well. One set back before the store was last
  used is not detected, and one set forward locks the store early.
- `applyChanges` is refused while the store is locked. Await `confirmAccess()` before you start the feed.
- Without the option nothing changes and nothing is stored.

**Breaking,** for a store core of your own and for a worker or a page that speaks the protocol itself: there
is a new request, `confirmAccess`, and a new event, `access`. Migration: answer `confirmAccess` with
`{ kind: 'answered', requestId }`. For a limit in your own core, pass `createOfflineLimit` to
`bootCoordinator` as `offlineLimit`. The README says how, in "A core of your own", and `expectStoreCore`
checks it when you give it `passOfflineLimit`.
