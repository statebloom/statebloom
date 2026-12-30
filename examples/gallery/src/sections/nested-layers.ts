import { button } from '@statebloom/ui/button';
import { openDialog } from '@statebloom/ui/dialog';
import { menuContentClass, menuItemClass, menuTriggerClass } from '@statebloom/ui/menu';
import {
  selectClass,
  selectContentClass,
  selectItemClass,
  selectTriggerClass,
} from '@statebloom/ui/select';
import { defineMenu, defineSelect, type SelectElement } from '@statebloom/view/overlays';
import { html, signal } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'nested-layers',
  title: 'Nested layers',
  group: 'Overlays',
  module: '@statebloom/ui/dialog',
  summary:
    'A menu and a select inside a dialog, and a dialog opened from a menu item: Escape closes only the topmost layer, and focus returns one layer at a time.',
  keys: [
    {
      keys: 'Escape',
      action: 'Close the topmost layer only: an open menu or list first, then the dialog.',
    },
    {
      keys: 'Tab / Shift+Tab',
      action: 'Move within the dialog and wrap at its ends; the page behind it is out of reach.',
    },
    {
      keys: 'Enter, Space or Arrow Down (on a menu or select trigger)',
      action: 'Open the menu or list inside the dialog.',
    },
    { keys: 'Arrow Down / Arrow Up', action: 'Move through the open menu or list.' },
    {
      keys: 'Enter or Space (on a menu item)',
      action:
        'Run the item; "Rename…" opens a dialog from the menu, and closing it returns focus to the menu button.',
    },
  ],
  render: () => {
    defineMenu(); // registers <sb-menu>
    defineSelect(); // registers <sb-select> and its parts
    const lastMove = signal('none');
    const renamed = signal('Quarterly report');
    const folder = signal('inbox');

    function openMove(): void {
      const handle = openDialog({
        heading: 'Move task',
        description: 'Pick a folder, or use the menu for more actions.',
        body: html`<div class="sb-stack">
          <span id="nested-folder-label">Folder</span>
          <sb-select
            class=${selectClass()}
            value=${folder()}
            @change=${(event: Event) => folder.set((event.currentTarget as SelectElement).value)}
          >
            <sb-select-trigger
              aria-labelledby="nested-folder-label"
              class=${selectTriggerClass()}
              data-gallery-open
              >Choose a folder</sb-select-trigger
            >
            <sb-select-content aria-labelledby="nested-folder-label" class=${selectContentClass()}>
              <sb-select-item class=${selectItemClass()} value="inbox">Inbox</sb-select-item>
              <sb-select-item class=${selectItemClass()} value="archive">Archive</sb-select-item>
              <sb-select-item class=${selectItemClass()} value="shared">Shared</sb-select-item>
            </sb-select-content>
          </sb-select>
          <sb-menu>
            <button type="button" data-menu-trigger data-gallery-open class=${menuTriggerClass()}>
              More actions
            </button>
            <div data-menu-content class=${menuContentClass()}>
              <button
                type="button"
                data-menu-item
                class=${menuItemClass()}
                @click=${() => lastMove.set('Duplicate')}
              >
                Duplicate
              </button>
              <button
                type="button"
                data-menu-item
                class=${menuItemClass()}
                @click=${() => lastMove.set('Copy link')}
              >
                Copy link
              </button>
            </div>
          </sb-menu>
        </div>`,
        actions: [
          { label: 'Cancel', variant: 'outline', onSelect: () => handle.destroy() },
          {
            label: 'Move',
            onSelect: () => {
              lastMove.set(`Moved to ${folder()}`);
              handle.destroy();
            },
          },
        ],
        onClose: () => handle.destroy(),
      });
    }

    function openRename(): void {
      const handle = openDialog({
        heading: 'Rename document',
        description: 'Opened from a menu item.',
        message: 'Choose Done to keep the name.',
        actions: [
          {
            label: 'Done',
            onSelect: () => {
              renamed.set('Quarterly report (renamed)');
              handle.destroy();
            },
          },
        ],
        onClose: () => handle.destroy(),
      });
    }

    return html`<div class="sb-stack">
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">
          A select and a menu inside a dialog
        </h3>
        <div class="sb-cluster">
          ${button({ attrs: { 'data-gallery-open': '' }, onClick: openMove }, 'Move task…')}
          ${readout('Last action', () => lastMove())}
        </div>
      </div>
      <div class="sb-stack">
        <h3 class="sb-heading sb:text-sm sb:text-text-muted">A dialog opened from a menu item</h3>
        <div class="sb-cluster">
          <sb-menu>
            <button type="button" data-menu-trigger data-gallery-open class=${menuTriggerClass()}>
              Document
            </button>
            <div data-menu-content class=${menuContentClass()}>
              <button
                type="button"
                data-menu-item
                data-gallery-open
                class=${menuItemClass()}
                @click=${openRename}
              >
                Rename…
              </button>
            </div>
          </sb-menu>
          ${readout('Name', () => renamed())}
        </div>
      </div>
    </div>`;
  },
};
