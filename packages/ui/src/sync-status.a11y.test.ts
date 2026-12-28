// syncStatus: the line reflects offline, pending, retrying and not-sent writes, stays empty (but
// keeps its height) when everything is saved, and announces a change of state once, politely.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Announcer from '@statebloom/view/announcer';
import { render } from '@statebloom/view';
import {
  syncStatus,
  syncStatusClass,
  syncStatusPhase,
  syncStatusState,
  type SyncStatusOptions,
} from './sync-status.js';

const { announce } = vi.hoisted(() => ({ announce: vi.fn() }));
vi.mock('@statebloom/view/announcer', async (importOriginal) => ({
  ...(await importOriginal<typeof Announcer>()),
  announce,
}));

let container: HTMLDivElement;

function show(options: SyncStatusOptions): HTMLElement {
  render(syncStatus(options), container);
  return container.querySelector<HTMLElement>('[data-sb-sync-status]')!;
}

beforeEach(() => {
  announce.mockClear();
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('syncStatus: what it shows', () => {
  it('is empty when everything is saved, and keeps its line height', () => {
    const line = show({ pending: 0 });
    expect(line.dataset.phase).toBe('synced');
    expect(line.textContent?.trim()).toBe('');
    expect(line.className).toContain('min-h-5');
  });

  it('shows the number of writes on their way', () => {
    const line = show({ pending: 2 });
    expect(line.dataset.phase).toBe('saving');
    expect(line.textContent?.trim()).toBe('Saving 2 changes.');
  });

  it('shows offline with the writes waiting to be sent', () => {
    expect(show({ offline: true, pending: 0 }).textContent?.trim()).toBe(
      'Offline. Changes are kept on this device.'
    );
    const line = show({ offline: true, pending: 1 });
    expect(line.dataset.phase).toBe('offline');
    expect(line.textContent?.trim()).toBe(
      'Offline. 1 change will be sent when you are back online.'
    );
  });

  it('says offline that the browser may delete changes it does not keep for good', () => {
    const text = (options: SyncStatusOptions) =>
      show({ offline: true, ...options }).textContent?.trim();
    for (const durability of ['best-effort', 'memory'] as const) {
      expect(text({ durability, pending: 0 })).toBe(
        'Offline. Changes are saved on this device, but the browser may delete them.'
      );
      expect(text({ durability, pending: 2 })).toBe(
        'Offline. 2 changes will be sent when you are back online. Until then the browser may delete them.'
      );
    }
    expect(text({ durability: 'persistent', pending: 0 })).toBe(
      'Offline. Changes are kept on this device.'
    );
  });

  it('shows a retried write, and writes not sent after the retry cap', () => {
    expect(show({ pending: 1, retrying: 1 }).dataset.phase).toBe('retrying');
    const line = show({ pending: 3, retrying: 1, unanswered: 2 });
    expect(line.dataset.phase).toBe('stalled');
    expect(line.textContent?.trim()).toBe('2 changes could not be sent.');
  });

  it('takes translated copy', () => {
    const line = show({
      messages: { offline: (pending) => `Hors ligne (${pending})` },
      offline: true,
      pending: 4,
    });
    expect(line.textContent?.trim()).toBe('Hors ligne (4)');
  });

  it('is not a live region itself, so nothing is spoken twice', () => {
    const line = show({ offline: true, pending: 1 });
    expect(line.hasAttribute('role')).toBe(false);
    expect(line.hasAttribute('aria-live')).toBe(false);
  });

  it('keeps the same height class in every phase', () => {
    for (const phase of ['offline', 'retrying', 'saving', 'stalled', 'synced'] as const) {
      expect(syncStatusClass(phase)).toContain('min-h-5');
    }
  });
});

describe('syncStatus: announcements', () => {
  it('does not announce the routine saving and saved of a write', () => {
    show({ pending: 0 });
    show({ pending: 1 });
    show({ pending: 0 });
    expect(announce).not.toHaveBeenCalled();
  });

  it('announces going offline and coming back, once each', () => {
    show({ pending: 0 });
    show({ offline: true, pending: 1 });
    show({ offline: true, pending: 2 });
    expect(announce).toHaveBeenCalledExactlyOnceWith(
      'Offline. 1 change will be sent when you are back online.'
    );
    show({ pending: 2 });
    expect(announce).toHaveBeenLastCalledWith('Saving 2 changes.');
    show({ pending: 0 });
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it('announces a retry and the save that ends it', () => {
    show({ pending: 1 });
    show({ pending: 1, retrying: 1 });
    expect(announce).toHaveBeenLastCalledWith('The server did not answer. Trying again.');
    show({ pending: 0 });
    expect(announce).toHaveBeenLastCalledWith('All changes saved.');
  });

  it('announces a page that opens offline', () => {
    show({ offline: true, pending: 0 });
    expect(announce).toHaveBeenCalledExactlyOnceWith('Offline. Changes are kept on this device.');
  });
});

describe('syncStatusState', () => {
  it('counts the unconfirmed writes, the retried ones and the unanswered rejects', () => {
    const state = syncStatusState({
      intents: [
        { status: 'queued' },
        { status: 'pending' },
        { status: 'confirmed' },
        { status: 'rejected' },
        { status: 'superseded' },
        { status: 'queued' },
      ],
      online: true,
      rejects: [{ reason: 'refused' }, { reason: 'unanswered' }, {}],
      retrying: [{}],
    });
    expect(state).toEqual({ offline: false, pending: 3, retrying: 1, unanswered: 1 });
    expect(syncStatusPhase(state)).toBe('stalled');
  });

  it('takes the count of a sync state, as the worker store handle delivers it', () => {
    const state = syncStatusState({
      online: true,
      pending: 2,
      rejects: [{ reason: 'refused' }],
      retrying: [{}],
    });
    expect(state).toEqual({ offline: false, pending: 2, retrying: 1, unanswered: 0 });
    expect(syncStatusPhase(state)).toBe('retrying');
  });
});
