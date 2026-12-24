// One configuration per element that wraps a template function, for the behavior every one of them
// shares (`elements.test.ts`, `elements.a11y.test.ts`).
import { defineBadge } from './badge.js';
import { defineBreadcrumb } from './breadcrumb.js';
import { defineButton } from './button.js';
import { defineCard } from './card.js';
import { defineCheckboxGroup } from './checkbox-group.js';
import type { ConfigurationElement } from './configuration-element.js';
import { defineDataList } from './data-list.js';
import { defineEmptyState } from './emptyState.js';
import { defineErrorState } from './errorState.js';
import { defineItem } from './item.js';
import { definePagination } from './pagination.js';
import { defineProgress } from './progress.js';
import { defineRejectNotice } from './reject-notice.js';
import { defineSkeleton } from './skeleton.js';
import { defineSparkline } from './sparkline.js';
import { defineSpinner } from './spinner.js';
import { defineSyncStatus } from './sync-status.js';

export type AnyElement = ConfigurationElement<object>;

type Tag = {
  [K in keyof HTMLElementTagNameMap]: HTMLElementTagNameMap[K] extends ConfigurationElement<infer _>
    ? K
    : never;
}[keyof HTMLElementTagNameMap];
type ConfigurationOf<K extends Tag> = NonNullable<HTMLElementTagNameMap[K]['configuration']>;

export interface Fixture {
  /** A first configuration and a later one, each with markup only it renders. */
  readonly configurations: readonly [object, object];
  readonly define: () => void;
  readonly markup: readonly [string, string];
  /** The node that must survive an update; absent when the tag itself is the component. */
  readonly root?: string;
  readonly tag: Tag;
}

const fixture = <K extends Tag>(
  tag: K,
  define: () => void,
  root: string | undefined,
  first: readonly [ConfigurationOf<K>, string],
  second: readonly [ConfigurationOf<K>, string]
): Fixture => ({
  configurations: [first[0], second[0]],
  define,
  markup: [first[1], second[1]],
  tag,
  ...(root === undefined ? {} : { root }),
});

const store = { acknowledgeReject: () => {} };
const crumbs = [
  { href: '#home', label: 'Home' },
  { href: '#reports', label: 'Reports' },
];

export const FIXTURES: readonly Fixture[] = [
  fixture(
    'sb-badge',
    defineBadge,
    undefined,
    [{ ariaLabel: '3 unread', tone: 'info' }, 'aria-label="3 unread"'],
    [{ ariaLabel: '4 unread', tone: 'info' }, 'aria-label="4 unread"']
  ),
  fixture(
    'sb-breadcrumb',
    defineBreadcrumb,
    'nav',
    [{ items: crumbs, label: 'Location' }, 'Reports'],
    [{ items: [crumbs[0]!, { href: '#q', label: 'Quarterly' }], label: 'Location' }, 'Quarterly']
  ),
  fixture(
    'sb-button',
    defineButton,
    'button',
    [{ content: 'Save' }, 'Save'],
    [{ content: 'Publish' }, 'Publish']
  ),
  fixture(
    'sb-card',
    defineCard,
    undefined,
    [{ testId: 'plan' }, 'data-testid="plan"'],
    [{ testId: 'bill' }, 'data-testid="bill"']
  ),
  fixture(
    'sb-checkbox-group',
    defineCheckboxGroup,
    'fieldset',
    [{ items: [{ checked: true, label: 'Email', value: 'e' }], label: 'Channels' }, 'Channels'],
    [{ items: [{ checked: true, label: 'Email', value: 'e' }], label: 'Notify me' }, 'Notify me']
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
    [{ title: 'No members' }, 'No members'],
    [{ title: 'No matches' }, 'No matches']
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
    [{ title: 'Report' }, 'Report'],
    [{ title: 'Invoice' }, 'Invoice']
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
    'sb-reject-notice',
    defineRejectNotice,
    '[data-sb-reject-notice]',
    [{ reapply: () => {}, rejects: [{ intentId: 'a' }], store }, 'data-reject-id="a"'],
    [{ reapply: () => {}, rejects: [{ intentId: 'b' }], store }, 'data-reject-id="b"']
  ),
  fixture(
    'sb-skeleton',
    defineSkeleton,
    '[aria-hidden]',
    [{ shape: 'block' }, 'h-24'],
    [{ shape: 'circle' }, 'w-10']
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
    [{ online: true, pending: 1 }, 'Saving 1 change.'],
    [{ online: true, pending: 2 }, 'Saving 2 changes.']
  ),
];

/** A connected element of a defined tag, configured before it enters the document. */
export function mountElement<K extends Tag>(
  tag: K,
  configuration: ConfigurationOf<K>
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  (element as unknown as AnyElement).configuration = configuration;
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
