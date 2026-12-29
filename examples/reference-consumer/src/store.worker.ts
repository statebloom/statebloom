// The store worker of a tab. Each tab has its own, with a store in memory, and the server is what they share.
import type { MutationSender } from '@statebloom/local-first';
import {
  runStoreCore,
  type StoreRequest,
  type StoreSession,
} from '@statebloom/local-first/internal';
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

const handle = runStoreCore(createBookmarkCore(httpSender), (event) => self.postMessage(event));

self.onmessage = (e: MessageEvent<StoreRequest>) => handle(e.data);
