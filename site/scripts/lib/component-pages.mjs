// component-pages.mjs: what ties the component gallery to the generated component pages
// (/components/<id>/), shared by scripts/gen-component-pages.mjs, src/nav.mjs and the tests.
//
// A gallery section (examples/gallery/src/sections/<id>.ts) is one page. The section module says
// what the demo is and which keys it takes (title, summary, module, keys), but not which custom
// elements it shows or which exports the page should document, so COMPONENT_MAP below does. The
// rule is checked by `componentProblems`, which the generator and a test run:
//   - every gallery section has an entry, so no section is left without a page;
//   - every custom element in packages/{ui,view}/custom-elements.json is listed by at least one
//     entry, so no element is left undocumented;
//   - an entry names a real section and real elements.
// Whether the exports an entry names exist, are of a kind the page can show and have a doc comment
// is checked by the generator, which reads the declarations with the TypeScript compiler API. This
// module stays free of that dependency: src/nav.mjs imports it, and so do tests that run where
// `site/` has no installed packages.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadGallerySections } from './gallery-keys.mjs';

/**
 * Per section id: `elements`, the custom elements its page documents (tag names, each in a
 * manifest); `exports`, the exports its page documents, by module specifier and in page order (a
 * function or constant, or the options, configuration or handle type it takes); `related`, the ids
 * of other sections to link to; `height`, the demo frame's height in CSS pixels (default
 * `DEFAULT_DEMO_HEIGHT`). A section that shows an element another section documents (the
 * declarative form renders `sb-input`) lists only the elements it is about.
 * @type {Readonly<Record<string, { elements?: string[], exports?: Record<string, string[]>, related?: string[], height?: number }>>}
 */
export const COMPONENT_MAP = {
  accordion: {
    elements: ['sb-accordion', 'sb-accordion-item', 'sb-accordion-trigger', 'sb-accordion-panel'],
    exports: {
      '@statebloom/view/primitives': ['defineAccordion', 'AccordionOpenChangeDetail'],
      '@statebloom/ui/accordion': [
        'accordionClass',
        'accordionItemClass',
        'accordionHeadingClass',
        'accordionTriggerClass',
        'accordionPanelClass',
      ],
    },
  },
  'app-shell': {
    elements: ['sb-app-shell'],
    exports: { '@statebloom/ui/app-shell': ['appShell', 'defineAppShell', 'AppShellOptions'] },
    related: ['side-nav', 'drawer'],
    height: 640,
  },
  avatar: {
    elements: ['sb-avatar'],
    exports: { '@statebloom/ui/avatar': ['defineAvatar', 'avatar'] },
  },
  badge: {
    elements: ['sb-badge'],
    exports: { '@statebloom/ui/badge': ['badge', 'badgeClass', 'defineBadge', 'BadgeOptions'] },
  },
  breadcrumb: {
    elements: ['sb-breadcrumb'],
    exports: {
      '@statebloom/ui/breadcrumb': [
        'breadcrumb',
        'breadcrumbClass',
        'defineBreadcrumb',
        'BreadcrumbItem',
        'BreadcrumbOptions',
      ],
    },
  },
  button: {
    elements: ['sb-button'],
    exports: {
      '@statebloom/ui/button': [
        'button',
        'buttonClass',
        'defineButton',
        'ButtonOptions',
      ],
    },
  },
  callout: {
    elements: ['sb-callout'],
    exports: {
      '@statebloom/ui/callout': [
        'callout',
        'calloutClass',
        'defineCallout',
        'CalloutOptions',
        'CalloutTone',
      ],
    },
    related: ['error-state', 'toast', 'empty-state'],
  },
  card: {
    elements: ['sb-card'],
    exports: { '@statebloom/ui/card': ['card', 'cardClass', 'defineCard', 'CardOptions'] },
  },
  'checkbox-group': {
    elements: ['sb-checkbox-group'],
    exports: {
      '@statebloom/ui/checkbox-group': [
        'checkboxGroup',
        'checkboxGroupSummaryState',
        'defineCheckboxGroup',
        'CheckboxGroupItem',
      ],
    },
    related: ['checkbox'],
  },
  checkbox: {
    elements: ['sb-checkbox'],
    exports: { '@statebloom/ui/checkbox': ['defineCheckbox', 'checkbox'] },
    related: ['checkbox-group'],
  },
  combobox: {
    elements: ['sb-combobox'],
    exports: {
      '@statebloom/view/overlays': ['defineCombobox', 'combobox', 'ComboboxOption'],
    },
    height: 480,
    related: ['select'],
  },
  command: {
    elements: ['sb-command'],
    exports: {
      '@statebloom/view/overlays': [
        'defineCommand',
        'command',
        'mountCommand',
        'filterCommandItems',
        'CommandOptions',
        'CommandHandle',
        'CommandItem',
      ],
    },
    height: 480,
  },
  'context-menu': {
    elements: ['sb-context-menu'],
    exports: {
      '@statebloom/view/overlays': ['defineContextMenu'],
      '@statebloom/ui/menu': [
        'contextMenuTriggerClass',
        'menuContentClass',
        'menuItemClass',
        'menuSeparatorClass',
        'menuLabelClass',
      ],
    },
    height: 480,
    related: ['menu', 'menubar'],
  },
  'conflict-notice': {
    elements: ['sb-conflict-notice'],
    exports: {
      '@statebloom/ui/conflict-notice': [
        'conflictNotice',
        'conflictNoticeClass',
        'conflictNoticeItemClass',
        'defineConflictNotice',
        'ConflictNoticeConflict',
        'ConflictNoticeField',
        'ConflictNoticeStore',
        'ConflictNoticeOptions',
      ],
    },
    related: ['reject-notice'],
  },
  'data-list': {
    elements: ['sb-data-list'],
    exports: {
      '@statebloom/ui/data-list': [
        'dataList',
        'dataListClass',
        'defineDataList',
        'DataListItem',
        'DataListOptions',
      ],
    },
  },
  'date-picker': {
    elements: ['sb-date-picker'],
    exports: {
      '@statebloom/ui/date-picker': [
        'defineDatePicker',
        'datePicker',
        'DateRange',
        'DatePickerPreset',
      ],
    },
    height: 560,
  },
  'declarative-form': {
    elements: ['sb-declarative-form'],
    exports: {
      '@statebloom/ui/forms': [
        'defineDeclarativeForm',
        'declarativeForm',
      ],
    },
    height: 480,
    related: ['input', 'textarea'],
  },
  dialog: {
    elements: ['sb-dialog'],
    exports: {
      '@statebloom/ui/dialog': [
        'openDialog',
        'openAlertDialog',
        'dialogBody',
        'DialogOptions',
        'AlertDialogOptions',
        'DialogAction',
        'DialogHandle',
      ],
    },
    related: ['drawer', 'nested-layers'],
  },
  drawer: {
    elements: ['sb-dialog'],
    exports: { '@statebloom/ui/drawer': ['openDrawer', 'DrawerOptions', 'DrawerHandle'] },
    related: ['dialog'],
  },
  'empty-state': {
    elements: ['sb-empty-state'],
    exports: {
      '@statebloom/ui/empty-state': [
        'emptyState',
        'emptyStateClass',
        'defineEmptyState',
        'EmptyStateOptions',
      ],
    },
    related: ['error-state'],
  },
  'error-state': {
    elements: ['sb-error-state'],
    exports: {
      '@statebloom/ui/error-state': [
        'errorState',
        'errorStateClass',
        'defineErrorState',
        'ErrorStateOptions',
        'ErrorStateActionActivateDetail',
        'ErrorStateTestIds',
      ],
    },
    related: ['callout', 'empty-state'],
  },
  'file-input': {
    elements: ['sb-file-input'],
    exports: { '@statebloom/ui/file-input': ['defineFileInput', 'fileInput', 'FileState'] },
    related: ['input', 'progress'],
  },
  'number-input': {
    elements: ['sb-number-input'],
    exports: { '@statebloom/ui/number-input': ['defineNumberInput', 'numberInput'] },
    related: ['input', 'slider', 'declarative-form'],
  },
  'otp-input': {
    elements: ['sb-otp-input'],
    exports: { '@statebloom/ui/otp-input': ['defineOtpInput', 'otpInput'] },
  },
  input: {
    elements: ['sb-input'],
    exports: { '@statebloom/ui/input': ['defineInput', 'input'] },
    related: ['number-input', 'textarea', 'declarative-form'],
  },
  item: {
    elements: ['sb-item'],
    exports: {
      '@statebloom/ui/item': ['item', 'itemClass', 'defineItem', 'ItemOptions'],
    },
  },
  menu: {
    elements: ['sb-menu'],
    exports: {
      '@statebloom/view/overlays': ['defineMenu'],
      '@statebloom/ui/menu': [
        'menuTriggerClass',
        'menuContentClass',
        'menuItemClass',
        'menuSeparatorClass',
        'menuLabelClass',
      ],
    },
    height: 480,
    related: ['context-menu', 'menubar'],
  },
  menubar: {
    elements: ['sb-menubar'],
    exports: {
      '@statebloom/view/overlays': ['defineMenubar'],
      '@statebloom/ui/menu': [
        'menubarClass',
        'menubarTriggerClass',
        'menuContentClass',
        'menuItemClass',
        'menuSeparatorClass',
        'menuLabelClass',
      ],
    },
    height: 480,
    related: ['menu', 'context-menu'],
  },
  'nested-layers': { height: 480, related: ['dialog', 'menu', 'select'] },
  pagination: {
    elements: ['sb-pagination'],
    exports: {
      '@statebloom/ui/pagination': [
        'pagination',
        'paginationRange',
        'definePagination',
        'PaginationOptions',
        'PaginationPageChangeDetail',
      ],
    },
  },
  popover: {
    elements: ['sb-popover'],
    exports: {
      '@statebloom/view/overlays': ['definePopover'],
      '@statebloom/ui/popover': ['popoverTriggerClass', 'popoverContentClass'],
    },
    height: 480,
    related: ['tooltip'],
  },
  progress: {
    elements: ['sb-progress'],
    exports: {
      '@statebloom/ui/progress': ['progress', 'progressClass', 'defineProgress', 'ProgressOptions'],
    },
  },
  'radio-card': {
    elements: ['sb-radio-group', 'sb-radio'],
    exports: {
      '@statebloom/view/primitives': ['defineRadioGroup'],
      '@statebloom/ui/radio-card': [
        'radioGroupCardClass',
        'radioCardClass',
        'RadioGroupCardClassOptions',
        'RadioCardClassOptions',
      ],
    },
    related: ['segmented-control'],
  },
  'reject-notice': {
    elements: ['sb-reject-notice'],
    exports: {
      '@statebloom/ui/reject-notice': [
        'rejectNotice',
        'rejectNoticeClass',
        'rejectNoticeItemClass',
        'defineRejectNotice',
        'RejectNoticeReject',
        'RejectNoticeStore',
        'RejectNoticeOptions',
      ],
    },
    related: ['conflict-notice', 'sync-status'],
  },
  'reorder-list': {
    elements: ['sb-reorder-list'],
    exports: {
      '@statebloom/view/reorder-list': [
        'defineReorderList',
        'reorderList',
        'ReorderListOptions',
        'ReorderListItemMoveDetail',
      ],
    },
    height: 480,
    related: ['data-list', 'virtual-list'],
  },
  resizable: {
    elements: ['sb-resizable'],
    exports: {
      '@statebloom/view/primitives': ['defineResizable', 'ResizableSizeChangeDetail'],
      '@statebloom/ui/resizable': [
        'resizableClass',
        'resizablePaneClass',
        'resizableGutterClass',
        'resizableHandleClass',
        'resizableStepClass',
      ],
    },
    height: 480,
  },
  'segmented-control': {
    elements: ['sb-toggle-group', 'sb-toggle'],
    exports: {
      '@statebloom/view/primitives': ['defineToggleGroup'],
      '@statebloom/ui/segmented-control': [
        'segmentedControlClass',
        'segmentedItemClass',
        'SegmentedControlClassOptions',
        'SegmentedItemClassOptions',
      ],
    },
    related: ['radio-card'],
  },
  select: {
    elements: ['sb-select', 'sb-select-trigger', 'sb-select-content', 'sb-select-item'],
    exports: {
      '@statebloom/view/overlays': ['defineSelect'],
      '@statebloom/ui/select': [
        'selectClass',
        'selectTriggerClass',
        'selectContentClass',
        'selectItemClass',
      ],
    },
    height: 480,
    related: ['combobox'],
  },
  'side-nav': {
    elements: ['sb-side-nav'],
    exports: { '@statebloom/ui/side-nav': ['sideNav', 'defineSideNav', 'SideNavOptions'] },
    related: ['app-shell', 'breadcrumb'],
  },
  skeleton: {
    elements: ['sb-skeleton'],
    exports: {
      '@statebloom/ui/skeleton': ['skeleton', 'skeletonClass', 'defineSkeleton', 'SkeletonOptions'],
    },
  },
  slider: {
    elements: ['sb-slider'],
    exports: {
      '@statebloom/ui/slider': [
        'defineSlider',
        'slider',
        'SliderMark',
      ],
    },
  },
  sparkline: {
    elements: ['sb-sparkline'],
    exports: {
      '@statebloom/ui/sparkline': [
        'sparkline',
        'defineSparkline',
        'SparklineOptions',
      ],
    },
  },
  spinner: {
    elements: ['sb-spinner'],
    exports: {
      '@statebloom/ui/spinner': ['spinner', 'spinnerClass', 'defineSpinner', 'SpinnerOptions'],
    },
  },
  switch: {
    elements: ['sb-switch'],
    exports: { '@statebloom/ui/switch': ['defineSwitch', 'switchControl'] },
    related: ['checkbox'],
  },
  'sync-status': {
    elements: ['sb-sync-status'],
    exports: {
      '@statebloom/ui/sync-status': [
        'syncStatus',
        'syncStatusClass',
        'syncStatusPhase',
        'syncStatusState',
        'defineSyncStatus',
        'SyncStatusState',
        'SyncStatusOptions',
      ],
    },
    related: ['reject-notice'],
  },
  table: {
    elements: ['sb-table'],
    exports: {
      '@statebloom/view/table': [
        'createTable',
        'defineTable',
        'table',
        'applyTableQuery',
        'TableOptions',
        'TableColumn',
        'TableHandle',
        'TableQuery',
        'TableSortState',
        'SortChangeDetail',
      ],
      '@statebloom/view/reorderable-rows': ['enableReorderableRows'],
    },
    height: 480,
    related: ['virtual-list', 'reorder-list'],
  },
  tabs: {
    elements: ['sb-tabs'],
    exports: { '@statebloom/ui/tabs': ['defineTabs', 'tabs', 'TabSpec', 'TabsTabChangeDetail'] },
  },
  textarea: {
    elements: ['sb-textarea'],
    exports: { '@statebloom/ui/textarea': ['defineTextarea', 'textarea'] },
    related: ['input'],
  },
  toast: {
    elements: ['sb-toaster'],
    exports: {
      '@statebloom/view/overlays': [
        'defineToaster',
        'toast',
        'ToastOptions',
        'ToastMessage',
        'ToastAction',
      ],
    },
  },
  tooltip: {
    elements: ['sb-tooltip'],
    exports: {
      '@statebloom/view/overlays': ['defineTooltip'],
      '@statebloom/ui/tooltip': ['tooltipContentClass'],
    },
    related: ['popover'],
  },
  'virtual-list': {
    elements: ['sb-virtual-list'],
    exports: {
      '@statebloom/view/virtual-list': [
        'createVirtualList',
        'defineVirtualList',
        'virtualList',
        'VirtualListOptions',
        'VirtualList',
        'VirtualListColumn',
        'GridKeymap',
        'SelectionChangeDetail',
        'SelectedRange',
        'EditCommitDetail',
        'RowActivateDetail',
        'WindowChangeDetail',
        'ItemMoveDetail',
      ],
      '@statebloom/view/reorderable-rows': ['enableReorderableRows'],
    },
    height: 480,
    related: ['table', 'reorder-list'],
  },
};

/** The height of a demo frame that its map entry does not set, in CSS pixels. */
export const DEFAULT_DEMO_HEIGHT = 320;

/** The packages whose `custom-elements.json` the component pages are checked against. */
export const MANIFEST_PACKAGES = ['ui', 'view'];

/** The route of the page for section `id`. */
export const componentRoute = (id) => `/components/${id}/`;

/** The files the generator writes under `src/pages/`, one per section. */
export const componentPageFiles = (sections) =>
  sections.map((section) => `components/${section.id}.md`);

/**
 * The repository root: the nearest directory, starting at `start` and going up, that holds
 * examples/gallery. `astro build` and `astro dev` run in site/, the tests at the root.
 */
export function findRepoRoot(start = process.cwd()) {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'examples', 'gallery', 'src', 'section.ts'))) return dir;
    if (path.dirname(dir) === dir) {
      throw new Error(`component-pages: no examples/gallery found above ${start}.`);
    }
  }
}

/** Every gallery section in page order, with the group order: `{ groups, sections }`. */
export function loadComponentSections(root = findRepoRoot()) {
  return loadGallerySections(path.join(root, 'examples', 'gallery'));
}

/** The custom elements of the packages' manifests: `{ tag, pkg }`, each package in manifest order. */
export function loadManifestElements(root = findRepoRoot()) {
  return MANIFEST_PACKAGES.flatMap((pkg) => {
    const manifest = JSON.parse(
      readFileSync(path.join(root, 'packages', pkg, 'custom-elements.json'), 'utf8')
    );
    return manifest.modules.flatMap((module) =>
      (module.declarations ?? [])
        .filter((declaration) => declaration.customElement === true && declaration.tagName)
        .map((declaration) => ({ pkg, tag: declaration.tagName }))
    );
  });
}

/**
 * The problems between the gallery sections (`sections`, each with an `id`), the manifests' element
 * tags (`elements`, from `loadManifestElements`) and `map`, as messages that name what is missing.
 */
export function componentProblems(sections, elements, map = COMPONENT_MAP) {
  const problems = [];
  const ids = new Set(sections.map((section) => section.id));
  for (const section of sections) {
    if (!(section.id in map)) {
      problems.push(
        `The gallery section "${section.id}" (examples/gallery/src/sections/${section.id}.ts) has no entry in COMPONENT_MAP (site/scripts/lib/component-pages.mjs), so it would get no page at ${componentRoute(section.id)}.`
      );
    }
  }
  for (const id of Object.keys(map)) {
    if (!ids.has(id)) {
      problems.push(`COMPONENT_MAP has an entry "${id}" but there is no gallery section with that id.`);
    }
  }
  const shown = new Set(Object.values(map).flatMap((entry) => entry.elements ?? []));
  for (const { pkg, tag } of elements) {
    if (!shown.has(tag)) {
      problems.push(
        `The element <${tag}> (packages/${pkg}/custom-elements.json) is in no COMPONENT_MAP entry's \`elements\`, so no component page documents it.`
      );
    }
  }
  const tags = new Set(elements.map((element) => element.tag));
  for (const [id, entry] of Object.entries(map)) {
    for (const tag of entry.elements ?? []) {
      if (!tags.has(tag)) {
        problems.push(`COMPONENT_MAP "${id}" lists <${tag}>, which is in no custom-elements.json.`);
      }
    }
    for (const other of entry.related ?? []) {
      if (!ids.has(other) || other === id) {
        problems.push(`COMPONENT_MAP "${id}" lists "${other}" as related, which is not another gallery section.`);
      }
    }
  }
  return problems;
}

/**
 * The sidebar groups for the component pages (the shape of `NAV` in src/nav.mjs): "Components" for
 * the index and the gallery, then one group per gallery group that has sections, in the gallery's
 * order, with the sections by title.
 */
export function componentNavGroups(sections, groups) {
  return [
    { group: 'Components', pages: [{ href: '/components/', title: 'All components' }] },
    ...groups.flatMap((group) => {
      const members = sections.filter((section) => section.group === group);
      return members.length === 0
        ? []
        : [
            {
              group: `Components: ${group}`,
              pages: members.map((section) => ({
                href: componentRoute(section.id),
                title: section.title,
              })),
            },
          ];
    }),
  ];
}

const STYLING_HOOKS = /<!-- generated:ui-styling-hooks -->([\s\S]*?)<!-- \/generated:ui-styling-hooks -->/;

/**
 * The styling-hooks table stamped into packages/ui/README.md, as a map from tag to `{ states,
 * data, properties, sizes }` (arrays of names, empty where the cell says `none`). Throws when the
 * markers or the table are missing, so a README that loses the table fails the generator.
 */
export function parseStylingHooks(readme) {
  const block = STYLING_HOOKS.exec(readme)?.[1];
  if (block === undefined) {
    throw new Error('packages/ui/README.md has no `generated:ui-styling-hooks` block.');
  }
  const hooks = new Map();
  for (const line of block.split('\n')) {
    if (!line.startsWith('| `')) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    const names = cells.map((cell) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]));
    if (cells.length !== 5) throw new Error(`packages/ui/README.md: a styling-hooks row has ${cells.length} cells, not 5.`);
    hooks.set(names[0][0], {
      states: names[1],
      data: names[2],
      properties: names[3],
      sizes: names[4],
    });
  }
  if (hooks.size === 0) throw new Error('packages/ui/README.md: the styling-hooks table has no rows.');
  return hooks;
}
