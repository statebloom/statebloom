// One set of options per element that wraps a template function, for the behavior every one of them
// shares (`elements.test.ts`, `elements.a11y.test.ts`).
import { defineAppShell } from './app-shell.js';
import { defineBadge } from './badge.js';
import { defineBreadcrumb } from './breadcrumb.js';
import { defineCallout } from './callout.js';
import { defineCard } from './card.js';
import { defineDataList } from './data-list.js';
import { defineEmptyState } from './empty-state.js';
import { defineErrorState } from './error-state.js';
import { defineItem } from './item.js';
import { definePagination } from './pagination.js';
import { defineProgress } from './progress.js';
import { defineConflictNotice } from './conflict-notice.js';
import { defineRejectNotice } from './reject-notice.js';
import { defineSideNav } from './side-nav.js';
import { defineSkeleton } from './skeleton.js';
import { defineSparkline } from './sparkline.js';
import { defineSpinner } from './spinner.js';
import { defineSyncStatus } from './sync-status.js';

export type AnyElement = HTMLElement & { readonly updateComplete: Promise<void> };

type Tag =
  | 'sb-app-shell'
  | 'sb-badge'
  | 'sb-breadcrumb'
  | 'sb-callout'
  | 'sb-card'
  | 'sb-conflict-notice'
  | 'sb-data-list'
  | 'sb-empty-state'
  | 'sb-error-state'
  | 'sb-item'
  | 'sb-pagination'
  | 'sb-progress'
  | 'sb-reject-notice'
  | 'sb-side-nav'
  | 'sb-skeleton'
  | 'sb-sparkline'
  | 'sb-spinner'
  | 'sb-sync-status';
type OptionsOf<K extends Tag> = Partial<HTMLElementTagNameMap[K]>;

/** Writes `options` and waits for the render they ask for. */
export async function update(element: HTMLElement, options: object): Promise<void> {
  Object.assign(element, options);
  await (element as AnyElement).updateComplete;
}

export interface Fixture {
  readonly define: () => void;
  readonly markup: readonly [string, string];
  /** A first set of options and a later one, each with markup only it renders. */
  readonly options: readonly [object, object];
  /** The node that must survive an update; absent when the tag itself is the component. */
  readonly root?: string;
  readonly tag: Tag;
}

const fixture = <K extends Tag>(
  tag: K,
  define: () => void,
  root: string | undefined,
  first: readonly [OptionsOf<K>, string],
  second: readonly [OptionsOf<K>, string]
): Fixture => ({
  options: [first[0], second[0]],
  define,
  markup: [first[1], second[1]],
  tag,
  ...(root === undefined ? {} : { root }),
});

const store = { acknowledgeReject: () => {} };
const conflictStore = { resolveConflict: () => {} };
const crumbs = [
  { href: '#home', label: 'Home' },
  { href: '#reports', label: 'Reports' },
];

export const FIXTURES: readonly Fixture[] = [
  fixture(
    'sb-app-shell',
    defineAppShell,
    undefined,
    [{ testId: 'shell' }, 'data-testid="shell"'],
    [{ testId: 'frame' }, 'data-testid="frame"']
  ),
  fixture(
    'sb-badge',
    defineBadge,
    undefined,
    [{ label: '3 unread', tone: 'info' }, 'aria-label="3 unread"'],
    [{ label: '4 unread', tone: 'info' }, 'aria-label="4 unread"']
  ),
  fixture(
    'sb-breadcrumb',
    defineBreadcrumb,
    'nav',
    [{ items: crumbs, label: 'Location' }, 'Reports'],
    [{ items: [crumbs[0]!, { href: '#q', label: 'Quarterly' }], label: 'Location' }, 'Quarterly']
  ),
  fixture(
    'sb-callout',
    defineCallout,
    '[data-tone]',
    [{ heading: 'Saved' }, 'Saved'],
    [{ heading: 'Not saved' }, 'Not saved']
  ),
  fixture(
    'sb-card',
    defineCard,
    undefined,
    [{ testId: 'plan' }, 'data-testid="plan"'],
    [{ testId: 'bill' }, 'data-testid="bill"']
  ),
  fixture(
    'sb-data-list',
    defineDataList,
    'dl',
    [{ items: [{ term: 'Owner', values: ['Ada'] }] }, 'Ada'],
    [{ items: [{ term: 'Owner', values: ['Grace'] }] }, 'Grace']
  ),
  fixture(
    'sb-empty-state',
    defineEmptyState,
    'h3',
    [{ heading: 'No members' }, 'No members'],
    [{ heading: 'No matches' }, 'No matches']
  ),
  fixture(
    'sb-error-state',
    defineErrorState,
    '[role="alert"]',
    [{ message: 'Load failed' }, 'Load failed'],
    [{ message: 'Save failed' }, 'Save failed']
  ),
  fixture(
    'sb-item',
    defineItem,
    'p',
    [{ heading: 'Report' }, 'Report'],
    [{ heading: 'Invoice' }, 'Invoice']
  ),
  fixture(
    'sb-pagination',
    definePagination,
    'nav',
    [{ page: 1, pageCount: 4 }, 'Page 1 of 4'],
    [{ page: 2, pageCount: 4 }, 'Page 2 of 4']
  ),
  fixture(
    'sb-progress',
    defineProgress,
    '[role="progressbar"]',
    [{ label: 'Upload', value: 30 }, 'aria-valuenow="30"'],
    [{ label: 'Upload', value: 60 }, 'aria-valuenow="60"']
  ),
  fixture(
    'sb-conflict-notice',
    defineConflictNotice,
    '[data-sb-conflict-notice]',
    [
      { conflicts: [{ fields: [], intentId: 'a' }], keepMine: () => {}, store: conflictStore },
      'data-conflict-id="a"',
    ],
    [
      { conflicts: [{ fields: [], intentId: 'b' }], keepMine: () => {}, store: conflictStore },
      'data-conflict-id="b"',
    ]
  ),
  fixture(
    'sb-reject-notice',
    defineRejectNotice,
    '[data-sb-reject-notice]',
    [{ reapply: () => {}, rejects: [{ intentId: 'a' }], store }, 'data-reject-id="a"'],
    [{ reapply: () => {}, rejects: [{ intentId: 'b' }], store }, 'data-reject-id="b"']
  ),
  fixture(
    'sb-side-nav',
    defineSideNav,
    undefined,
    [{ testId: 'links' }, 'data-testid="links"'],
    [{ testId: 'pages' }, 'data-testid="pages"']
  ),
  fixture(
    'sb-skeleton',
    defineSkeleton,
    '[aria-hidden]',
    [{ shape: 'block' }, 'sb:h-24'],
    [{ shape: 'circle' }, 'sb:w-10']
  ),
  fixture(
    'sb-sparkline',
    defineSparkline,
    'svg',
    [{ color: 'red', data: [1, 2], label: 'Rising' }, 'Rising'],
    [{ color: 'red', data: [2, 1], label: 'Falling' }, 'Falling']
  ),
  fixture(
    'sb-spinner',
    defineSpinner,
    '[role="status"]',
    [{ label: 'Loading mail' }, 'Loading mail'],
    [{ label: 'Loading files' }, 'Loading files']
  ),
  fixture(
    'sb-sync-status',
    defineSyncStatus,
    'p',
    [{ pending: 1 }, 'Saving 1 change.'],
    [{ pending: 2 }, 'Saving 2 changes.']
  ),
];

/** A connected element of a defined tag, set up before it enters the document. */
export function mountElement<K extends Tag>(
  tag: K,
  options: OptionsOf<K>
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  Object.assign(element, options);
  document.body.append(element);
  return element;
}

/** Load the checked-in stylesheet, which has no CSS reset. */
export async function loadStyles(): Promise<void> {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const { promise: loaded, resolve, reject } = Promise.withResolvers<Event>();
  sheet.addEventListener('load', resolve);
  sheet.addEventListener('error', reject);
  document.head.append(sheet);
  await loaded;
}
