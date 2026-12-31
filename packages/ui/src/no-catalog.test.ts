// No element needs an icon catalog. So no `test-setup.js` here, whose fixture registers one: the
// registry has no way to remove an icon.
//
// Every tag comes from the page of `check:element-conformance`, which sets up each published element
// from plain HTML. A new element needs a section there, and is rendered here with it.
import { afterEach, expect, it, vi } from 'vitest';
import * as overlays from '@statebloom/view/overlays';
import * as primitives from '@statebloom/view/primitives';
import * as table from '@statebloom/view/table';
import * as virtualList from '@statebloom/view/virtual-list';
import { registerIcons, svg } from '@statebloom/view';
import manifest from '../custom-elements.json' with { type: 'json' };
import type { DatePickerElement } from './date-picker.js';
import { taskEnd } from './declared.test.support.js';
import * as forms from './forms/index.js';
import * as ui from './index.js';

declare global {
  interface ImportMeta {
    glob(
      pattern: string,
      options: { readonly eager: true; readonly import: string; readonly query?: '?raw' }
    ): Readonly<Record<string, unknown>>;
  }
}

const [page] = Object.values(
  import.meta.glob('../../../scripts/element-conformance/page.html', {
    eager: true,
    import: 'default',
    query: '?raw',
  })
) as [string];
const [properties] = Object.values(
  import.meta.glob('../../../scripts/element-conformance/properties.mjs', {
    eager: true,
    import: 'PROPERTIES',
  })
) as [Readonly<Record<string, object>>];

afterEach(() => {
  document.body.replaceChildren();
});

/** A date picker with its calendar open, which is where its three icons are. */
async function openPicker(): Promise<DatePickerElement> {
  const picker = document.createElement('sb-date-picker');
  picker.label = 'Due';
  document.body.append(picker);
  await picker.updateComplete;
  picker.querySelector<HTMLButtonElement>('[data-date-picker-trigger]')!.click();
  await picker.updateComplete;
  return picker;
}

const PARTS = [
  '[data-date-picker-trigger]',
  '[data-date-picker-prev-month]',
  '[data-date-picker-next-month]',
] as const;

it('renders every tag with an empty catalog, and draws a registered icon over its own', async () => {
  const errors: unknown[] = [];
  const record = (event: ErrorEvent): void => void errors.push(event.error);
  window.addEventListener('error', record);
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args));
  for (const [name, register] of [primitives, table, virtualList, overlays, ui, forms].flatMap(
    (entry) => Object.entries(entry as Record<string, unknown>)
  )) {
    // A function that registers an element has a default for every argument.
    if (/^define[A-Z]/.test(name) && typeof register === 'function' && register.length === 0) {
      (register as () => void)();
    }
  }

  const host = document.createElement('div');
  document.body.append(host);
  host.innerHTML = new DOMParser()
    .parseFromString(page, 'text/html')
    .querySelector('main')!.innerHTML;
  for (const [id, values] of Object.entries(properties)) {
    const tag = id.slice(0, id.indexOf(':'));
    Object.assign(document.getElementById(id)!.querySelector(tag)!, values);
  }
  // Without initials or an image, the one state in which an avatar draws an icon.
  const avatar = document.createElement('sb-avatar');
  host.append(avatar);
  await openPicker();
  await taskEnd();

  const tags = manifest.modules.flatMap((module) =>
    module.declarations.flatMap((declaration) =>
      'tagName' in declaration ? [declaration.tagName as string] : []
    )
  );
  expect(tags.filter((tag) => document.querySelector(tag) === null)).toEqual([]);
  expect(avatar.querySelector('svg path')).not.toBeNull();
  for (const part of PARTS) expect(document.querySelector(`${part} svg > *`)).not.toBeNull();
  expect(errors).toEqual([]);
  window.removeEventListener('error', record);
  vi.restoreAllMocks();

  document.body.replaceChildren();
  const own = { directional: true, fragment: svg`<path data-host-icon d="M4 4h16v16H4z" />` };
  registerIcons({ ArrowLeft: own, ArrowRight: own, Calendar: own, User: own });
  const registered = document.createElement('sb-avatar');
  document.body.append(registered);
  await openPicker();
  expect(registered.querySelector('[data-host-icon]')).not.toBeNull();
  for (const part of PARTS) {
    expect(document.querySelector(`${part} [data-host-icon]`)).not.toBeNull();
  }
});
