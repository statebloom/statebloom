import { defineTabs } from '@statebloom/ui/tabs';
import { effect, html, signal, type TemplateResult } from '@statebloom/view';
import { live } from '../live.js';
import type { GallerySection } from '../section.js';

// `<sb-tabs>` renders only the tab strip and ships no appearance. These are utility classes that
// the package's own modules already emit, keyed off `data-selected`.
const TAB_LIST_CLASS =
  'inline-flex flex-wrap gap-1 rounded-control border border-border bg-surface-muted p-1';
// `gallery-tab` marks the selected tab under forced colors (gallery.css).
const TAB_CLASS =
  'gallery-tab inline-flex items-center gap-1 rounded-control bg-transparent px-3 py-1.5 text-sm text-app-fg hover:bg-accent-soft hover:text-accent-soft-text focus-visible:outline-hidden focus-visible:ring-focus focus-visible:ring-focus-ring data-[selected]:bg-[color:var(--sb-accent-strong)] data-[selected]:text-[color:var(--sb-accent-contrast)] data-[selected]:font-medium';

interface Panel {
  readonly body: string;
  readonly disabled?: boolean;
  readonly label: string;
  readonly value: string;
}

const PANELS: ReadonlyArray<Panel> = [
  { value: 'overview', label: 'Overview', body: 'Twelve open tasks, three due this week.' },
  {
    value: 'activity',
    label: 'Activity',
    body: 'Daniel Reyes commented on "Release notes" an hour ago.',
  },
  { value: 'members', label: 'Members', body: 'Eight people have access to this project.' },
  {
    value: 'billing',
    label: 'Billing',
    body: 'Billing is managed by an administrator.',
    disabled: true,
  },
];

/** A tab strip and its panels. The panels are the caller's: `aria-controls` points at them. */
function tabset(
  prefix: string,
  label: string,
  orientation: 'horizontal' | 'vertical'
): TemplateResult {
  defineTabs(); // registers <sb-tabs>
  const selected = signal('overview');
  const tabId = (value: string): string => `${prefix}-tab-${value}`;
  const panelId = (value: string): string => `${prefix}-panel-${value}`;
  const element = document.createElement('sb-tabs');
  Object.assign(element, {
    label,
    orientation,
    rootClass: TAB_LIST_CLASS,
    tabClass: TAB_CLASS,
    tabs: PANELS.map((panel) => ({
      content: panel.label,
      id: tabId(panel.value),
      value: panel.value,
      ...(panel.disabled ? { disabled: true } : { ariaControls: panelId(panel.value) }),
    })),
  });
  element.addEventListener('tab-change', () => selected.set(element.value));
  effect(() => {
    element.value = selected();
  });
  const panels = live(
    () =>
      html`${PANELS.filter((panel) => !panel.disabled).map(
        (panel) =>
          html`<div
            id=${panelId(panel.value)}
            role="tabpanel"
            aria-labelledby=${tabId(panel.value)}
            tabindex="0"
            ?hidden=${selected() !== panel.value}
          >
            <p>${panel.body}</p>
          </div>`
      )}`
  );
  return html`<div class="sb-stack">${element}${panels}</div>`;
}

export const section: GallerySection = {
  id: 'tabs',
  title: 'Tabs',
  group: 'Navigation',
  module: '@statebloom/ui/tabs',
  summary:
    'A tab strip with roving focus and automatic activation. The strip has no built-in look and the caller renders the panels.',
  keys: [
    {
      keys: 'Arrow Right / Arrow Left',
      action:
        'Select and focus the next or previous tab, wrapping and skipping disabled tabs. Swapped in right-to-left.',
    },
    {
      keys: 'Arrow Down / Arrow Up',
      action:
        'In the vertical tab strip, select and focus the next or previous tab; the same in both directions.',
    },
    { keys: 'Home / End', action: 'Select and focus the first or last enabled tab.' },
    { keys: 'Enter or Space', action: 'Select the focused tab.' },
    {
      keys: 'Tab / Shift+Tab',
      action: 'Move into the tab strip on the selected tab, and out of it.',
    },
  ],
  render: () =>
    html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Horizontal, with a disabled tab</h3>
        ${tabset('tabs-h', 'Project sections', 'horizontal')}
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading text-sm text-text-muted">Vertical (Up and Down arrows)</h3>
        ${tabset('tabs-v', 'Project sections, vertical', 'vertical')}
      </div>
    </div>`,
};
