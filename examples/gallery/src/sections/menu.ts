import {
  menuContentClass,
  menuItemClass,
  menuLabelClass,
  menuSeparatorClass,
  menuTriggerClass,
} from '@statebloom/ui/menu';
import { defineMenu } from '@statebloom/view/overlays';
import { html, signal, type TemplateResult } from '@statebloom/view';
import { readout } from '../readout.js';
import type { GallerySection } from '../section.js';

export const section: GallerySection = {
  id: 'menu',
  title: 'Menu',
  group: 'Overlays',
  module: '@statebloom/ui/menu',
  summary:
    'Class strings for the headless sb-menu: a button that opens a list of actions, with groups, separators, submenus, disabled items and checkable items.',
  keys: [
    {
      keys: 'Enter, Space or Arrow Down (on the button)',
      action: 'Open the menu on the first item.',
    },
    { keys: 'Arrow Up (on the button)', action: 'Open the menu on the last item.' },
    {
      keys: 'Arrow Down / Arrow Up',
      action: 'Move to the next or previous item, stopping at the ends.',
    },
    { keys: 'Home / End', action: 'Move to the first or last item.' },
    {
      keys: 'Enter or Space (on an item)',
      action: 'Run the item and close the menu; a disabled item does nothing.',
    },
    {
      keys: 'Enter or Space (on a checkable item)',
      action: 'Run the item and keep the menu open.',
    },
    {
      keys: 'Type',
      action: 'Move to the next item whose label starts with the letter; type it again to cycle.',
    },
    {
      keys: 'Arrow Right, Enter or Space (on a submenu item)',
      action: 'Open its submenu. The arrows are swapped in right-to-left.',
    },
    { keys: 'Arrow Left (in a submenu)', action: 'Close it and return to its item.' },
    { keys: 'Escape', action: 'Close the submenu, or the menu and return focus to the button.' },
    { keys: 'Tab', action: 'Close the menus and move on from the button.' },
  ],
  render: () => {
    defineMenu(); // registers <sb-menu>
    const last = signal('none');
    const sort = signal('Name');
    const item = (label: string): TemplateResult =>
      html`<button
        type="button"
        data-menu-item
        class=${menuItemClass()}
        @click=${() => last.set(label)}
      >
        ${label}
      </button>`;

    // A checkable item keeps its role and `aria-checked`, and stays open when activated. The menu keeps
    // neither `aria-checked` nor a check mark current: the click handler moves `aria-checked` to the
    // chosen item, and `.gallery-menu-check` (gallery.css) draws the mark from it.
    const sortOptions = ['Name', 'Date modified', 'Size'];
    const sortItem = (label: string): TemplateResult =>
      html`<button
        type="button"
        data-menu-item
        role="menuitemradio"
        aria-checked=${label === sortOptions[0] ? 'true' : 'false'}
        class=${menuItemClass()}
        @click=${(event: Event) => {
          const chosen = event.currentTarget as HTMLElement;
          for (const radio of chosen.parentElement?.querySelectorAll('[role="menuitemradio"]') ??
            []) {
            radio.setAttribute('aria-checked', String(radio === chosen));
          }
          sort.set(label);
        }}
      >
        <span class="gallery-menu-check" aria-hidden="true"></span>${label}
      </button>`;

    // An item that opens a submenu is followed by its popup.
    return html`<div class="sb-stack">
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Dropdown with groups and a disabled item
      </h3>
      <div class="sb-cluster">
        <sb-menu>
          <button type="button" data-menu-trigger data-gallery-open class=${menuTriggerClass()}>
            Document actions
          </button>
          <div data-menu-content class=${menuContentClass()}>
            <div role="group" aria-labelledby="menu-group-edit">
              <div id="menu-group-edit" class=${menuLabelClass()}>Edit</div>
              ${item('Rename')} ${item('Duplicate')} ${item('Move to folder')}
            </div>
            <div role="separator" class=${menuSeparatorClass()}></div>
            <div role="group" aria-labelledby="menu-group-share">
              <div id="menu-group-share" class=${menuLabelClass()}>Share</div>
              ${item('Copy link')}
              <button type="button" data-menu-item data-gallery-open class=${menuItemClass()}>
                Export
              </button>
              <div data-menu-content class=${menuContentClass()}>
                ${item('PDF')} ${item('Plain text')}
              </div>
            </div>
            <div role="separator" class=${menuSeparatorClass()}></div>
            <button type="button" data-menu-item aria-disabled="true" class=${menuItemClass()}>
              Archive (needs owner access)
            </button>
          </div>
        </sb-menu>
        ${readout('Last action', () => last())}
      </div>
      <h3 class="sb-heading sb:text-sm sb:text-text-muted">
        Checkable items: a radio group that stays open
      </h3>
      <div class="sb-cluster">
        <sb-menu placement="bottom-end">
          <button type="button" data-menu-trigger data-gallery-open class=${menuTriggerClass()}>
            Sort by
          </button>
          <div data-menu-content class=${menuContentClass()}>
            <div role="group" aria-label="Sort by">
              ${sortOptions.map((label) => sortItem(label))}
            </div>
          </div>
        </sb-menu>
        ${readout('Sorted by', () => sort())}
      </div>
    </div>`;
  },
};
