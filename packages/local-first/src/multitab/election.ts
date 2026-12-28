// Per-dataDir leadership over an exclusive Web Lock. The lock holder is the leader; the browser
// releases it on document/worker teardown, so a waiter's callback fires (promotion).
import type { LockManagerLike } from './protocol.js';
import { lockName } from './names.js';

export interface Election {
  release(): void;
}

export function electLeader(
  dataDir: string,
  locks: LockManagerLike | undefined,
  onLeader: () => void
): Election {
  if (!locks) {
    onLeader(); // no Web Locks API: a lone tab is trivially the leader
    return { release: () => {} };
  }
  // `released` records a release() that lands while this waiter is still queued behind another
  // holder. When the browser eventually grants the lock, the callback must hand it straight back
  // (no onLeader(), no never-resolving hold promise); otherwise the disposed waiter would own the
  // lock forever and starve every later tab.
  let released = false;
  let release = (): void => {};
  void locks.request(lockName(dataDir), { mode: 'exclusive' }, () => {
    if (released) return Promise.resolve();
    // Hold the lock for the leader's lifetime; resolved by release() (or auto on teardown). Made first,
    // because onLeader() itself releases when it cannot lead.
    const { promise, resolve } = Promise.withResolvers<void>();
    release = resolve;
    onLeader();
    return promise;
  });
  return {
    release: () => {
      released = true;
      release();
    },
  };
}
