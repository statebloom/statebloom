// The `@statebloom/view/overlays` entry point: the headless overlay shells. The modal
// `OverlayElement` (native `<dialog>` + focus trap), the non-modal `PopoverElement`, the
// `TooltipElement` and `MenuElement` (WAI-ARIA APG behavior over light-DOM children), the
// `ToasterElement` + its framework-free `toast` pub/sub bus, and the `ComboboxElement`
// searchable-select. Positioning/motion go through `AnchorController` / `AnimationController`; no
// primitive imports `@floating-ui/dom` or `motion` directly. No i18n or application coupling: built-in
// text comes from the message catalog (`@statebloom/view/messages`), and every element registers
// explicitly through a caller-invoked
// `defineXxx()` helper (never a module-load side-effect). None of it is on the root entry.
export {
  OverlayElement,
  OVERLAY_DEFAULT_TAG,
  defineOverlay,
  type OverlayPlacement,
  type OverlaySize,
} from './overlay-element.js';
// Where Tab goes and focus without scrolling, for an element that closes itself and has to leave
// focus somewhere (`sb-callout` of `@statebloom/ui`).
export { tabOrder } from './tabbable.js';
export { focusTransiently } from '../transient-focus.js';
export { PopoverElement, POPOVER_DEFAULT_TAG, definePopover } from './popover-element.js';
export { TooltipElement, TOOLTIP_DEFAULT_TAG, defineTooltip } from './tooltip-element.js';
export { MenuElement, MENU_DEFAULT_TAG, defineMenu } from './menu-element.js';
// The right-click-triggered sibling of `MenuElement` above. packages/view/DESIGN.md covers the
// reuse-not-import rationale, the pointer anchoring (an `AnchorController` virtual reference,
// additive per §5b), and the keyboard-access (Shift+F10 / ContextMenu key) contract.
export {
  ContextMenuElement,
  CONTEXT_MENU_DEFAULT_TAG,
  defineContextMenu,
} from './context-menu-element.js';
// The WAI-ARIA APG "Menubar" pattern: a horizontal roving-tabindex strip of top-level items, each
// opening its own recursive submenu tree. Its module header covers where submenu support lives (a
// sibling file, separate from `menu-element.ts`) and the DOM contract.
export { MenubarElement, MENUBAR_DEFAULT_TAG, defineMenubar } from './menubar-element.js';
export { ToasterElement, TOASTER_DEFAULT_TAG, defineToaster } from './toaster-element.js';
export {
  ComboboxElement,
  COMBOBOX_DEFAULT_TAG,
  combobox,
  defineCombobox,
  type ComboboxOption,
} from './combobox.js';
// The generic command primitive: a filtered, keyboard-navigated command list (combobox input +
// `role="grid"` results). packages/view/DESIGN.md explains why the results are a grid rather than a
// `role="listbox"`, and why the filter is a caller-supplied hook rather than a baked-in matcher.
export {
  CommandElement,
  COMMAND_DEFAULT_TAG,
  command,
  defineCommand,
  filterCommandItems,
  mountCommand,
  type CommandFilter,
  type CommandHandle,
  type CommandItem,
  type CommandItemActivateDetail,
  type CommandOptions,
  type CommandQueryChangeDetail,
} from './command-element.js';
export {
  SelectElement,
  SelectTriggerElement,
  SelectContentElement,
  SelectItemElement,
  SELECT_CONTEXT,
  SELECT_DEFAULT_TAG,
  defineSelect,
  type SelectContext,
  type SelectItemHandle,
} from './select.js';
export {
  subscribeToastRetractions,
  subscribeToasts,
  toast,
  type ToastAction,
  type ToastMessage,
  type ToastOptions,
  type ToastType,
} from './toast.js';
export { clampedStep, scrollActiveIntoView } from './list-active-index.js';
