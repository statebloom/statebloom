import { button } from '@statebloom/ui/button';
import {
  checkboxGroup,
  type CheckboxGroupItem,
  checkboxGroupSummaryState,
  defineCheckboxGroup,
} from '@statebloom/ui/checkbox-group';
import { html, signal } from '@statebloom/view';
import { live } from '../live.js';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

const CHANNELS: readonly CheckboxGroupItem[] = [
  { checked: true, label: 'Email', value: 'email' },
  { label: 'Text message', value: 'sms' },
  { label: 'Push notification', value: 'push' },
  { disabled: true, label: 'Postal mail (not available)', value: 'post' },
];
const TEAMS: readonly CheckboxGroupItem[] = [
  { label: 'Sales', value: 'sales' },
  { label: 'Support', value: 'support' },
];

function summary(items: readonly CheckboxGroupItem[], value: readonly string[]): string {
  const state = checkboxGroupSummaryState(
    items.map((item) => ({ ...item, checked: value.includes(item.value) }))
  );
  return `${state}, [${value.join(', ')}]`;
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
    const channels = signal<readonly string[]>(['email']);
    const teams = signal<readonly string[]>(['sales']);
    const element = document.createElement('sb-checkbox-group');
    Object.assign(element, { defaultValue: teams(), items: TEAMS, label: 'Share with' });
    element.addEventListener('change', () => teams.set(element.value));
    return html`<div class="sb-stack">
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Select all with a mixed state</h3>
        ${live(() =>
          checkboxGroup({
            items: CHANNELS,
            label: 'Notify me by',
            name: 'channel',
            onChange: (next) => channels.set(next),
            value: channels(),
          })
        )}
        ${readout('Summary and value', () => summary(CHANNELS, channels()))}
        <div class="sb-cluster">
          ${button({ onClick: () => channels.set(['push']), variant: 'outline' }, 'Set from code')}
        </div>
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Disabled group</h3>
        ${checkboxGroup({
          disabled: true,
          items: [
            { checked: true, label: 'Weekly digest', value: 'digest' },
            { label: 'Release notes', value: 'releases' },
          ],
          label: 'Subscriptions (locked)',
        })}
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Card layout, custom summary label</h3>
        ${checkboxGroup({
          items: [
            { label: 'Research', value: 'research' },
            { checked: true, label: 'Design', value: 'design' },
          ],
          label: 'Teams',
          layout: 'card',
          selectAllLabel: 'All teams',
        })}
      </div>
      <div class="sb-stack sb:w-full sb:max-w-sm">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Without a lit template</h3>
        ${element} ${readout('Value', () => summary(TEAMS, teams()))}
      </div>
    </div>`;
  },
};
