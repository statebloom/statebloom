// The store worker of every tab. The tabs share one store core: the one that leads runs it, and the
// others relay their requests to it.
import type { MutationSender } from '@statebloom/local-first';
import {
  createMultiTabRuntime,
  type StoreSession,
  type TabRequest,
} from '@statebloom/local-first/internal';
import { unrestoredNotice } from './bookmark-app';
import { createBookmarkCore } from './bookmark-store';

/** Sends a write with the credentials the page gave; without any it stays queued. */
function httpSender(session: StoreSession): MutationSender {
  return async ({ body, method, path }) => {
    const auth = session.auth();
    if (auth === undefined) throw new Error('not signed in yet');
    const response = await fetch(`${auth.apiBaseUrl}${path}`, {
      body: JSON.stringify(body),
      headers: { authorization: `Bearer ${auth.token}`, 'content-type': 'application/json' },
      method,
    });
    return { body: await response.json(), status: response.status };
  };
}

const runtime = createMultiTabRuntime({
  createCore: createBookmarkCore({
    onBootReport(report) {
      const notice = unrestoredNotice(report);
      if (notice !== undefined) console.warn(notice);
    },
    send: httpSender,
  }),
  emitToTab: (event) => self.postMessage(event),
  locks: navigator.locks,
  openChannel: (name) => new BroadcastChannel(name),
});

self.onmessage = (e: MessageEvent<TabRequest>) => runtime.handleTabRequest(e.data);
