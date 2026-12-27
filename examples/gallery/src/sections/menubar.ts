import {
  menubarClass,
  menubarTriggerClass,
  menuContentClass,
  menuItemClass,
  menuSeparatorClass,
} from '@statebloom/ui/menu';
import { defineMenubar } from '@statebloom/view/overlays';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'menubar',
  title: 'Menubar',
  group: 'Navigation',
  module: '@statebloom/ui/menu',
  summary:
    'Class strings for the headless sb-menubar: a row of menus moved through with the arrow keys, with submenus and disabled items.',
  keys: [
    {
      keys: 'Arrow Right / Arrow Left (on a menubar item)',
      action: 'Move to the next or previous item, wrapping. Swapped in right-to-left.',
    },
    { keys: 'Home / End (on a menubar item)', action: 'Move to the first or last item.' },
    {
      keys: 'Enter, Space or Arrow Down (on a menubar item)',
      action: 'Open its menu on the first item.',
    },
    { keys: 'Arrow Up (on a menubar item)', action: 'Open its menu on the last item.' },
    {
      keys: 'Arrow Down / Arrow Up (in a menu)',
      action: 'Move to the next or previous item, stopping at the ends.',
    },
    { keys: 'Home / End (in a menu)', action: 'Move to the first or last item.' },
    {
      keys: 'Arrow Right (in a menu)',
      action:
        'Open the submenu of the highlighted item, or else open the next menu. Swapped in right-to-left.',
    },
    {
      keys: 'Arrow Left (in a menu)',
      action:
        'Close the submenu and return to its item, or else open the previous menu. Swapped in right-to-left.',
    },
    {
      keys: 'Enter or Space (on an item)',
      action: 'Run the item, or open its submenu; a disabled item does nothing.',
    },
    { keys: 'Type', action: 'Move to the next item whose label starts with the letter.' },
    {
      keys: 'Escape',
      action: 'Close the submenu, or the menu, and return focus to the menubar item.',
    },
    { keys: 'Tab', action: 'Close the menus and move on from the menubar, which is one tab stop.' },
  ],
  render: () => {
    defineMenubar(); // registers <sb-menubar>
    const last = signal('none');
    const item = (label: string): TemplateResult =>
      html`<button
        type="button"
        data-menu-item
        class=${menuItemClass()}
        @click=${() => last.set(label)}
      >
        ${label}
      </button>`;
    const separator = html`<div role="separator" class=${menuSeparatorClass()}></div>`;

    // Each popup is the element right after the item that opens it.
    return html`<div class="gallery-stack">
      <sb-menubar aria-label="Document" class=${menubarClass()}>
        <button type="button" data-menubar-item data-gallery-open class=${menubarTriggerClass()}>
          File
        </button>
        <div data-menu-content class=${menuContentClass()}>
          ${item('New document')}
          <button type="button" data-menu-item data-gallery-open class=${menuItemClass()}>
            Open recent
          </button>
          <div data-menu-content class=${menuContentClass()}>
            ${item('Budget.csv')} ${item('Notes.txt')} ${item('Roadmap.md')}
          </div>
          ${separator}
          <button type="button" data-menu-item aria-disabled="true" class=${menuItemClass()}>
            Print (no printer)
          </button>
        </div>
        <button type="button" data-menubar-item data-gallery-open class=${menubarTriggerClass()}>
          Edit
        </button>
        <div data-menu-content class=${menuContentClass()}>
          ${item('Undo')} ${item('Redo')} ${separator} ${item('Cut')} ${item('Copy')}
          ${item('Paste')}
        </div>
        <button type="button" data-menubar-item data-gallery-open class=${menubarTriggerClass()}>
          View
        </button>
        <div data-menu-content class=${menuContentClass()}>
          ${item('Zoom in')} ${item('Zoom out')} ${separator} ${item('Show ruler')}
        </div>
      </sb-menubar>
      ${readout('Last action', () => last())}
    </div>`;
  },
};
