import { button } from '@statebloom/ui/button';
import {
  checkboxGroup,
  type CheckboxGroupItem,
  checkboxGroupSummaryState,
  defineCheckboxGroup,
} from '@statebloom/ui/checkbox-group';
import { html, signal } from '@statebloom/view/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

const ITEMS: readonly CheckboxGroupItem[] = [
  { checked: true, label: 'Email', value: 'email' },
  { checked: false, label: 'Text message', value: 'sms' },
  { checked: false, label: 'Push notification', value: 'push' },
  { checked: false, disabled: true, label: 'Postal mail (not available)', value: 'post' },
];

function summary(items: readonly CheckboxGroupItem[]): string {
  const state = checkboxGroupSummaryState(items);
  const chosen = items.filter((item) => item.checked).map((item) => item.value);
  return `${state}, [${chosen.join(', ')}]`;
}

export const section: GallerySection = {
  id: 'checkbox-group',
  title: 'Checkbox group',
  group: 'Forms',
  module: '@statebloom/ui/checkbox-group',
  summary:
    'A fieldset of checkboxes with a "select all" box that shows the mixed state when some are checked.',
  keys: [
    {
      keys: 'Tab / Shift+Tab',
      action: 'Move to the next or previous checkbox; each is a tab stop.',
    },
    { keys: 'Space', action: 'Toggle the focused checkbox, including the select-all box.' },
  ],
  render: () => {
    defineCheckboxGroup(); // registers <sb-checkbox-group>
    const items = signal<readonly CheckboxGroupItem[]>(ITEMS);
    const handle = checkboxGroup({
      items: ITEMS,
      label: 'Notify me by',
      name: 'channel',
      onChange: (next) => items.set(next),
    });
    const teams = signal<readonly CheckboxGroupItem[]>([
      { checked: true, label: 'Sales', value: 'sales' },
      { checked: false, label: 'Support', value: 'support' },
    ]);
    const element = document.createElement('sb-checkbox-group');
    element.configuration = { items: teams(), label: 'Share with' };
    element.addEventListener('change', () => {
      teams.set(teams().map((team) => ({ ...team, checked: element.value.includes(team.value) })));
    });
    const disabled = checkboxGroup({
      disabled: true,
      items: [
        { checked: true, label: 'Weekly digest', value: 'digest' },
        { checked: false, label: 'Release notes', value: 'releases' },
      ],
      label: 'Subscriptions (locked)',
      onChange: () => undefined,
    });
    const card = checkboxGroup({
      items: [
        { checked: false, label: 'Research', value: 'research' },
        { checked: true, label: 'Design', value: 'design' },
      ],
      label: 'Teams',
      onChange: () => undefined,
      selectAllLabel: 'All teams',
      layout: 'card',
    });
    return html`<div class="gallery-stack">
      <div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">Select all with a mixed state</h3>
        ${handle.element} ${readout('Summary and value', () => summary(items()))}
        <div class="gallery-row">
          ${button(
            {
              onClick: () => {
                const next = ITEMS.map((item) => ({ ...item, checked: item.value === 'push' }));
                handle.update(next);
                items.set(next);
              },
              variant: 'outline',
            },
            'Set from code'
          )}
        </div>
      </div>
      <div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">Disabled group</h3>
        ${disabled.element}
      </div>
      <div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">Card layout, custom summary label</h3>
        ${card.element}
      </div>
      <div class="gallery-stack gallery-narrow">
        <h3 class="gallery-label">As an element</h3>
        ${element} ${readout('Value', () => summary(teams()))}
      </div>
    </div>`;
  },
};
