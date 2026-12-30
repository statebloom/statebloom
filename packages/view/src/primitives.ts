// The `@statebloom/view/primitives` entry point: the headless elements that are part of the page, not
// layered over it: accordion, radio group, toggle group and split pane. What opens over the page is
// in `/overlays`, whose graph has `@floating-ui/dom`; this one has no third-party package but lit-html.
//
// The first three are compound parts (ADR-0010) on `CompoundHostElement`, which is exported with the
// `CustomStates` its subclasses inherit so that an application can build a compound of its own. The
// `AriaDefaults` they inherit too is on the root entry, because `defineView` hands one out.
//
// Importing registers nothing: call the `define…()` of each family the page uses.
export { CompoundHostElement } from './compound-host-element.js';
// The writer of UI state that page script cannot forge: `internals.states` and `:state()`. The public
// read side is `CompoundHostElement.hasCustomState(name)`; there is deliberately no public writer.
export { CustomStates } from './custom-states.js';
export {
  RadioElement,
  RadioGroupElement,
  RADIO_GROUP_CONTEXT,
  RADIO_GROUP_DEFAULT_TAG,
  defineRadioGroup,
  type RadioGroupContext,
  type RadioItemHandle,
} from './radio-group.js';
// `ToggleElement` works alone or as a part of the group; its module header says how it tells.
export {
  ToggleElement,
  ToggleGroupElement,
  TOGGLE_GROUP_CONTEXT,
  TOGGLE_GROUP_DEFAULT_TAG,
  defineToggleGroup,
  type ToggleGroupContext,
  type ToggleGroupItemHandle,
} from './toggle-group.js';
// All triggers stay in the tab order and arrows only move focus, per the APG accordion pattern.
export {
  AccordionElement,
  AccordionItemElement,
  AccordionPanelElement,
  AccordionTriggerElement,
  ACCORDION_CONTEXT,
  ACCORDION_DEFAULT_TAG,
  defineAccordion,
  type AccordionContext,
  type AccordionOpenChangeDetail,
  type AccordionTriggerHandle,
} from './accordion.js';
// One element, not a compound: a splitter has one stateful widget, the separator. `orientation` is the
// separator's, the opposite of shadcn `Resizable`'s `direction`; see the module header.
export {
  ResizableElement,
  RESIZABLE_DEFAULT_TAG,
  defineResizable,
  type ResizableOrientation,
  type ResizableSizeChangeDetail,
} from './resizable.js';
