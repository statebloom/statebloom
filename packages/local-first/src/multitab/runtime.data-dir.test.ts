// Tabs that spell one PGlite data directory differently open the same storage, so they must elect
// one leader and talk over one channel. Tabs on different directories must not.
import { asWorkspaceId } from '@statebloom/core';
import { describe, expect, it } from 'vitest';
import type { StoreRequest } from '../protocol.js';
import { channelName, lockScope } from './names.js';
import type { ChannelLike } from './protocol.js';
import { createMultiTabRuntime } from './runtime.js';
import {
  createChannelBus,
  makeFakeLockManager,
  makeFakeRegistry,
  readyAtBoot,
  waitFor,
} from './testing.js';

const WS = asWorkspaceId('7d1f3c2a-5b6e-4f80-9a1b-2c3d4e5f6a7b');

/** Boots one tab per spelling; returns the names used and the requests each tab's core handled. */
async function bootTabs(dataDirs: readonly string[]) {
  const buses = new Map<string, { open(): ChannelLike }>();
  const openChannel = (name: string): ChannelLike => {
    const bus = buses.get(name) ?? createChannelBus();
    buses.set(name, bus);
    return bus.open();
  };
  const locks = makeFakeLockManager();
  const registry = makeFakeRegistry();
  const tabs = dataDirs.map((dataDir, i) => {
    const handled: StoreRequest[] = [];
    let isLeader: boolean | undefined;
    const runtime = createMultiTabRuntime({
      clientId: `tab-${i}`,
      createCore: readyAtBoot(() => ({
        handle: async (req) => {
          handled.push(req);
        },
        dispose: async () => {},
      })),
      emitToTab: (event) => {
        if (event.kind === 'role') isLeader = event.isLeader;
      },
      locks,
      openChannel,
      registry,
    });
    runtime.handleTabRequest({ kind: 'boot', dataDir, userId: 'user-a', workspaceId: WS });
    return { handled, isLeader: () => isLeader, runtime };
  });
  await waitFor(() => tabs.some((tab) => tab.isLeader()));
  await waitFor(() => false, 5); // let a second leader appear, if there is one
  return {
    channels: [...buses.keys()],
    leaders: tabs.filter((tab) => tab.isLeader()).length,
    locks,
    tabs,
  };
}

describe('createMultiTabRuntime and the spelling of a dataDir', () => {
  it.each([
    ['idb://notes', 'idb://./notes'],
    ['idb://notes', 'idb:///notes/'],
    ['idb://notes', 'idb://other/../notes'],
    ['idb://notes', 'idb://../pglite/notes'],
    ['idb://../notes', 'idb://../../notes'],
    ['idb://.', 'idb:///'],
    ['opfs-ahp://notes/a', 'opfs-ahp:///notes//a/'],
    ['memfs2opfs://notes', 'memfs2opfs://notes/'],
  ])('%s and %s share one leader and one channel', async (first, second) => {
    const { channels, leaders, tabs } = await bootTabs([first, second]);
    expect(leaders).toBe(1);
    // An ordinary spelling names the channel as is.
    expect(channels).toEqual([`statebloom:${first}`]);

    tabs[1]?.runtime.handleTabRequest({ kind: 'flush' });
    await waitFor(() => tabs[0]?.handled.at(-1)?.kind === 'flush');
    expect(tabs[0]?.handled.at(-1)).toEqual({ kind: 'flush' });
    expect(tabs[1]?.handled).toEqual([]);
    for (const tab of tabs) await tab.runtime.dispose();
  });

  it('elects a leader for each different data directory', async () => {
    const dataDirs = [
      'idb://notes',
      'idb://Notes',
      'idb://../notes',
      'idb://notes/a',
      'idb://.',
      'idb://',
      'opfs-ahp://notes',
      'memfs2opfs://notes',
      'memory://notes',
      'memory://',
      './notes',
    ];
    const { channels, leaders, tabs } = await bootTabs(dataDirs);
    // One in memory is named with its workspace (`runtime.workspace.test.ts`).
    expect(channels.sort()).toEqual(
      dataDirs.map((dataDir) => channelName(lockScope(dataDir, WS))).sort()
    );
    expect(leaders).toBe(dataDirs.length);
    for (const tab of tabs) await tab.runtime.dispose();
  });
});
