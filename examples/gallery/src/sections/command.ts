import { button } from '@statebloom/ui/button';
import { openDialog } from '@statebloom/ui/dialog';
import { command, defineCommand, type CommandItem } from '@statebloom/view/overlays';
import { html, signal } from '@statebloom/view';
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
      const handle = openDialog({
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

    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">Command palette in a dialog</h3>
        <div class="sb-cluster">
          ${button(
            { attrs: { 'data-gallery-open': '' }, onClick: openPalette, variant: 'outline' },
            'Open command palette…'
          )}
        </div>
      </div>
      <div class="sb-grid">
        <div class="sb-stack">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">Inline, with a disabled command</h3>
          ${command({
            emptyLabel: 'No matching commands',
            items: COMMANDS,
            label: 'Commands',
            onItemActivate: ({ item }) => lastRun.set(item.label),
            placeholder: 'Type a command, for example “project”',
          })}
          ${readout('Last command', () => lastRun() || '(none)')}
        </div>
        <div class="sb-stack">
          <h3 class="sb-heading sb:text-sm sb:text-text-muted">Empty result</h3>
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
