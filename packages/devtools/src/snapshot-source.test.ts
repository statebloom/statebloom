// @vitest-environment jsdom
// The intent logs that an installation puts into `devSnapshot()`.
import { expect, it, onTestFinished, vi } from 'vitest';
import { asEntityId } from '@statebloom/core';
import {
  createLocalStore,
  plainSignalFactory,
  type InspectionSnapshot,
  type StoreHandle,
} from '@statebloom/store';
import { devSnapshot } from '@statebloom/view/dev';
import { installStatebloomDevtools, type InstallStatebloomDevtoolsOptions } from './install.js';
import { resetRuntimeProfilers } from './install.test.support.js';
import {
  createLocalStoreIntentLogSource,
  createSyncedStoreIntentLogSourceFromHandle,
} from './intent-log-source.js';
import { createStoreSource } from './store-source.js';

function install(options: InstallStatebloomDevtoolsOptions): () => void {
  const remove = installStatebloomDevtools(options);
  onTestFinished(() => {
    remove();
    resetRuntimeProfilers();
  });
  return remove;
}

const INTENT = {
  auditLabel: '‹label 1›',
  change: { title: '‹string›' },
  entityId: '‹entity 1›',
  id: '‹intent 1›',
  status: 'pending',
  createdAt: 1,
} as unknown as InspectionSnapshot['intents'][number];
const handleOf = (inspect: () => Promise<InspectionSnapshot>): StoreHandle =>
  ({ inspect }) as unknown as StoreHandle;
const ANSWER: InspectionSnapshot = {
  conflicts: [],
  intents: [INTENT],
  subscriptions: [],
  traces: [],
};

it('redacts the log of a local store, which holds the values', async () => {
  const id = asEntityId('ada@example.com');
  const store = createLocalStore<{ phone: number; title: string }>({
    signalFactory: plainSignalFactory,
    base: { [id]: { revision: 1, value: { phone: 1, title: 'Call' } } },
  });
  store.update(id, { phone: 4_155_551_234 }, { auditLabel: 'contact.changed' });
  store.update(id, { title: 'Call Ada' });
  install({ label: 'left', timeTravel: createLocalStoreIntentLogSource(store) });

  const { stores } = await devSnapshot();
  expect(stores).toHaveLength(1);
  expect(stores[0]!.label).toBe('left');
  expect(stores[0]!.intents).toHaveLength(2);
  // The two steps still show that they touch one entity.
  expect(new Set(stores[0]!.intents.map((intent) => intent.entityId)).size).toBe(1);
  expect(Object.keys(stores[0]!.intents[0]!.change as object)).toEqual(['phone']);
  const text = JSON.stringify(stores);
  expect(JSON.parse(text)).toEqual(stores);
  expect(text).not.toMatch(/example\.com|4155551234|Call|contact\.changed/);
});

it('has what the inspector gets from a synced store, without its traces', async () => {
  const handle = handleOf(async () => ANSWER);
  install({ store: createStoreSource(handle) });
  expect((await devSnapshot()).stores).toEqual([{ conflicts: [], intents: [INTENT] }]);
});

it('reads a synced store that was only given for time travel, and stops', async () => {
  const inspect = vi.fn(async () => ANSWER);
  const source = createSyncedStoreIntentLogSourceFromHandle(handleOf(inspect));
  install({ timeTravel: source });
  expect((await devSnapshot()).stores).toEqual([{ conflicts: [], intents: [INTENT] }]);
  await Promise.resolve();
  expect(source.getIntents()).toHaveLength(1);
  expect(inspect).toHaveBeenCalledTimes(1);
});

it('says that a store did not answer, and forgets it with its installation', async () => {
  const remove = install({
    store: createStoreSource(handleOf(() => Promise.reject(new Error('closed for ada')))),
  });
  expect((await devSnapshot()).stores).toEqual([{ conflicts: [], intents: [], unavailable: true }]);
  remove();
  expect((await devSnapshot()).stores).toEqual([]);
});
