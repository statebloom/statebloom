// The page of the `*.browser.test.ts` files: one tab's store handle, its feed, and a scan of what the browser
// stores for the origin.
import { asWorkspaceId } from '@statebloom/core';
import { createSyncedStore, type StoreHandle } from '../../index.js';
import type { ServedNote } from '../../test/store-browser.js';
import workerUrl from './store.worker.ts?worker&url';

export interface OpenOptions {
  /** `createSyncedStore`'s limit for this boot; its default when absent. */
  bootTimeoutMs?: number;
}

// The page enforces Trusted Types.
type ScriptUrls = { createScriptURL: (url: string) => string };
const { trustedTypes } = globalThis as {
  trustedTypes?: { createPolicy: (name: string, rules: ScriptUrls) => ScriptUrls };
};
const policy = trustedTypes?.createPolicy('store-worker', {
  createScriptURL(url) {
    if (url !== workerUrl) throw new TypeError(`${url} is not the store worker`);
    return url;
  },
});
// What this page's worker does, for its console, which `browserSuite` prints when a test fails.
const TRACE = `trace:${crypto.randomUUID()}`;
new BroadcastChannel(TRACE).onmessage = ({ data }: MessageEvent<string>) => console.debug(data);

let store: StoreHandle<'notes'> | undefined;
let titles: string[] = [];

function opened(): StoreHandle<'notes'> {
  if (store === undefined) throw new Error('the page has no open store');
  return store;
}

const harness = {
  /** Opens the store and follows the titles of its notes. */
  async open(options: OpenOptions): Promise<void> {
    store = await createSyncedStore<'notes'>({
      ...options,
      userId: 'user-a',
      worker: new Worker(policy?.createScriptURL(workerUrl) ?? workerUrl, {
        name: TRACE,
        type: 'module',
      }),
      workspaceId: asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b'),
    });
    store.source<object, { title: string }>('notes').subscribe({}, (delta) => {
      if (delta.kind === 'reset') titles = delta.result.rows.map((row) => row.title);
    });
  },
  titles: () => titles,
  /** Brings the notes of the server into the store. */
  async pull(): Promise<void> {
    const notes = (await (await fetch('/api/notes')).json()) as ServedNote[];
    await opened().applyChanges('notes', [
      { op: 'reset' },
      ...notes.map((row) => ({ op: 'upsert' as const, row: { ...row } })),
      { op: 'snapshot-end' },
    ]);
  },
  /** Creates a note and gives its id, once the worker has stored the write. */
  async emit(title: string): Promise<string> {
    const id = crypto.randomUUID();
    await opened().emit({
      id: crypto.randomUUID(),
      entityTable: 'notes',
      entityId: id,
      change: { title },
      op: 'create',
      expectedRevision: 0,
      auditLabel: 'note.create',
      createdAt: 1,
    });
    return id;
  },
  flush: () => opened().flush(),
  /** How many writes have no answer from the server. */
  pending: async (): Promise<number> => (await opened().syncState()).pending,
  /** The names of all that the browser stores for the origin, with the files of its private file system when
   * `withFiles`. It rejects when the browser does not let the page look at one of them. */
  async stored({ withFiles }: { withFiles: boolean }): Promise<string[]> {
    const databases = (await indexedDB.databases()).map(({ name }) => `database ${name}`);
    const items = Object.keys(localStorage).map((key) => `item ${key}`);
    const files: string[] = [];
    if (withFiles) {
      const root = await navigator.storage.getDirectory();
      for await (const name of root.keys()) files.push(`file ${name}`);
    }
    return [...databases, ...files, ...items].sort();
  },
};

export type Harness = typeof harness;

Object.assign(globalThis, { harness });
