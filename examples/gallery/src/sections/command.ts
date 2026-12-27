import { button } from '@statebloom/ui/button';
import { dialog } from '@statebloom/ui/dialog';
import {
  defineCommand,
  type CommandConfiguration,
  type CommandItem,
} from '@statebloom/view/overlays';
import { html, signal } from '@statebloom/view/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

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
    const commands = (run: (label: string) => void): CommandItem[] => [
      {
        id: 'new',
        label: 'New project',
        shortcut: 'Ctrl+N',
        group: 'Projects',
        run: () => run('New project'),
      },
      {
        id: 'open',
        label: 'Open recent',
        keywords: ['history'],
        group: 'Projects',
        run: () => run('Open recent'),
      },
      {
        id: 'invite',
        label: 'Invite a teammate',
        group: 'Team',
        run: () => run('Invite a teammate'),
      },
      {
        id: 'export',
        label: 'Export as CSV',
        disabled: true,
        group: 'Data',
        run: () => run('Export as CSV'),
      },
      { id: 'settings', label: 'Settings', shortcut: 'Ctrl+,', run: () => run('Settings') },
    ];
    const inline: CommandConfiguration = {
      emptyLabel: 'No matching commands',
      items: commands((label) => lastRun.set(label)),
      label: 'Commands',
      placeholder: 'Type a command, for example “project”',
    };
    const empty: CommandConfiguration = {
      emptyLabel: 'No commands yet',
      items: [],
      label: 'Saved commands',
      placeholder: 'Search saved commands',
    };

    function openPalette(): void {
      const handle = dialog({
        title: 'Command palette',
        body: html`<sb-command
          .configuration=${
            {
              items: commands((label) => {
                lastRun.set(label);
                handle.destroy();
              }),
              label: 'Commands',
              placeholder: 'Type a command',
            } satisfies CommandConfiguration
          }
        ></sb-command>`,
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
          <sb-command .configuration=${inline}></sb-command>
          ${readout('Last command', () => lastRun() || '(none)')}
        </div>
        <div class="gallery-stack">
          <h3 class="gallery-label">Empty result</h3>
          <sb-command .configuration=${empty}></sb-command>
        </div>
      </div>
    </div>`;
  },
};
