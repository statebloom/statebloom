import { button } from '@statebloom/ui/button';
import { dialog } from '@statebloom/ui/dialog';
import {
  command,
  defineCommand,
  type CommandItem,
  type CommandItemActivateDetail,
} from '@statebloom/view/overlays';
import { html, signal } from '@statebloom/view/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

const COMMANDS: readonly CommandItem[] = [
  { id: 'new', label: 'New project', shortcut: 'Ctrl+N', group: 'Projects' },
  { id: 'open', label: 'Open recent', keywords: ['history'], group: 'Projects' },
  { id: 'invite', label: 'Invite a teammate', group: 'Team' },
  { id: 'export', label: 'Export as CSV', disabled: true, group: 'Data' },
  { id: 'settings', label: 'Settings', shortcut: 'Ctrl+,' },
];

export const section: GallerySection = {
  id: 'command',
  title: 'Command',
  group: 'Overlays',
  module: '@statebloom/view/overlays',
  summary:
    'A search field over a list of commands, filtered as you type and run with Enter or a click; the element renders and styles its own field and rows.',
  keys: [
    { keys: 'Type', action: 'Filter the commands by what you typed.' },
    {
      keys: 'Arrow Down / Arrow Up',
      action: 'Move to the next or previous command, stopping at the ends.',
    },
    { keys: 'Enter', action: 'Run the active command.' },
    { keys: 'Tab / Shift+Tab', action: 'Move to or from the field; the rows are not tab stops.' },
  ],
  render: () => {
    defineCommand(); // registers <sb-command>
    const lastRun = signal('');

    function openPalette(): void {
      const handle = dialog({
        heading: 'Command palette',
        body: command({
          items: COMMANDS,
          label: 'Commands',
          onItemActivate: ({ item }) => {
            lastRun.set(item.label);
            handle.destroy();
          },
          placeholder: 'Type a command',
        }),
        onClose: () => handle.destroy(),
      });
    }

    return html`<div class="gallery-stack">
      <div class="gallery-stack">
        <h3 class="gallery-label">Command palette in a dialog</h3>
        <div class="gallery-row">
          ${button(
            { attrs: { 'data-gallery-open': '' }, onClick: openPalette, variant: 'outline' },
            'Open command palette…'
          )}
        </div>
      </div>
      <div class="gallery-grid">
        <div class="gallery-stack">
          <h3 class="gallery-label">Inline, with a disabled command</h3>
          <sb-command
            empty-label="No matching commands"
            label="Commands"
            placeholder="Type a command, for example “project”"
            .items=${COMMANDS}
            @item-activate=${(event: CustomEvent<CommandItemActivateDetail>) =>
              lastRun.set(event.detail.item.label)}
          ></sb-command>
          ${readout('Last command', () => lastRun() || '(none)')}
        </div>
        <div class="gallery-stack">
          <h3 class="gallery-label">Empty result</h3>
          ${command({
            emptyLabel: 'No commands yet',
            items: [],
            label: 'Saved commands',
            placeholder: 'Search saved commands',
          })}
        </div>
      </div>
    </div>`;
  },
};
