// What the elements that report a state say to a screen reader: the same as their template functions,
// once, and nothing when they are only moved.
import './test-setup.js';
import { ANNOUNCE_DEDUPE_WINDOW_MS, unmountAnnouncer } from '@statebloom/view/announcer';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountElement, update } from './elements.test.support.js';
import { defineEmptyState } from './empty-state.js';
import { defineConflictNotice } from './conflict-notice.js';
import { defineRejectNotice, type RejectNoticeReject } from './reject-notice.js';
import { defineSpinner } from './spinner.js';
import { defineSyncStatus } from './sync-status.js';
import { definePagination, pagination } from './pagination.js';
import { render } from '@statebloom/view';
import { de } from './messages.de.test.support.js';

beforeAll(() => {
  defineEmptyState();
  defineConflictNotice();
  defineRejectNotice();
  defineSpinner();
  defineSyncStatus();
  definePagination();
});
beforeEach(() => {
  vi.useFakeTimers();
  unmountAnnouncer();
});
afterEach(() => {
  document.body.replaceChildren();
  unmountAnnouncer();
  vi.useRealTimers();
});

/** What was said since the last call, once pending announcements are written. */
async function spoken(): Promise<string> {
  await vi.advanceTimersByTimeAsync(ANNOUNCE_DEDUPE_WINDOW_MS);
  const text = document.querySelector('[data-sb-live-region="polite"]')?.textContent ?? '';
  unmountAnnouncer();
  return text;
}

const move = (element: Element): void => {
  element.remove();
  document.body.append(element);
};

describe('<sb-spinner>', () => {
  it('speaks its label when it appears and when it changes, not when it moves', async () => {
    const element = mountElement('sb-spinner', { label: 'Loading mail' });
    expect(await spoken()).toBe('Loading mail');
    await update(element, { size: 'sm' });
    move(element);
    expect(await spoken()).toBe('');
    await update(element, { label: 'Still loading' });
    expect(await spoken()).toBe('Still loading');
  });

  it('says "Loading" without a label', async () => {
    document.body.append(document.createElement('sb-spinner'));
    expect(await spoken()).toBe('Loading');
  });

  it('is silent while hidden', async () => {
    const element = document.createElement('sb-spinner');
    element.hidden = true;
    document.body.append(element);
    expect(await spoken()).toBe('');
  });

  it('speaks each time hidden is taken off it', async () => {
    const element = document.createElement('sb-spinner');
    element.hidden = true;
    document.body.append(element);
    await spoken();
    element.hidden = false;
    expect(await spoken()).toBe('Loading');
    element.hidden = true;
    expect(await spoken()).toBe('');
    element.hidden = false;
    expect(await spoken()).toBe('Loading');
  });
});

describe('<sb-empty-state>', () => {
  it('speaks each time hidden is taken off it', async () => {
    const element = mountElement('sb-empty-state', { announce: true, heading: 'No matches' });
    expect(await spoken()).toBe('No matches');
    element.hidden = true;
    expect(await spoken()).toBe('');
    element.hidden = false;
    expect(await spoken()).toBe('No matches');
  });

  it('speaks only when asked to', async () => {
    const element = mountElement('sb-empty-state', { heading: 'No members' });
    expect(await spoken()).toBe('');
    await update(element, {
      announce: true,
      description: 'Clear a filter.',
      heading: 'No matches',
    });
    expect(await spoken()).toBe('No matches Clear a filter.');
  });
});

const press = (within: Element, name: string): void =>
  within.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!.click();

describe('<sb-pagination>', () => {
  const mounted = (options: Record<string, unknown> = {}): HTMLElement =>
    mountElement('sb-pagination', { page: 3, pageCount: 10, ...options });

  it('speaks the page the user chose, not one set from code or the current one', async () => {
    const element = mounted();
    await update(element, { page: 2 });
    expect(await spoken()).toBe('');
    const next = element.querySelector<HTMLElement>('button[aria-label="Next page"]')!;
    next.focus();
    next.click();
    expect(await spoken()).toBe('Page 3 of 10');
    expect(document.activeElement).toBe(next);
    await update(element, { label: 'Results' });
    move(element);
    press(element, 'Page 3');
    expect(await spoken()).toBe('');
  });

  it('speaks German with German messages', async () => {
    const element = mounted({ messages: de.pagination });
    press(element, 'Weiter zur nächsten Seite');
    expect(await spoken()).toBe('Seite 4 von 10');
  });

  it('says nothing when silent', async () => {
    const element = mounted({ silent: true });
    press(element, 'Next page');
    expect(await spoken()).toBe('');
  });

  it('speaks the page shown when the host has fewer pages after the event', async () => {
    const element = mounted();
    element.addEventListener('page-change', () => Object.assign(element, { pageCount: 2 }));
    press(element, 'Next page');
    expect(await spoken()).toBe('Page 2 of 2');
  });

  it('says nothing for the current page of a page number past the end', async () => {
    const element = mounted({ page: 12 });
    press(element, 'Page 10');
    expect(await spoken()).toBe('');
  });

  it('says nothing when the host goes back in the event', async () => {
    const element = mounted();
    element.addEventListener('page-change', () => Object.assign(element, { page: 3 }));
    press(element, 'Next page');
    expect(await spoken()).toBe('');
  });
});

describe('pagination()', () => {
  it('speaks the page the user chose, unless silent', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const options = { onPageChange: () => {}, page: 3, pageCount: 10 };
    render(pagination(options), host);
    press(host, 'Previous page');
    expect(await spoken()).toBe('Page 2 of 10');
    render(pagination({ ...options, silent: true }), host);
    press(host, 'Previous page');
    expect(await spoken()).toBe('');
  });
});

describe('<sb-sync-status>', () => {
  it('speaks when it goes offline and when it recovers, not for routine saves', async () => {
    const element = mountElement('sb-sync-status', { pending: 0 });
    await update(element, { pending: 1 });
    expect(await spoken()).toBe('');
    await update(element, { offline: true });
    expect(await spoken()).toBe('Offline. 1 change will be sent when you are back online.');
    move(element);
    expect(await spoken()).toBe('');
    await update(element, { offline: false, pending: 0 });
    expect(await spoken()).toBe('All changes saved.');
  });

  it('says what it shows when it was set up before it entered the page', async () => {
    const element = document.createElement('sb-sync-status');
    element.offline = true;
    expect(await spoken()).toBe('');
    document.body.append(element);
    expect(await spoken()).toBe('Offline. Changes will be sent when you are back online.');
  });
});

describe('<sb-conflict-notice>', () => {
  const conflict = (intentId: string) => ({ fields: [], intentId });
  const options = { keepMine: () => {}, store: { clearConflict: () => {} } };

  it('speaks once per new conflict, not when it moves', async () => {
    const element = mountElement('sb-conflict-notice', { ...options, conflicts: [conflict('a')] });
    expect(await spoken()).toBe('A change conflicts with a newer version.');
    await update(element, { conflicts: [conflict('a')] });
    move(element);
    expect(await spoken()).toBe('');
    await update(element, { conflicts: ['a', 'b', 'c'].map(conflict) });
    expect(await spoken()).toBe('2 changes conflict with a newer version.');
  });
});

describe('<sb-reject-notice>', () => {
  const reject = (intentId: string): RejectNoticeReject => ({ intentId });
  const options = { reapply: () => {}, store: { acknowledgeReject: () => {} } };

  it('speaks once per new reject, not when it moves', async () => {
    const element = mountElement('sb-reject-notice', { ...options, rejects: [reject('a')] });
    expect(await spoken()).toBe('A change was not saved.');
    await update(element, { rejects: [reject('a')] });
    move(element);
    expect(await spoken()).toBe('');
    await update(element, { rejects: [reject('a'), reject('b'), reject('c')] });
    expect(await spoken()).toBe('2 changes were not saved.');
  });
});
