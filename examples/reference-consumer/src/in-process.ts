// The app's store in one process, for a test without a browser: the page's handle on one side, and on
// the other the multi-tab runtime and the app's store core, as `store.worker.ts` has them. The two
// talk by messages that are copied, as between a page and its worker.
import { asWorkspaceId } from '@statebloom/core';
import {
  createOptimisticStore,
  type BootReport,
  type MutationSender,
  type StoreHandle,
  type WorkerLike,
} from '@statebloom/local-first';
import { createMultiTabRuntime, type PgliteEngine } from '@statebloom/local-first/internal';
import { bookmarkRows } from './bookmark-rows';
import { createBookmarkCore } from './bookmark-store';
import type { ReferenceTable } from './schema';

export interface OpenBookmarksOptions {
  /** One engine that several boots open in turn, as they would one data directory. */
  engine?: PgliteEngine;
  onBootReport?: (report: BootReport) => void;
  send: MutationSender;
  takeOver?: true;
  userId: string;
  workspaceId: string;
}

export function openBookmarks(options: OpenBookmarksOptions): Promise<StoreHandle<ReferenceTable>> {
  const { engine, onBootReport, send, takeOver, userId, workspaceId } = options;
  const worker: WorkerLike = {
    onmessage: null,
    postMessage(message) {
      const data = structuredClone(message);
      queueMicrotask(() => runtime.handleTabRequest(data));
    },
    terminate() {},
  };
  const runtime = createMultiTabRuntime({
    createCore: createBookmarkCore({
      send: () => send,
      ...(engine === undefined ? {} : { openEngine: async () => engine }),
      ...(onBootReport === undefined ? {} : { onBootReport }),
    }),
    emitToTab(event) {
      const data = structuredClone(event);
      queueMicrotask(() => worker.onmessage?.({ data }));
    },
  });
  return createOptimisticStore<ReferenceTable>({
    dataDir: 'memory://',
    optimistic: [bookmarkRows],
    userId,
    worker,
    workspaceId: asWorkspaceId(workspaceId),
    ...(takeOver === undefined ? {} : { takeOver }),
  });
}
