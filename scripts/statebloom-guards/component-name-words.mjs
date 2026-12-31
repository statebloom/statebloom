// The words `pnpm check:component-names` allows in a tag of more than one word (ADR-0041 §7).
// Adding one is a change to the naming rule's reach, so each says why it is here.

/** The last word of a component's name: the kind of thing it is. */
export const HEAD_NOUNS = new Map([
  ['form', 'A form (`sb-declarative-form`).'],
  ['group', 'A set of controls that act as one (`sb-radio-group`).'],
  ['input', 'A field the user types or picks a value in (`sb-number-input`).'],
  ['list', 'A list of entries (`sb-data-list`).'],
  ['menu', 'A menu of actions (`sb-context-menu`).'],
  ['nav', 'A set of navigation links, as in HTML `<nav>` (`sb-side-nav`).'],
  ['notice', 'A message about something that happened (`sb-reject-notice`, `sb-conflict-notice`).'],
  ['picker', 'A control that chooses a value from a view of choices (`sb-date-picker`).'],
  ['shell', 'The frame a page is laid out in (`sb-app-shell`).'],
  ['state', 'What a region shows in place of its content (`sb-empty-state`).'],
  ['status', 'A report of how something stands (`sb-sync-status`).'],
]);

/** The word after its parent's tag in the name of a part. */
export const PART_WORDS = new Map([
  ['content', 'The region a part of the parent shows and hides (`sb-select-content`).'],
  ['item', 'One entry of the parent (`sb-accordion-item`).'],
  ['panel', 'The region an accordion item discloses (`sb-accordion-panel`).'],
  ['trigger', 'The control that opens or closes the parent (`sb-select-trigger`).'],
]);

/** The factories that are not their tag in camel case, each with its reason. */
export const FACTORY_EXCEPTIONS = [
  { factory: 'switchControl', reason: '`switch` is a reserved word.', tag: 'sb-switch' },
];
