/** @vitest-environment jsdom */
// `configureTagPrefix()` must rename every element `@statebloom/ui` registers when a `defineX()` is
// called with no argument, and the elements `openDialog()`/`openDrawer()` and the element factories use. The
// default tag names are derived from the configured prefix, never literal `sb-*` constants.
import './test-setup.js';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureTagPrefix, render } from '@statebloom/view';
import { DEFAULT_TAG_PREFIX } from '@statebloom/view/element';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { defineAppShell } from './app-shell.js';
import { defineAvatar } from './avatar.js';
import { defineBadge } from './badge.js';
import { defineBreadcrumb } from './breadcrumb.js';
import { defineButton } from './button.js';
import { defineCard } from './card.js';
import { defineDataList } from './data-list.js';
import { defineCallout } from './callout.js';
import { defineEmptyState } from './empty-state.js';
import { defineErrorState } from './error-state.js';
import { defineItem } from './item.js';
import { definePagination } from './pagination.js';
import { defineProgress } from './progress.js';
import { defineRejectNotice } from './reject-notice.js';
import { defineSideNav } from './side-nav.js';
import { defineSkeleton } from './skeleton.js';
import { defineSparkline } from './sparkline.js';
import { defineSpinner } from './spinner.js';
import { defineSyncStatus } from './sync-status.js';
import { defineCheckboxGroup } from './checkbox-group.js';
import { defineConflictNotice } from './conflict-notice.js';
import { checkbox, defineCheckbox } from './checkbox.js';
import { defineDatePicker } from './date-picker.js';
import { openDialog } from './dialog.js';
import { openDrawer } from './drawer.js';
import { defineDeclarativeForm } from './forms/declarative-form-element.js';
import { defineFileInput } from './file-input.js';
import { defineNumberInput } from './number-input.js';
import { defineOtpInput } from './otp-input.js';
import { defineInput } from './input.js';
import { defineSlider } from './slider.js';
import { defineSwitch } from './switch.js';
import { defineTabs } from './tabs.js';
import { defineTextarea } from './textarea.js';

const here = dirname(fileURLToPath(import.meta.url));

/** Every `defineX()` this package ships, with the local names it registers. */
const FACTORIES: ReadonlyArray<readonly [() => void, readonly string[]]> = [
  [defineAppShell, ['app-shell']],
  [defineAvatar, ['avatar']],
  [defineBadge, ['badge']],
  [defineBreadcrumb, ['breadcrumb']],
  [defineButton, ['button']],
  [defineCard, ['card']],
  [defineCheckboxGroup, ['checkbox-group']],
  [defineConflictNotice, ['conflict-notice']],
  [defineDataList, ['data-list']],
  [defineCallout, ['callout']],
  [defineEmptyState, ['empty-state']],
  [defineErrorState, ['error-state']],
  [defineItem, ['item']],
  [definePagination, ['pagination']],
  [defineProgress, ['progress']],
  [defineRejectNotice, ['reject-notice']],
  [defineSideNav, ['side-nav']],
  [defineSkeleton, ['skeleton']],
  [defineSparkline, ['sparkline']],
  [defineSpinner, ['spinner']],
  [defineSyncStatus, ['sync-status']],
  [defineCheckbox, ['checkbox']],
  [defineDatePicker, ['date-picker']],
  [defineDeclarativeForm, ['declarative-form']],
  [defineInput, ['input']],
  [defineFileInput, ['file-input']],
  [defineNumberInput, ['number-input']],
  [defineOtpInput, ['otp-input']],
  [defineSlider, ['slider']],
  [defineSwitch, ['switch']],
  [defineTabs, ['tabs']],
  [defineTextarea, ['textarea']],
];

afterEach(() => document.body.replaceChildren());
afterAll(() => configureTagPrefix(DEFAULT_TAG_PREFIX));

describe('configureTagPrefix() before defineX()', () => {
  it('registers every element under the configured prefix and no sb-* tag', () => {
    configureTagPrefix('acme');
    for (const [define] of FACTORIES) define();
    const names = [...new Set(FACTORIES.flatMap(([, n]) => n))];
    expect(names.filter((n) => customElements.get(`acme-${n}`) === undefined)).toEqual([]);
    expect(names.filter((n) => customElements.get(`sb-${n}`) !== undefined)).toEqual([]);
  });

  it('covers exactly the elements the published manifest lists', () => {
    const manifest = JSON.parse(readFileSync(resolve(here, '../custom-elements.json'), 'utf8')) as {
      modules: Array<{ declarations?: Array<{ tagName?: string }> }>;
    };
    const shipped = manifest.modules
      .flatMap((m) => m.declarations ?? [])
      .flatMap((d) => (d.tagName === undefined ? [] : [d.tagName.replace(/^sb-/, '')]));
    const factoryOwned = [...new Set(FACTORIES.flatMap(([, n]) => n))];
    expect([...shipped].sort()).toEqual(factoryOwned.sort());
  });

  it('dialog(), openDrawer() and an element factory use prefixed elements', () => {
    configureTagPrefix('acme');
    const d = openDialog({ heading: 'T', onClose: () => {} });
    const w = openDrawer({ placement: 'inline-end', heading: 'T', onClose: () => {} });
    render(checkbox({ label: 'L' }), document.body);
    expect(customElements.get('acme-dialog')).toBeDefined();
    expect(customElements.get('sb-dialog')).toBeUndefined();
    expect(document.querySelector('acme-checkbox')).not.toBeNull();
    expect(document.querySelector('sb-checkbox')).toBeNull();
    d.dispose();
    w.dispose();
  });
});
