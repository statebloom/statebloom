// The app's store in one process, for a test without a browser: the page's handle on one side, and on
// the other the app's store core, run as `store.worker.ts` runs it. The two talk by messages that are
// copied, as between a page and its worker.
import { asWorkspaceId } from '@statebloom/core';
import {
  createOptimisticStore,
  type MutationSender,
  type StoreHandle,
  type WorkerLike,
} from '@statebloom/local-first';
import { runStoreCore } from '@statebloom/local-first/internal';
import { bookmarkRows } from './bookmark-rows';
import { createBookmarkCore } from './bookmark-store';
import type { ReferenceTable } from './schema';

export interface OpenBookmarksOptions {
  send: MutationSender;
  userId: string;
  workspaceId: string;
}

export function openBookmarks({
  send,
  userId,
  workspaceId,
}: OpenBookmarksOptions): Promise<StoreHandle<ReferenceTable>> {
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(message) {
      const data = structuredClone(message);
      queueMicrotask(() => handle(data));
    },
    terminate() {},
  };
  const handle = runStoreCore(
    createBookmarkCore(() => send),
    (event) => {
      const data = structuredClone(event);
      queueMicrotask(() => worker.onmessage?.({ data }));
    }
  );
  return createOptimisticStore<ReferenceTable>({
    optimistic: [bookmarkRows],
    userId,
    worker,
    workspaceId: asWorkspaceId(workspaceId),
  });
}
