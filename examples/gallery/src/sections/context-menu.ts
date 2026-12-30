import { buttonClass } from '@statebloom/ui/button';
import {
  contextMenuTriggerClass,
  menuContentClass,
  menuItemClass,
  menuSeparatorClass,
} from '@statebloom/ui/menu';
import { defineContextMenu, type ContextMenuElement } from '@statebloom/view/overlays';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'context-menu',
  title: 'Context menu',
  group: 'Overlays',
  module: '@statebloom/ui/menu',
  summary:
    'Class strings for the headless sb-context-menu: a target area that opens a menu of actions, with submenus, on right-click or from the keyboard.',
  keys: [
    { keys: 'Enter or Space', action: 'Open the menu from the focused target.' },
    { keys: 'Shift+F10 or the Menu key', action: 'Open the menu from the keyboard.' },
    {
      keys: 'Arrow Down / Arrow Up',
      action: 'Move to the next or previous item, stopping at the ends.',
    },
    { keys: 'Home / End', action: 'Move to the first or last item.' },
    {
      keys: 'Enter or Space (on an item)',
      action: 'Run the item and close the menu; a disabled item does nothing.',
    },
    { keys: 'Type', action: 'Move to the next item whose label starts with the letter.' },
    {
      keys: 'Arrow Right, Enter or Space (on a submenu item)',
      action: 'Open its submenu. The arrows are swapped in right-to-left.',
    },
    { keys: 'Arrow Left (in a submenu)', action: 'Close it and return to its item.' },
    { keys: 'Escape', action: 'Close the submenu, or the menu and return focus to the target.' },
    { keys: 'Tab', action: 'Close the menus and move on from the target.' },
  ],
  render: () => {
    defineContextMenu(); // registers <sb-context-menu>
    const last = signal('none');
    const item = (label: string): TemplateResult =>
      html`<button
        type="button"
        data-context-menu-item
        class=${menuItemClass()}
        @click=${() => last.set(label)}
      >
        ${label}
      </button>`;

    // The second area holds controls, so it keeps its own role and has a visible menu button.
    const showMenu = (event: Event): void =>
      (event.currentTarget as Element).closest<ContextMenuElement>('sb-context-menu')?.show();

    // The browser check opens each menu from its area with a right-click
    // (`data-gallery-open="contextmenu"`), and the second also from its button.
    return html`<div class="sb-stack sb:w-full sb:max-w-sm">
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Right-click the area, or focus it and press Enter or Shift+F10
      </h3>
      <sb-context-menu>
        <div
          data-context-menu-trigger
          data-gallery-open="contextmenu"
          class=${contextMenuTriggerClass()}
        >
          Quarterly report.pdf
        </div>
        <div data-context-menu-content aria-label="File actions" class=${menuContentClass()}>
          ${item('Open')} ${item('Rename')} ${item('Download')}
          <button type="button" data-context-menu-item data-gallery-open class=${menuItemClass()}>
            Share
          </button>
          <div data-context-menu-content class=${menuContentClass()}>
            ${item('Copy link')} ${item('Email')}
          </div>
          <div role="separator" class=${menuSeparatorClass()}></div>
          <button
            type="button"
            data-context-menu-item
            aria-disabled="true"
            class=${menuItemClass()}
          >
            Delete (read-only file)
          </button>
        </div>
      </sb-context-menu>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        An area with its own controls and a menu button
      </h3>
      <sb-context-menu>
        <div
          data-context-menu-trigger
          data-gallery-open="contextmenu"
          role="group"
          aria-label="Budget.xlsx"
          class=${contextMenuTriggerClass({ class: 'sb:flex-wrap sb:justify-between sb:gap-3' })}
        >
          <span>Budget.xlsx</span>
          <button
            type="button"
            aria-haspopup="menu"
            data-gallery-open
            class=${buttonClass({ size: 'sm', variant: 'outline' })}
            @click=${showMenu}
          >
            Actions
          </button>
        </div>
        <div data-context-menu-content class=${menuContentClass()}>
          ${item('Open')} ${item('Rename')} ${item('Download')}
        </div>
      </sb-context-menu>
      ${readout('Last action', () => last())}
    </div>`;
  },
};
