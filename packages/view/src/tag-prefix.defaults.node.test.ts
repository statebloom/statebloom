/** @vitest-environment jsdom */
// Node only: reads the source files through `node:fs`.
// `configureTagPrefix()` must rename every element this package registers when a `defineX()` is
// called with no argument: the factories' default tags come from the prefix in force when
// `defineX()` runs, not from `sb-*` constants. Otherwise the README's collision fix
// (`configureTagPrefix('acme'); defineSelect(); …`) would still register every `sb-*` tag.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { defineAccordion } from './accordion.js';
import { configureTagPrefix, DEFAULT_TAG_PREFIX } from './define-element.js';
import { defineCombobox } from './overlays/combobox.js';
import { defineCommand } from './overlays/command-element.js';
import { defineContextMenu } from './overlays/context-menu-element.js';
import { defineMenu } from './overlays/menu-element.js';
import { defineMenubar } from './overlays/menubar-element.js';
import { defineOverlay } from './overlays/overlay-element.js';
import { definePopover } from './overlays/popover-element.js';
import { defineSelect } from './overlays/select.js';
import { defineToaster } from './overlays/toaster-element.js';
import { defineTooltip } from './overlays/tooltip-element.js';
import { defineRadioGroup } from './radio-group.js';
import { defineResizable } from './resizable.js';
import { defineTable } from './table-element.js';
import { defineToggleGroup } from './toggle-group.js';
import { defineVirtualList } from './virtual-list-element.js';

const here = dirname(fileURLToPath(import.meta.url));

/** Every `defineX()` this package ships, with the local names (tag minus prefix) it registers. */
const FACTORIES: ReadonlyArray<readonly [() => void, readonly string[]]> = [
  [defineCombobox, ['combobox']],
  [defineCommand, ['command']],
  [defineContextMenu, ['context-menu']],
  [defineMenu, ['menu']],
  [defineMenubar, ['menubar']],
  [defineOverlay, ['overlay']],
  [definePopover, ['popover']],
  [defineResizable, ['resizable']],
  [defineTable, ['table']],
  [defineToaster, ['toaster']],
  [defineTooltip, ['tooltip']],
  [defineVirtualList, ['virtual-list']],
  [defineAccordion, ['accordion', 'accordion-item', 'accordion-trigger', 'accordion-panel']],
  [defineRadioGroup, ['radio-group', 'radio']],
  [defineSelect, ['select', 'select-trigger', 'select-content', 'select-item']],
  [defineToggleGroup, ['toggle-group', 'toggle']],
];
const EXPECTED_LOCAL_NAMES = FACTORIES.flatMap(([, names]) => names);

afterAll(() => configureTagPrefix(DEFAULT_TAG_PREFIX));

describe('configureTagPrefix() before defineX()', () => {
  it('registers every element under the configured prefix and no sb-* tag', () => {
    configureTagPrefix('acme');
    for (const [define] of FACTORIES) define();
    const registered = EXPECTED_LOCAL_NAMES.map((name) => ({
      name,
      prefixed: customElements.get(`acme-${name}`) !== undefined,
      default: customElements.get(`sb-${name}`) !== undefined,
    }));
    expect(registered.filter((r) => !r.prefixed)).toEqual([]);
    expect(registered.filter((r) => r.default)).toEqual([]);
  });

  it('covers exactly the elements the published manifest lists', () => {
    const manifest = JSON.parse(readFileSync(resolve(here, '../custom-elements.json'), 'utf8')) as {
      modules: Array<{ declarations?: Array<{ tagName?: string }> }>;
    };
    const shipped = manifest.modules
      .flatMap((m) => m.declarations ?? [])
      .flatMap((d) => (d.tagName === undefined ? [] : [d.tagName.replace(/^sb-/, '')]));
    expect([...shipped].sort()).toEqual([...EXPECTED_LOCAL_NAMES].sort());
  });
});
