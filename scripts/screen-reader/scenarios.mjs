// What a screen reader user does in each gallery section, and what the reader must tell them. Each
// step runs its actions in order; the expectation applies to what is heard after the last one (`at`
// names another by index). Steps of one section run in order on one page, unless `fresh` reloads it.
//
// Actions: `focus(target)` puts keyboard focus on a control, `press(key)` and `type(text)` send real
// keys through the screen reader driver, `escape()` presses Escape, `tour()` presses Tab from the start of the demo to its end,
// `read()` moves the reader's own cursor through the demo, `click(target)` makes a click whose way does
// not matter. A target is `css` or `css|accessible name`.
//
// Expectations: `hear` (every token), `never`, `once` (one phrase holds it), `stops` (per Tab stop:
// its name, then tokens), `lines` (somewhere while reading: every token of the row), `dom` (an
// expression that must hold in the page, so a key that never arrived is told from a silent one).
// A list that starts with a name takes a role or state only from what is said besides that name.
// `unsaid` names what one reader does not say of a plain ARIA control either, as a comparison step
// showed: `{ <reader>: { tokens, note } }`. The note goes into the record.
import { say } from './vocabulary.mjs';

/** The checks a section can have, each one entry per screen reader and browser in its record. */
export const CHECKS = {
  'sr-reading': {
    absent: 'Nothing in the demo is read with the reading cursor alone.',
    title:
      'Reading the demo with the screen reader cursor gives its text, headings and alternatives',
  },
  'sr-operation': {
    absent: 'The demo has no control to operate.',
    title:
      'Controls are announced by name, role, state and value, at focus and as keys change them',
  },
  'sr-overlay': {
    absent: 'The demo opens no overlay.',
    title: 'Overlays announce themselves when they open, and closing returns to the control',
  },
  'sr-announcements': {
    absent: 'The component announces nothing away from the focus.',
    title: 'Status messages are heard without moving focus',
  },
};

const focus = (target) => ['focus', target];
const press = (key, options) => (options ? ['press', key, options] : ['press', key]);
const type = (text, options) => (options ? ['type', text, options] : ['type', text]);
const click = (target, options) => (options ? ['click', target, options] : ['click', target]);
/** Escape, pressed again when the reader kept the first one: NVDA uses it to leave a text field. */
const escape = () => ['escape'];
/** NVDA only: hand the keys to the page, as its user does with NVDA+Space on a control it reads. */
const focusMode = () => ['focusMode'];
const tour = (stops) => (stops ? ['tour', stops] : ['tour']);
const read = (moves) => (moves ? ['read', moves] : ['read']);

const step = (check) => (title, actions, expected) => ({ actions, check, title, ...expected });
const reading = step('sr-reading');
const operation = step('sr-operation');
const overlay = step('sr-overlay');
const announcement = step('sr-announcements');

/** Live regions are written after a delay and wait for the current phrase to end. */
const LIVE = { wait: 5000 };
/** Leaves the control and comes back, for a state a reader does not say at the moment it changes. */
const reread = [
  ['press', 'Shift+Tab'],
  ['press', 'Tab'],
];
const unsaidBy = (reader, tokens, note) => ({ [reader]: { note, tokens } });
const CELL_SELECTED = unsaidBy(
  'voiceover',
  [say.selected, say.selectedOption],
  'VoiceOver does not say that a day is selected, and does not for a plain ARIA grid cell either.'
);
const MENUBAR_NAME = {
  ...unsaidBy(
    'nvda',
    ['Document', say.menubar],
    'NVDA does not say the name or role of the menubar, and does not for a plain ARIA menubar either.'
  ),
  ...unsaidBy(
    'voiceover',
    ['Document', say.menubar],
    'VoiceOver does not say the name or role of the menubar, and does not for a plain ARIA menubar either.'
  ),
};
const COLUMN_NAME = unsaidBy(
  'voiceover',
  ['Owner'],
  'VoiceOver says the number of the column and not its header, as it does for a plain ARIA grid.'
);
const SORT_CHANGE = unsaidBy(
  'voiceover',
  [say.sortedAscending],
  'VoiceOver does not say that the sorting changed, and does not for a plain ARIA header either.'
);
const END_KEY = unsaidBy(
  'voiceover',
  ['100', '70'],
  'VoiceOver moves its own cursor on End, so the new value is not heard, as with a plain range input; the value did change.'
);
const TOOLBAR_NAME = unsaidBy(
  'voiceover',
  ['Time range', say.toolbar],
  'VoiceOver does not say the name or role of the toolbar, and does not for a plain ARIA toolbar either.'
);
const DISABLED_COMBOBOX = unsaidBy(
  'voiceover',
  ['Office city', say.combobox, say.disabled],
  'The VoiceOver cursor reads only the value of a disabled combobox, and does the same with a plain disabled input that has the role.'
);
const ALERT_IN_PLACE = unsaidBy(
  'voiceover',
  ['Members did not load'],
  'VoiceOver says nothing when text that is in the page becomes an alert, and does not for plain text either. It reads that message in its place in the page.'
);
/** Safari leaves links out of the Tab order by default, and Option+Tab (`Alt+Tab` here) reaches them. */
const tabIntoPanel = () =>
  Object.entries({ nvda: 'Tab', voiceover: 'Alt+Tab' }).map(([only, key]) =>
    overlay('Tab goes into the panel', [press(key)], {
      dom: activeIs('Overview'),
      hear: ['Overview', say.link],
      only,
    })
  );

/** NVDA reads the focused field's text, which has no group separators; VoiceOver its `aria-valuetext`. */
const BUDGET = { nvda: /\b1234 50\b/, voiceover: /\b1 234 50\b/ };

const GROUP_OPENS = unsaidBy(
  'voiceover',
  [say.expanded],
  'VoiceOver does not say that Enter opened a group, and does not for a plain <details> either; it says so on coming back to the group.'
);

/** The focus is on the summary of an open `<details>`. */
const GROUP_OPEN = `document.activeElement.matches('details[open] > summary')`;

const h3 = say.heading(3);
const h4 = say.heading(4);

const stateIs = (state, value) => `window.__sr.active()?.states['${state}'] === '${value}'`;
const activeIs = (name) => `window.__sr.active()?.name.includes(${JSON.stringify(name)})`;

export const SCENARIOS = {
  accordion: [
    reading('headings hold the section buttons', [read()], {
      lines: [
        ['Single, collapsible', h3],
        ['Shipping', h4],
        ['Shipping', say.button],
      ],
    }),
    operation('Tab reaches every section button with its state', [tour()], {
      stops: [['Shipping', say.button, say.expanded]],
    }),
    operation(
      'Enter opens a collapsed section',
      [focus('sb-accordion[collapsible] sb-accordion-trigger|Returns'), press('Enter')],
      { dom: stateIs('aria-expanded', 'true'), hear: [say.expanded] }
    ),
    operation('Space closes it again', [press('Space')], {
      dom: stateIs('aria-expanded', 'false'),
      hear: [say.collapsed],
    }),
    operation(
      'Arrow Down moves to the next section',
      [focus('sb-accordion[collapsible] sb-accordion-trigger|Shipping'), press('ArrowDown')],
      { dom: activeIs('Returns'), hear: ['Returns', say.button], only: 'voiceover' }
    ),
    operation('End moves to the last section', [press('End')], {
      dom: activeIs('Payment'),
      hear: ['Payment', say.button],
      only: 'voiceover',
    }),
    reading(
      'a revealed panel can be read and a collapsed one is not',
      [click('sb-accordion[collapsible] sb-accordion-trigger|Payment'), read(70)],
      { lines: [['Invoices are sent by email']], fresh: true }
    ),
  ],
  avatar: [
    reading('images and fallbacks are read by their alternative', [read()], {
      lines: [
        ['Image', h3],
        ['Small avatar, a generic silhouette', say.graphic],
        ['Large avatar of Daniel Reyes', say.graphic],
        ['Medium avatar of a guest', say.graphic],
        ['Priya Nair'],
        ['Elena Rossi, a generic silhouette', say.graphic],
        ['Jonas Berg', say.graphic],
      ],
    }),
  ],
  badge: [
    reading('badges are read as text, and by their name where they have one', [read()], {
      lines: [
        ['Tones', h3],
        ['Expiring'],
        ['3 unread messages'],
        ['12 failed jobs'],
        ['5 open reviews'],
      ],
    }),
  ],
  breadcrumb: [
    reading('the trail is a named list of links that ends in the current page', [read()], {
      lines: [
        ['Projects', say.link],
        ['Quarterly report', say.currentPage],
        ['Reports', say.link],
        ['Budget of last year', say.currentPage],
      ],
    }),
    operation('Tab reaches each ancestor link', [tour(14)], {
      stops: [
        ['Home', say.link],
        ['Projects', say.link],
        ['Calibration schedules', say.link],
        ['Reports', say.link],
      ],
    }),
  ],
  button: [
    reading('disabled and busy buttons are read as buttons with their state', [read()], {
      lines: [
        ['States', h3],
        ['Disabled outline', say.button, say.disabled],
        ['Add item', say.button],
      ],
    }),
    operation('Tab reaches each enabled button by name', [tour()], {
      stops: [
        ['Primary', say.button],
        ['Export', say.button],
        ['Add item', say.button],
      ],
    }),
    operation('the element reads as the function does', [focus('sb-button button|Save')], {
      hear: ['Save', say.button],
    }),
  ],
  card: [
    reading('card content is read in order', [read()], {
      lines: [['Tones', h3], ['Warning'], ['Last synced 4 minutes ago'], ['Large padding']],
    }),
  ],
  'checkbox-group': [
    operation('Tab reads the group, the mixed summary box and each choice', [tour()], {
      stops: [
        ['Select all', say.checkbox, say.mixed],
        ['Email', say.checkbox, say.checked],
        ['Text message', say.checkbox, say.unchecked],
        ['All teams', say.checkbox, say.mixed],
      ],
    }),
    operation('the group is named on entry', [focus('[role=checkbox]|Email')], {
      hear: ['Notify me by'],
    }),
    operation('Space checks a choice', [focus('[role=checkbox]|Text message'), press('Space')], {
      dom: stateIs('aria-checked', 'true'),
      hear: [say.checked],
    }),
    operation(
      'Space on the summary box checks every choice',
      [focus('[role=checkbox]|Select all'), press('Space')],
      {
        dom: stateIs('aria-checked', 'true'),
        hear: [say.checked],
      }
    ),
    reading('a disabled choice is read as unavailable', [read()], {
      lines: [['Postal mail (not available)', say.checkbox, say.disabled]],
    }),
    operation(
      'a group set up without a template takes Space on a choice',
      [focus('sb-checkbox-group [role=checkbox]|Support'), press('Space')],
      { dom: stateIs('aria-checked', 'true'), hear: [say.checked] }
    ),
  ],
  checkbox: [
    operation('Tab reads each checkbox with its state', [tour()], {
      stops: [
        ['Unchecked', say.checkbox, say.unchecked],
        ['Indeterminate', say.checkbox, say.mixed],
        ['Select row 3', say.checkbox, say.unchecked],
        ['Email me product updates', say.checkbox, say.checked],
      ],
    }),
    operation('Space checks the box', [focus('[role=checkbox]|Unchecked'), press('Space')], {
      dom: stateIs('aria-checked', 'true'),
      hear: [say.checked],
    }),
    operation('Space clears it again', [press('Space')], {
      dom: stateIs('aria-checked', 'false'),
      hear: [say.unchecked],
    }),
    operation(
      'Space on a mixed box checks it',
      [focus('[role=checkbox]|Indeterminate'), press('Space')],
      {
        dom: stateIs('aria-checked', 'true'),
        hear: [say.checked],
      }
    ),
    reading('a disabled checkbox is read as unavailable', [read()], {
      lines: [['Disabled, checked', say.checkbox, say.checked, say.disabled]],
    }),
    announcement(
      'continuing without the required box says the error',
      [focus('button|Continue'), press('Enter', LIVE)],
      { fresh: true, hear: ['Accept the terms to continue'] }
    ),
    operation(
      'the box then reads as required and invalid, with its error',
      [focus('[role=checkbox]|I accept the terms')],
      { hear: ['I accept the terms', say.required, say.invalid, 'Accept the terms to continue'] }
    ),
  ],
  combobox: [
    operation('focus reads the label, role and value', [focus('input|City')], {
      hear: ['City', say.combobox, 'Berlin'],
    }),
    overlay('Arrow Down opens the list on an option', [press('ArrowDown')], {
      dom: `document.activeElement.getAttribute('aria-expanded') === 'true'`,
      hear: ['Berlin'],
    }),
    overlay('Escape closes the list and focus stays in the field', [escape()], {
      dom: `document.activeElement.getAttribute('aria-expanded') !== 'true' && document.activeElement.getAttribute('role') === 'combobox'`,
    }),
    announcement(
      'typing a filter announces the number of matches',
      [focus('input|City'), press(selectAll()), type('b'), type('e', LIVE)],
      { fresh: true, hear: ['1 result'] }
    ),
    overlay(
      'Arrow Down moves to the next option',
      [focus('input|City'), press(selectAll()), type('b'), press('ArrowDown')],
      { fresh: true, hear: ['Brussels'] }
    ),
    overlay('Enter chooses the active option', [press('ArrowUp'), press('Enter')], {
      dom: `document.activeElement.value === 'Berlin'`,
    }),
    announcement(
      'no match is announced',
      [focus('input|City'), press(selectAll()), type('zz', LIVE)],
      { hear: ['No city matches'], fresh: true }
    ),
    operation('the button reads the label and that the list is closed', [focus('button|City')], {
      fresh: true,
      hear: ['City', say.button, say.collapsed],
    }),
    reading('a disabled field is read as unavailable', [read()], {
      lines: [['Office city', say.combobox, say.disabled]],
      fresh: true,
      unsaid: DISABLED_COMBOBOX,
    }),
    reading('for comparison, a plain disabled combobox', [read()], {
      comparison: true,
      page: '/fixture.html?case=reference-states',
    }),
    operation(
      'for comparison, a plain combobox whose value a script set',
      [focus('input|Reference city')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
    overlay(
      'for comparison, a plain combobox with a count',
      [focus('input|Reference city'), press('ArrowDown')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
  ],
  command: [
    operation('focus reads the field as a combobox', [focus('input[role=combobox]|Commands')], {
      hear: ['Commands', say.combobox],
    }),
    operation('Arrow Down reads the next command', [press('ArrowDown')], {
      hear: ['Open recent'],
    }),
    announcement('filtering announces the number of results', [type('proj', LIVE)], {
      hear: ['1'],
    }),
    operation('Enter runs the active command', [press('Enter')], {
      dom: `document.querySelector('.gallery-demo').textContent.includes('Last command: New project')`,
    }),
    announcement(
      'no result is announced',
      [focus('input[role=combobox]|Commands'), type('zzz', LIVE)],
      { hear: ['0 results'], fresh: true }
    ),
    operation(
      'a field without results is not announced as expanded',
      [focus('input[role=combobox]|Saved commands')],
      { hear: ['Saved commands', say.combobox], never: [say.expanded] }
    ),
    overlay(
      'the palette dialog is announced and takes focus',
      [focus('button|Open command palette'), press('Enter')],
      {
        dom: `document.activeElement.closest('dialog') !== null`,
        hear: ['Command palette', say.dialog],
      }
    ),
    overlay('Escape returns to the button', [escape()], {
      dom: activeIs('Open command palette'),
      hear: ['Open command palette', say.button],
    }),
    overlay(
      'for comparison, a plain dialog on a combobox with a selected row',
      [focus('button|Reference command dialog'), press('Enter')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
  ],
  'context-menu': [
    operation(
      'a plain area is announced as a menu button',
      [focus('[data-context-menu-trigger]|Quarterly report.pdf')],
      {
        hear: ['Quarterly report pdf', say.button],
      }
    ),
    overlay('Enter opens the menu on its first item', [press('Enter')], {
      dom: activeIs('Open'),
      hear: ['Open'],
    }),
    overlay('Arrow Down reads the next item', [press('ArrowDown')], { hear: ['Rename'] }),
    overlay('a letter moves to the item that starts with it', [press('s')], {
      dom: activeIs('Share'),
      hear: ['Share', say.hasMenu],
    }),
    overlay('Arrow Right opens the submenu', [press('ArrowRight')], {
      dom: activeIs('Copy link'),
      hear: ['Copy link'],
    }),
    overlay('Arrow Left returns to its item', [press('ArrowLeft')], {
      dom: activeIs('Share'),
      hear: ['Share'],
    }),
    overlay('End reads the disabled item as unavailable', [press('End')], {
      hear: ['Delete (read-only file)', say.disabled],
    }),
    overlay('Escape returns to the area', [escape()], {
      dom: activeIs('Quarterly report.pdf'),
      hear: ['Quarterly report pdf', say.button],
    }),
    overlay('Shift+F10 opens the menu', [press('Shift+F10')], {
      dom: activeIs('Open'),
      hear: ['Open'],
    }),
    operation(
      'an area with controls is a group, and its button names the menu',
      [escape(), focus('button|Actions')],
      { hear: ['Actions', say.button, say.menu], fresh: true }
    ),
    operation(
      'a card with a link keeps its role and the link can be reached',
      [focus('a|Open the budget')],
      { hear: ['Open the budget', say.link], page: '/fixture.html?case=context-menu' }
    ),
    reading('a table row that has a menu is still a row of its table', [read(30)], {
      lines: [
        ['Notes txt', 'Name'],
        ['4 KB', 'Size'],
      ],
      page: '/fixture.html?case=context-menu',
    }),
  ],
  'conflict-notice': [
    reading('each value is read with whose it is', [read()], {
      lines: [
        ['Order steel', 'was changed on the server'],
        ['Yours', 'Order the steel'],
        ['On the server', 'Order steel and bolts'],
        ['Yours', 'March 2, 2026'],
      ],
    }),
    operation('Tab reads each button with the change it belongs to', [tour()], {
      stops: [
        ['Keep mine', say.button, 'Order steel'],
        ['Use theirs', say.button, 'Order steel'],
      ],
    }),
    announcement(
      'a new conflict is announced',
      [focus('button|Add a conflict'), press('Enter', LIVE)],
      { hear: ['conflicts with a newer version'] }
    ),
    operation(
      'settling a conflict moves focus to a neighbour',
      [focus('button|Use theirs'), press('Enter')],
      {
        dom: `document.activeElement !== document.body`,
      }
    ),
    operation(
      'settling the one in the element keeps focus on the page',
      [focus('sb-conflict-notice button|Use theirs'), press('Enter')],
      { dom: `document.activeElement !== document.body` }
    ),
  ],
  'data-list': [
    reading('each term is read with its values', [read()], {
      lines: [
        ['Name', 'Maya Okafor'],
        ['Phone', '555-0100'],
      ],
    }),
  ],
  'date-picker': [
    operation('the trigger reads its label', [focus('[data-date-picker-trigger]|Start date')], {
      hear: ['Start date', say.button],
    }),
    overlay('Enter opens a named dialog on a day', [press('Enter')], {
      dom: `document.activeElement.getAttribute('role') === 'gridcell'`,
      hear: [say.dialog, say.currentDate],
    }),
    overlay('Arrow Right reads the next day in full', [press('ArrowRight')], {
      hear: ['202'],
    }),
    overlay('Page Down moves one month', [press('PageDown')], {
      dom: `document.activeElement.getAttribute('role') === 'gridcell'`,
      hear: ['202'],
    }),
    overlay('Enter chooses the day and returns to the trigger with the value', [press('Enter')], {
      dom: activeIs('Start date'),
      hear: ['Start date', '202'],
    }),
    overlay('opening again starts on the selected day', [press('Enter')], {
      hear: [say.selectedOption, '202'],
      unsaid: CELL_SELECTED,
    }),
    overlay('Escape closes and returns to the trigger', [escape()], {
      dom: activeIs('Start date'),
      hear: ['Start date', say.button],
    }),
    announcement(
      'choosing a range announces it',
      [
        focus('[data-date-picker-trigger]|Report period'),
        press('Enter'),
        press('Enter'),
        press('ArrowRight'),
        press('ArrowRight'),
        press('Enter', LIVE),
      ],
      { hear: ['Selected range', 'to'], fresh: true }
    ),
    overlay(
      'the days between the ends of a range read as selected',
      [press('Enter'), press('ArrowRight')],
      { hear: [say.selected], unsaid: CELL_SELECTED }
    ),
    operation(
      'an invalid typed date is announced with its error',
      [focus('input|Due date'), type('2031-02-30'), press('Enter', LIVE)],
      {
        dom: `document.activeElement.getAttribute('aria-invalid') === 'true'`,
        hear: ['date'],
        fresh: true,
      }
    ),
    overlay(
      'a day outside the allowed dates reads as unavailable',
      [
        focus('[data-date-picker-trigger]|Delivery date'),
        press('Enter'),
        press('PageDown'),
        press('ArrowDown'),
        press('ArrowDown'),
      ],
      { hear: [say.disabled], fresh: true }
    ),
    operation(
      'for comparison, a plain selected grid cell',
      [focus('[role=gridcell]|Reference day two'), focus('[role=gridcell]|Reference day one')],
      { comparison: true, page: '/fixture.html?case=reference-load' }
    ),
    operation(
      'for comparison, a plain button named by a label and its value',
      [
        focus('button|Reference date'),
        press('Enter'),
        focus('button|Reference toggle'),
        focus('button|Reference date'),
      ],
      { comparison: true, page: '/fixture.html?case=reference-states' }
    ),
    overlay(
      'for comparison, a plain day with a live caption',
      [focus('button|Reference December day'), press('PageDown')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
  ],
  'declarative-form': [
    operation('Tab reads each field by its label', [tour()], {
      stops: [
        ['Full name', say.edit],
        ['Email', say.edit],
        ['Topic', say.combobox],
        ['Message', say.edit],
        ['Send message', say.button],
      ],
    }),
    announcement(
      'submitting an empty form moves to or announces the errors',
      [focus('button|Send message'), press('Enter', LIVE)],
      { hear: ['Enter your name'] }
    ),
    operation('an invalid field reads its label, state and error', [focus('input|Email')], {
      hear: ['Email', say.invalid, 'Enter an email address'],
    }),
    operation('each other invalid field reads its own error', [focus('textarea|Message')], {
      hear: ['Message', say.invalid, 'Write at least 10 characters'],
    }),
    operation(
      'for comparison, Tab from a plain field with an alert',
      [focus('input|Reference email'), press('Tab')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
  ],
  dialog: [
    overlay(
      'the dialog is announced with its title and description',
      [focus('button|Rename project'), press('Enter')],
      {
        dom: `document.activeElement.closest('dialog') !== null`,
        hear: ['Rename project', say.dialog],
      }
    ),
    overlay(
      'the field inside reads its label and value',
      [focus('dialog button|Cancel'), focus('dialog input|Project name')],
      {
        hear: ['Project name', say.edit, 'Quarterly report'],
      }
    ),
    overlay('Escape returns to the button', [escape()], {
      dom: activeIs('Rename project'),
      hear: ['Rename project', say.button],
    }),
    overlay(
      'the alert dialog reads its title and message',
      [focus('button|Delete project'), press('Enter')],
      {
        dom: `document.activeElement.closest('dialog') !== null`,
        hear: ['Delete project', say.dialog, 'This removes the project'],
      }
    ),
    overlay('Tab stays in the alert dialog', [press('Tab'), press('Tab'), press('Tab')], {
      dom: `document.activeElement.closest('dialog') !== null`,
    }),
    overlay('Escape returns to the delete button', [escape()], {
      dom: activeIs('Delete project'),
      hear: ['Delete project', say.button],
    }),
    overlay(
      'for comparison, a native dialog on a field',
      [focus('button|Reference form'), press('Enter')],
      { comparison: true, page: '/fixture.html?case=reference-dialogs' }
    ),
    overlay(
      'for comparison, a native alert dialog',
      [escape(), focus('button|Reference warning'), press('Enter')],
      { comparison: true, page: '/fixture.html?case=reference-dialogs' }
    ),
  ],
  drawer: [
    overlay(
      'the drawer is announced with its title',
      [focus('button|Open from the end edge'), press('Enter')],
      {
        dom: `document.activeElement.closest('dialog') !== null`,
        hear: ['Filter tasks', say.dialog],
      }
    ),
    overlay(
      'the field inside reads its label',
      [focus('dialog button|Cancel'), focus('dialog input|Title contains')],
      {
        hear: ['Title contains', say.edit],
      }
    ),
    overlay('Escape returns to the button', [escape()], {
      dom: activeIs('Open from the end edge'),
      hear: ['Open from the end edge', say.button],
    }),
  ],
  'empty-state': [
    reading('titles are headings and descriptions are read', [read()], {
      lines: [
        ['No members yet', h4],
        ['Members you invite appear here'],
        ['Add a member', say.button],
        ['No matches', say.heading(5)],
        ['No projects found', h4],
        ['No invoices yet', h4],
        ['An invoice appears here when it is sent'],
        ['Create an invoice', say.link],
      ],
    }),
    announcement(
      'an empty state that answers a filter is heard once',
      [focus('button|Filter members'), press('Enter', LIVE)],
      { once: 'No matches', page: '/fixture.html?case=empty-state' }
    ),
    announcement(
      'rendering it again says nothing',
      [focus('button|Render again'), press('Enter', LIVE)],
      { never: ['No matches'], page: '/fixture.html?case=empty-state' }
    ),
  ],
  'error-state': [
    reading('the message and its actions are read', [read()], {
      lines: [
        ['The member list could not be loaded'],
        ['Retry', say.button],
        ['Changes could not be saved Check your connection'],
        ['The activity log could not be loaded'],
        ['Load it again', say.link],
      ],
    }),
    operation('Tab reaches the recovery actions', [tour()], {
      stops: [
        ['Retry', say.button],
        ['Go back', say.button],
        ['Try again', say.button],
        ['Load it again', say.link],
      ],
    }),
    operation('Retry keeps focus while it is pending', [focus('button|Retry'), press('Enter')], {
      dom: activeIs('Retry'),
    }),
    operation(
      'Retry of the element keeps focus while it is pending',
      [focus('sb-error-state button|Retry'), press('Enter')],
      { dom: activeIs('Retry') }
    ),
    announcement(
      'a written error state that answers an action is heard once',
      [focus('button|Load members'), press('Enter', LIVE)],
      { once: 'Members did not load', page: '/fixture.html?case=written-error-state' }
    ),
    announcement(
      'a written error state that was in the page is heard once when its script runs',
      [focus('button|Run the scripts'), press('Enter', LIVE)],
      {
        dom: `document.querySelector('sb-error-state').getAttribute('role') === 'alert'`,
        once: 'Members did not load',
        page: '/fixture.html?case=written-error-state-upgrade',
        unsaid: ALERT_IN_PLACE,
      }
    ),
    // Comparisons: how the reader treats an alert that is not ours. They decide nothing by themselves.
    announcement(
      'for comparison, plain text that becomes an alert',
      [focus('button|Reference alert'), press('Enter', LIVE)],
      { comparison: true, page: '/fixture.html?case=reference-alert' }
    ),
  ],
  'file-input': [
    operation('Tab reads each field and each Remove button by name', [tour()], {
      stops: [
        ['Attachments', 'PDF or images, up to 3 files of 5 MB'],
        ['Remove Report.pdf', say.button],
        ['Photo', say.invalid, 'photo.png', 'too large'],
        ['Contract', say.invalid, say.required, 'Add the signed contract'],
        ['Receipt', 'A PDF of up to 1 MB'],
        ['Logo', 'A PNG of up to 1 MB'],
      ],
    }),
    reading('each file is read with its size and its state', [read()], {
      lines: [
        ['Uploaded Report.pdf'],
        ['Uploading Plan of the second floor.pdf', say.progress],
        ['The connection was lost'],
      ],
    }),
    operation(
      'removing a file moves to the button of the next one',
      [focus('button|Remove Report.pdf'), press('Enter')],
      { dom: activeIs('Remove Plan of the second floor.pdf'), hear: ['Plan of the second floor'] }
    ),
    // Comparisons: how the reader treats controls that are not ours. They decide nothing by themselves.
    operation('for comparison, plain file inputs with each kind of label', [tour()], {
      comparison: true,
      page: '/fixture.html?case=reference-files',
    }),
  ],
  'app-shell': [
    reading('the landmarks, the links and the current page are read', [read()], {
      lines: [
        ['Overview', say.link, say.currentPage],
        ['Tasks', say.link],
        ['Menu', say.button],
        ['Overview', h4],
      ],
    }),
    operation('Tab reaches each link, the group and the menu button', [tour()], {
      stops: [
        ['Overview', say.link, say.currentPage],
        ['Tasks', say.link],
        ['Reports', say.collapsed],
        ['Menu', say.button, say.collapsed],
      ],
    }),
    overlay(
      'Enter on the button says that it is expanded',
      [focus('button|Menu'), press('Enter')],
      {
        dom: stateIs('aria-expanded', 'true'),
        hear: [say.expanded],
      }
    ),
    ...tabIntoPanel(),
    overlay('Escape closes it and goes back to the button', [escape()], {
      dom: activeIs('Menu'),
      hear: ['Menu', say.button, say.collapsed],
    }),
    // Comparisons: how the reader treats controls that are not ours. They decide nothing by themselves.
    overlay(
      'for comparison, a plain popover that Escape closes',
      [focus('button|Reference popover'), press('Enter'), press('Tab'), escape()],
      { comparison: true, page: '/fixture.html?case=reference-popover' }
    ),
  ],
  'side-nav': [
    reading('the list is read with its links, its groups and the current page', [read()], {
      lines: [
        ['Overview', say.link],
        ['Reports', say.expanded],
        ['Progress', say.link, say.currentPage],
        ['Settings', say.collapsed],
      ],
    }),
    operation('Tab reaches each link and group with its state', [tour()], {
      stops: [
        ['Overview', say.link],
        ['Reports', say.expanded],
        ['Progress', say.link, say.currentPage],
        ['Settings', say.collapsed],
        ['Profile', say.link, say.currentPage],
      ],
    }),
    // Long enough after Enter to catch a late phrase.
    operation('Enter opens a group', [focus('summary|Settings'), press('Enter', LIVE)], {
      dom: GROUP_OPEN,
      hear: [say.expanded],
      unsaid: GROUP_OPENS,
    }),
    operation('coming back to the open group says that it is expanded', reread, {
      dom: GROUP_OPEN,
      hear: ['Settings', say.expanded],
    }),
    operation(
      'for comparison, a plain details',
      [focus('summary|Reference group'), press('Enter', LIVE), ...reread],
      { comparison: true, page: '/fixture.html?case=reference-details' }
    ),
  ],
  callout: [
    reading('the tone, the title and the text are read', [read()], {
      lines: [
        ['Warning'],
        ['Your trial ends in 3 days'],
        ['Payment needed', h4],
        ['Update payment', say.button],
        ['Warning', 'Your storage is almost full', h4],
        ['Uploads stop when no space is left'],
        ['Manage storage', say.link],
      ],
    }),
    operation('Tab reaches the actions and each close button', [tour()], {
      stops: [
        ['Update payment', say.button],
        ['Remind me later', say.button],
        ['Manage storage', say.link],
        ['Dismiss', say.button],
        ['Dismiss', say.button],
      ],
    }),
    announcement(
      'a callout that answers an action is heard once, with its tone',
      [focus('button|Save'), press('Enter', LIVE)],
      { once: 'Invitation sent', page: '/fixture.html?case=callout' }
    ),
    announcement(
      'rendering it again says nothing',
      [focus('button|Render again'), press('Enter', LIVE)],
      { never: ['Invitation sent'], page: '/fixture.html?case=callout' }
    ),
    announcement(
      'a written callout that answers an action is heard once, with its tone',
      [focus('button|Save'), press('Enter', LIVE)],
      { hear: ['Success'], once: 'Invitation sent', page: '/fixture.html?case=written-callout' }
    ),
    announcement(
      'rendering the page around it again says nothing',
      [focus('button|Render again'), press('Enter', LIVE)],
      { never: ['Invitation sent'], page: '/fixture.html?case=written-callout' }
    ),
  ],
  'number-input': [
    operation('Tab reads each field by name, with its value, and no step button', [tour()], {
      stops: [
        ['Seats', say.spinbutton, '4', 'From 1 to 12'],
        ['Budget', say.spinbutton, BUDGET],
        ['Weight', say.spinbutton],
        ['Quantity', say.spinbutton, say.invalid, say.required, 'Enter how many you need'],
      ],
      never: [say.percentage],
    }),
    operation('Arrow Up says the new number', [focus('input|Seats'), press('ArrowUp')], {
      dom: `document.activeElement.value === '5'`,
      hear: ['5'],
      never: [say.percentage],
    }),
    announcement(
      'a text that is no number is announced when the field is left',
      [focus('input|Seats'), type('1,5'), press('Tab', LIVE)],
      { hear: ['Enter a number'] }
    ),
  ],
  'otp-input': [
    operation('Tab reads each code field by its label', [tour()], {
      stops: [
        ['Verification code', say.edit, 'Enter the six digits'],
        ['PIN', say.edit],
        ['Invitation code', say.edit, say.required],
      ],
    }),
    operation('digits typed are kept in the one field', [focus('input|PIN'), type('4821')], {
      dom: `document.activeElement.value === '4821'`,
      hear: ['1'],
    }),
    operation('Backspace deletes the last digit', [press('Backspace')], {
      dom: `document.activeElement.value === '482'`,
      hear: ['1'],
    }),
    announcement(
      'a wrong code is announced as an error',
      [focus('input|Sign-in code'), type('111111'), focus('button|Verify'), press('Enter', LIVE)],
      { hear: ['That code is not right'] }
    ),
    operation('the field then reads as invalid with its error', [focus('input|Sign-in code')], {
      hear: ['Sign-in code', say.invalid, 'That code is not right'],
    }),
    // Comparisons: how the reader treats controls that are not ours. They decide nothing by themselves.
    operation(
      'for comparison, a plain invalid field with a description',
      [focus('input|Reference field')],
      { comparison: true, page: '/fixture.html?case=reference-states' }
    ),
  ],
  input: [
    operation('Tab reads each field with label, type, hint and state', [tour(24)], {
      stops: [
        ['Full name', say.edit, 'As it appears on your account'],
        ['Email', say.edit, say.invalid, 'Enter an email address with a domain'],
        ['Display name', say.edit, 'Up to 12 characters', 'Maya'],
        ['Team name', say.edit, say.required],
        ['Filter', say.edit],
        ['Password', say.edit, say.password],
      ],
    }),
    operation(
      'the reveal button is announced and pressed',
      [focus('button|Show'), press('Enter')],
      {
        dom: activeIs('Hide'),
      }
    ),
    reading('a disabled field is read as unavailable', [read(70)], {
      lines: [['Workspace', say.edit, say.disabled]],
    }),
    operation(
      'for comparison, Tab to a plain field whose value a script set',
      [focus('button|Reference command dialog'), press('Tab')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
    operation(
      'for comparison, Tab to a plain password field',
      [focus('select|Reference topic'), press('Tab')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
  ],
  item: [
    reading('title, description and actions are read in order', [read()], {
      lines: [
        ['Maya Okafor'],
        ['Owns the release checklist'],
        ['Edit', say.button],
        ['Annual calibration summary for the northern facility', h4],
        ['Weekly reconciliation of the regional accounts', h4],
        ['Sent to the finance team every Friday'],
        ['Open the report', say.link],
      ],
    }),
    operation('Tab reaches the actions', [tour()], {
      stops: [
        ['Edit', say.button],
        ['Open', say.button],
        ['Open the report', say.link],
      ],
    }),
  ],
  menu: [
    operation('the button says it opens a menu', [focus('button|Document actions')], {
      hear: ['Document actions', say.button, say.menu],
    }),
    overlay('Enter opens the menu on the first item, in its group', [press('Enter')], {
      dom: activeIs('Rename'),
      hear: ['Rename', 'Edit'],
    }),
    overlay('Arrow Down reads the next item', [press('ArrowDown')], { hear: ['Duplicate'] }),
    overlay('a letter moves to the item that starts with it', [press('e')], {
      dom: activeIs('Export'),
      hear: ['Export', say.hasMenu],
    }),
    overlay('Arrow Right opens the submenu', [press('ArrowRight')], {
      dom: activeIs('PDF'),
      hear: ['PDF'],
    }),
    overlay('Arrow Left closes it', [press('ArrowLeft')], {
      dom: activeIs('Export'),
      hear: ['Export'],
    }),
    overlay('End reads the disabled item as unavailable', [press('End')], {
      hear: ['Archive (needs owner access)', say.disabled],
    }),
    overlay('Escape returns to the button', [escape()], {
      dom: activeIs('Document actions'),
      hear: ['Document actions', say.button],
    }),
    overlay('a radio item reads its state', [focus('button|Sort by'), press('Enter')], {
      dom: activeIs('Name'),
      hear: ['Name', say.checked],
    }),
    overlay(
      'another radio item, once chosen, reads as checked',
      [press('ArrowDown'), press('Space'), press('ArrowUp'), press('ArrowDown')],
      {
        dom: stateIs('aria-checked', 'true'),
        hear: [say.checked],
      }
    ),
    overlay(
      'for comparison, a plain submenu',
      [focus('button|Reference owner'), press('ArrowRight')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
  ],
  menubar: [
    operation('focus reads the menubar and its item', [focus('[data-menubar-item]|File')], {
      hear: ['Document', say.menubar, 'File'],
      unsaid: MENUBAR_NAME,
    }),
    operation('Arrow Right moves to the next item', [press('ArrowRight')], {
      dom: activeIs('Edit'),
      hear: ['Edit'],
    }),
    overlay('Arrow Down opens its menu', [press('ArrowDown')], {
      dom: activeIs('Undo'),
      hear: ['Undo'],
    }),
    overlay('Arrow Left opens the previous menu', [press('ArrowLeft')], {
      dom: activeIs('New document'),
      hear: ['New document'],
    }),
    overlay('Arrow Right on a submenu item opens it', [press('ArrowDown'), press('ArrowRight')], {
      dom: activeIs('Budget.csv'),
      hear: ['Budget csv'],
    }),
    overlay('Escape closes one layer at a time', [escape(), escape()], {
      dom: activeIs('File'),
      hear: ['File'],
    }),
    operation('for comparison, a plain menubar', [focus('[role=menuitem]|Reference item')], {
      comparison: true,
      page: '/fixture.html?case=reference-popup',
    }),
  ],
  'nested-layers': [
    overlay('the dialog is announced', [focus('button|Move task'), press('Enter')], {
      dom: `document.activeElement.closest('dialog') !== null`,
      hear: ['Move task', say.dialog],
    }),
    overlay(
      'the list inside the dialog reads its options',
      [focus('dialog sb-select-trigger'), press('Enter')],
      { hear: ['Inbox'] }
    ),
    overlay('Escape closes only the list', [escape()], {
      dom: `document.activeElement.localName === 'sb-select-trigger' && document.querySelector('dialog[open]') !== null`,
    }),
    overlay(
      'the menu inside the dialog reads its items',
      [focus('dialog button|More actions'), press('Enter')],
      {
        dom: activeIs('Duplicate'),
        hear: ['Duplicate'],
      }
    ),
    overlay('Escape closes only the menu, then the dialog', [escape(), escape()], {
      dom: activeIs('Move task'),
      hear: ['Move task', say.button],
    }),
    overlay(
      'a dialog opened from a menu item is announced',
      [focus('button|Document'), press('Enter'), press('Enter')],
      {
        dom: `document.querySelector('dialog[open]') !== null`,
        hear: ['Rename document', say.dialog],
      }
    ),
    overlay('closing it returns to the menu button', [escape()], {
      dom: activeIs('Document'),
      hear: ['Document', say.button],
    }),
    overlay(
      'for comparison, a plain dialog on a control whose value changes',
      [focus('button|Reference value dialog'), press('Enter')],
      { comparison: true, page: '/fixture.html?case=reference-interruptions' }
    ),
  ],
  pagination: [
    operation('Tab reads the pages, and which one is current', [tour(14)], {
      stops: [
        ['1', say.button, say.currentPage],
        ['2', say.button],
        ['Next', say.button],
      ],
    }),
    operation(
      'a page chosen with Enter reads as current',
      [focus('nav button|Page 2'), press('Enter'), ...reread],
      {
        dom: stateIs('aria-current', 'page'),
        hear: [say.currentPage],
      }
    ),
    operation(
      'the element says the page it goes to is current',
      [focus('sb-pagination button|Page 7'), press('Enter'), ...reread],
      { dom: stateIs('aria-current', 'page'), hear: [say.currentPage] }
    ),
    announcement(
      'the page chosen is announced',
      [focus('sb-pagination button|Next page'), press('Enter', LIVE)],
      { fresh: true, hear: ['Page 7 of 12'] }
    ),
    // Comparisons: how the reader treats controls that are not ours. They decide nothing by themselves.
    operation(
      'for comparison, plain aria-current',
      [focus('button|Reference page'), press('Enter')],
      { comparison: true, page: '/fixture.html?case=reference-states' }
    ),
  ],
  'reorder-list': [
    reading('the list is read with its items and their handles', [read()], {
      lines: [['Write the text'], ['Reorder Write the text', say.button]],
    }),
    operation('the handle says which item it moves, and that it has a menu', [tour()], {
      stops: [
        ['Reorder Write the text', say.button, say.menu],
        ['Reorder Draw the pictures', say.button],
      ],
    }),
    announcement(
      'Alt with an arrow says where the item is now',
      [focus('button|Reorder Write the text'), press('Alt+ArrowDown', LIVE)],
      { hear: ['Write the text, moved to position 2 of 4'] }
    ),
    overlay('Enter opens the menu of the item', [press('Enter')], {
      hear: ['Reorder Write the text', 'Move up'],
    }),
    overlay('Escape returns to the handle', [escape()], {
      hear: ['Reorder Write the text', say.button],
    }),
    announcement(
      'a choice of the menu is announced',
      [press('Enter'), press('ArrowDown'), press('Enter', LIVE)],
      { hear: ['Write the text, moved to position 3 of 4'] }
    ),
  ],
  popover: [
    operation('the button says it is collapsed', [focus('button|Share')], {
      hear: ['Share', say.button, say.collapsed],
    }),
    overlay('Enter opens a named dialog and moves to its first control', [press('Enter')], {
      dom: activeIs('Copy link'),
      hear: ['Share this document', say.dialog, 'Copy link'],
    }),
    overlay('Escape returns to the button', [escape()], {
      dom: activeIs('Share'),
      hear: ['Share', say.button, say.collapsed],
    }),
    overlay(
      'a popover with only text says that it opened',
      [focus('button|Due date'), press('Enter')],
      {
        dom: `document.querySelector('[role=dialog]:popover-open') !== null || window.__sr.active()?.states['aria-expanded'] === 'true'`,
        hear: [say.popup],
      }
    ),
    overlay(
      'close() from a button in the popover returns to the button that opens it',
      [focus('button|Share'), press('Enter'), press('Tab'), press('Enter', LIVE)],
      {
        dom: `${activeIs('Share')} && window.__sr.active()?.states['aria-expanded'] === 'false'`,
        hear: ['Share', say.button, say.collapsed],
        page: '/fixture.html?case=popover-close',
        fresh: true,
      }
    ),
    operation(
      'for comparison, a plain popup that closes',
      [focus('button|Reference popup'), press('Enter'), escape()],
      { comparison: true, page: '/fixture.html?case=reference-popup' }
    ),
  ],
  progress: [
    reading('each bar is read with its name and value', [read()], {
      lines: [
        ['Upload, 25 percent', say.progress],
        ['Reviewed, 3 of 8 files', say.progress],
        ['Syncing', say.progress],
        ['Upload failed, 60 percent', say.progress],
      ],
    }),
  ],
  'radio-card': [
    operation('Tab enters the group on the selected card', [focus('sb-radio|Ask me')], {
      hear: ['Sync conflict', 'Ask me', say.radio, say.checked],
    }),
    operation('Arrow Down selects the next card', [press('ArrowDown')], {
      dom: `window.__sr.active()?.states['aria-checked'] === 'true' && ${activeIs('Keep my local copy')}`,
      hear: ['Keep my local copy', say.radio, say.checked],
    }),
    operation(
      'a group with nothing selected reads the card as not checked',
      [focus('sb-radio|Standard delivery')],
      {
        hear: ['Delivery', 'Standard delivery', say.radio],
      }
    ),
    operation('Space selects the focused card', [press('Space')], {
      dom: stateIs('aria-checked', 'true'),
      hear: [say.checked],
    }),
    operation('Tab enters the written radios on the chosen card', [focus('input|Monthly')], {
      hear: ['Plan', 'Monthly', say.radio, say.checked],
    }),
    operation('Arrow Down chooses the next written radio', [press('ArrowDown')], {
      dom: `document.activeElement.value === 'quarterly' && document.activeElement.checked`,
      hear: ['Quarterly', say.radio, say.checked],
    }),
    reading('a disabled card is read as unavailable', [read()], {
      lines: [
        ['Merge fields', say.radio, say.disabled],
        ['Lifetime', say.radio, say.disabled],
      ],
    }),
  ],
  'reject-notice': [
    reading('each refused change is read with its actions', [read()], {
      lines: [
        ['Marking Write the docs done was not saved'],
        ['Book the venue', 'the server did not answer'],
      ],
    }),
    operation('Tab reads each button with the change it belongs to', [tour()], {
      stops: [
        ['Retry', say.button, 'Write the docs'],
        ['Discard', say.button, 'Write the docs'],
      ],
    }),
    announcement(
      'a new refused change is announced',
      [focus('button|Add a refused change'), press('Enter', LIVE)],
      { hear: ['not saved'] }
    ),
    operation('discarding moves focus to a neighbour', [focus('button|Discard'), press('Enter')], {
      dom: `document.activeElement !== document.body`,
    }),
    operation(
      'discarding in the element keeps focus on the page',
      [focus('sb-reject-notice button|Discard'), press('Enter')],
      { dom: `document.activeElement !== document.body` }
    ),
  ],
  resizable: [
    operation(
      'the separator reads its name and value',
      [focus('[role=separator]|Folders and messages')],
      {
        hear: ['Folders and messages', say.separator, '30'],
      }
    ),
    operation('Arrow Right says the new value', [focusMode(), press('ArrowRight')], {
      dom: stateIs('aria-valuenow', '35'),
      hear: ['35'],
    }),
    operation('Home and End say the limits', [press('Home'), press('End')], {
      dom: stateIs('aria-valuenow', '70'),
      hear: ['70'],
      unsaid: END_KEY,
    }),
    operation('Tab reaches the step buttons by name', [tour()], {
      stops: [
        ['Narrow the folders', say.button],
        ['Lengthen the editor', say.button],
      ],
    }),
  ],
  'segmented-control': [
    operation('focus reads one named toolbar and the pressed segment', [focus('sb-toggle|Week')], {
      hear: ['Time range', say.toolbar, 'Week', say.pressed],
      unsaid: TOOLBAR_NAME,
    }),
    operation('Arrow Right moves without pressing', [press('ArrowRight')], {
      dom: activeIs('Month'),
      hear: ['Month', say.notPressed],
    }),
    operation(
      'Enter presses the segment, which then reads as pressed',
      [press('Enter'), press('ArrowLeft'), press('ArrowRight')],
      {
        dom: stateIs('aria-pressed', 'true'),
        hear: [say.pressed],
      }
    ),
    operation(
      'Space presses a second segment, which then reads as pressed',
      [focus('sb-toggle|Italic'), press('Space'), press('ArrowRight'), press('ArrowLeft')],
      {
        dom: stateIs('aria-pressed', 'true'),
        hear: [say.pressed],
      }
    ),
    operation('a nested group is not a second toolbar', [focus('sb-toggle|Light')], {
      hear: ['Weight', 'Light'],
      never: ['Weight toolbar', 'Weight tool bar'],
      page: '/fixture.html?case=toggle-group',
    }),
    operation('focus reads a written checkbox with its group', [focus('input|Email')], {
      hear: ['Channels', 'Email', say.checkbox, say.checked],
    }),
    operation('Space checks a written checkbox', [focus('input|Chat'), press('Space')], {
      dom: `document.activeElement.value === 'chat' && document.activeElement.checked`,
      hear: [say.checked],
    }),
    operation('focus reads the chosen written radio with its group', [focus('input|Comfortable')], {
      hear: ['Density', 'Comfortable', say.radio, say.checked],
    }),
    operation('Arrow Right chooses the next written radio', [press('ArrowRight')], {
      dom: `document.activeElement.value === 'compact' && document.activeElement.checked`,
      hear: ['Compact', say.radio, say.checked],
    }),
    reading('a disabled written checkbox is read as unavailable', [read()], {
      lines: [['Phone', say.checkbox, say.disabled]],
    }),
    // Comparisons: how the reader treats controls that are not ours. They decide nothing by themselves.
    operation(
      'for comparison, a plain toggle button',
      [focus('button|Reference toggle'), press('Enter')],
      { comparison: true, page: '/fixture.html?case=reference-states' }
    ),
    operation('for comparison, a plain toolbar', [focus('button|Reference tool')], {
      comparison: true,
      page: '/fixture.html?case=reference-states',
    }),
  ],
  select: [
    operation('focus reads the label, role and value', [focus('sb-select-trigger|Country')], {
      hear: ['Country', say.combobox, 'France'],
    }),
    overlay('Enter opens the list on the selected option', [press('Enter')], {
      dom: `document.activeElement.getAttribute('aria-expanded') === 'true'`,
      hear: ['France', say.selectedOption],
    }),
    overlay('Arrow Down reads the next option', [press('ArrowDown')], { hear: ['Italy'] }),
    overlay('typing moves to the option that starts with the letters', [press('p')], {
      hear: ['Portugal'],
    }),
    overlay('Enter chooses it and closes the list', [press('Enter')], {
      dom: `document.activeElement.getAttribute('aria-expanded') !== 'true' && document.querySelector('.gallery-demo').textContent.includes('Current value: pt')`,
    }),
    operation('the trigger then reads the chosen value', reread, { hear: ['Portugal'] }),
    overlay(
      'a multiple list says when an option is selected',
      [focus('sb-select-trigger|Topics'), press('Enter'), press('Home'), press('Enter')],
      {
        hear: [say.selected],
      }
    ),
    overlay('Escape closes it', [escape()], {
      dom: `document.activeElement.getAttribute('aria-expanded') !== 'true'`,
    }),
    operation('focus reads a written select', [focus('select|City')], {
      hear: ['City', say.combobox, 'Choose a city'],
    }),
    operation(
      'a letter chooses an option of a written select, which then reads it',
      [press('b'), ...reread],
      { dom: `document.activeElement.value === 'bgo'`, hear: ['Bergen'] }
    ),
    reading('a disabled select is read as unavailable', [read()], {
      lines: [['Plan', say.combobox, say.disabled]],
    }),
    // No expectation: these show how the reader treats controls that are not ours, for comparison.
    operation('for comparison, a letter in a plain select', [focus('select'), press('b')], {
      comparison: true,
      page: '/fixture.html?case=reference-select',
    }),
    overlay(
      'for comparison, a listbox written straight from the ARIA pattern',
      [
        focus('[role=listbox]|Reference topics'),
        press('ArrowDown'),
        press('ArrowDown'),
        press('Space'),
      ],
      { comparison: true, page: '/fixture.html?case=reference-listbox' }
    ),
  ],
  skeleton: [
    reading('placeholders are silent between the headings', [read()], {
      lines: [
        ['Text', h3],
        ['Block', h3],
        ['Circle', h3],
      ],
    }),
  ],
  slider: [
    operation(
      'focus reads the label, role and value',
      [focus('[role=slider], input[type=range]|Volume')],
      {
        hear: ['Volume', say.slider, '40'],
      }
    ),
    operation('Arrow Right says the new value', [press('ArrowRight')], { hear: ['41'] }),
    operation('Page Up takes the large step', [press('PageUp')], { hear: ['51'] }),
    operation('End says the maximum', [press('End')], {
      dom: stateIs('aria-valuenow', '100'),
      hear: ['100'],
      unsaid: END_KEY,
    }),
    operation('Tab reads each thumb of a range by its own name', [tour()], {
      stops: [
        ['Page size', say.slider, '25'],
        ['Zoom', say.slider, '30'],
        ['Price range', say.slider, '20'],
      ],
    }),
    reading('a disabled slider is read as unavailable', [read()], {
      lines: [['Brightness (locked)', say.slider, say.disabled]],
    }),
    operation('for comparison, a plain range input', [focus('input'), press('End')], {
      comparison: true,
      page: '/fixture.html?case=reference-load',
    }),
  ],
  sparkline: [
    reading('each line is an image named by its description', [read()], {
      lines: [
        ['Rising', h3],
        ['Queued changes sent per minute rose from 12 to 48', say.graphic],
        ['Not enough data to draw a line', say.graphic],
        ['Sign-ups rose from 3 to 12', say.graphic],
      ],
    }),
  ],
  spinner: [
    announcement('loading the page says the label', [['reload', { wait: 7000 }]], {
      hear: ['Loading messages'],
    }),
    announcement(
      'a spinner and a toast from one click are both heard',
      [focus('button|Save and reload'), press('Enter', { wait: 6000 })],
      { hear: ['Loading members', 'Changes saved'], page: '/fixture.html?case=spinner-and-toast' }
    ),
    reading('a spinner is read by its label', [read()], { lines: [['Medium spinner']] }),
    announcement(
      'for comparison, a plain status filled after loading',
      [['reload', { wait: 7000 }]],
      { comparison: true, page: '/fixture.html?case=reference-load' }
    ),
  ],
  switch: [
    operation('Tab reads each switch with its state', [tour()], {
      stops: [
        ['Off', say.switch, say.off],
        ['On', say.switch, say.on],
        ['Dark mode', say.switch, say.off],
      ],
    }),
    operation('Space turns it off', [focus('[role=switch]|Email notifications'), press('Space')], {
      dom: `document.querySelector('.gallery-demo').textContent.includes('Value: off')`,
      hear: [say.off],
    }),
    operation('Enter turns it on', [press('Enter')], {
      dom: `document.querySelector('.gallery-demo').textContent.includes('Value: on')`,
      hear: [say.on],
    }),
    reading('a disabled switch is read as unavailable', [read()], {
      lines: [['Disabled, on', say.switch, say.disabled]],
    }),
  ],
  'sync-status': [
    operation('the state buttons read as toggles', [tour()], {
      stops: [
        ['Make a change', say.button],
        ['Offline', say.button],
      ],
    }),
    announcement('going offline is announced', [focus('button|Offline'), press('Enter', LIVE)], {
      dom: stateIs('aria-pressed', 'true'),
      hear: ['offline'],
    }),
    announcement('coming back online is announced', [press('Enter', LIVE)], {
      dom: stateIs('aria-pressed', 'false'),
      hear: ['saved'],
    }),
  ],
  table: [
    operation('focus reads the grid name and the first row', [focus('[role=grid]')], {
      hear: ['Tasks', say.table, 'Draft report 1'],
    }),
    operation('Arrow Down reads the next row', [press('ArrowDown')], {
      hear: ['Review schedule 2'],
    }),
    operation(
      'Arrow Right reads a cell with its column header',
      [press('ArrowRight'), press('ArrowRight')],
      {
        hear: ['Daniel Reyes', 'Owner'],
        unsaid: COLUMN_NAME,
      }
    ),
    operation(
      'Arrow Up from the first row reads a header with its state and cue',
      [escape(), focus('[role=grid]'), press('ArrowUp')],
      { fresh: true, hear: ['Task', 'Activate to sort'] }
    ),
    operation('Enter sorts and says the new state', [press('Enter', LIVE)], {
      dom: `document.querySelector('[role=columnheader]').getAttribute('aria-sort') === 'ascending'`,
      hear: [say.sortedAscending],
      unsaid: SORT_CHANGE,
    }),
    operation(
      'a cell cut off by its column is read in full',
      [focus('[role=grid]'), press('ArrowRight')],
      { hear: ['northern facility, part 1'], page: '/fixture.html?case=table' }
    ),
    operation('a cell with a button is read by its text', [press('ArrowRight')], {
      hear: ['Archive row-0'],
      page: '/fixture.html?case=table',
    }),
    operation('Enter goes to the button in the cell', [press('Enter')], {
      dom: `document.activeElement.localName === 'button'`,
      hear: ['Archive row-0', say.button],
      page: '/fixture.html?case=table',
    }),
    operation('Escape returns to the cell', [escape()], {
      dom: `document.activeElement.getAttribute('role') === 'grid'`,
      hear: ['Archive row-0'],
      page: '/fixture.html?case=table',
    }),
    operation(
      'the element reads its name and rows',
      [focus('sb-table[role=grid], sb-table [role=grid]'), press('ArrowDown')],
      { dom: `document.activeElement.closest('sb-table') !== null`, hear: ['Review schedule 2'] }
    ),
    // Comparisons: how the reader treats controls that are not ours. They decide nothing by themselves.
    operation(
      'for comparison, a plain sortable header',
      [focus('button|Reference column'), press('Enter')],
      { comparison: true, page: '/fixture.html?case=reference-states' }
    ),
    operation(
      'for comparison, a plain grid',
      [focus('[role=grid]|Reference grid'), press('ArrowDown'), press('ArrowRight')],
      { comparison: true, page: '/fixture.html?case=reference-grid' }
    ),
  ],
  tabs: [
    operation('focus reads the strip, the tab and its state', [focus('[role=tab]|Overview')], {
      hear: ['Project sections', 'Overview', say.tab, say.selected],
    }),
    operation('Arrow Right selects the next tab', [press('ArrowRight')], {
      dom: `${activeIs('Activity')} && window.__sr.active()?.states['aria-selected'] === 'true'`,
      hear: ['Activity', say.tab, say.selected],
    }),
    operation('End skips the disabled tab', [press('End')], {
      dom: activeIs('Members'),
      hear: ['Members', say.tab],
    }),
    operation('Tab moves to the panel, named by its tab', [press('Tab')], {
      dom: `document.activeElement.getAttribute('role') === 'tabpanel'`,
      hear: ['Members'],
    }),
  ],
  textarea: [
    operation('Tab reads each field with label, hint and state', [tour()], {
      stops: [
        ['Description', say.edit, 'Plain text'],
        ['Release notes', say.edit, say.required],
        ['Feedback', say.edit, say.invalid, 'Write at least 10 characters'],
        ['Comment', say.edit],
      ],
    }),
    reading('a disabled field is read as unavailable', [read()], {
      lines: [['Audit log', say.edit, say.disabled]],
    }),
    operation(
      'for comparison, a plain invalid field described by an alert',
      [focus('input|Reference alert field')],
      { comparison: true, page: '/fixture.html?case=reference-states' }
    ),
  ],
  toast: [
    announcement(
      'a success toast is heard once',
      [focus('button|Show success'), press('Enter', LIVE)],
      {
        once: 'Changes saved',
      }
    ),
    announcement(
      'an error toast is heard once',
      [focus('button|Show error'), press('Enter', LIVE)],
      {
        fresh: true,
        once: 'Could not save changes',
      }
    ),
    announcement(
      'an action toast says its action',
      [focus('button|Archive message'), press('Enter', LIVE)],
      {
        fresh: true,
        hear: ['Undo'],
        once: 'Message archived',
      }
    ),
    operation('F6 moves to the toast button', [press('F6')], {
      dom: activeIs('Undo'),
      hear: ['Undo', say.button],
    }),
    operation('F6 again returns to the page', [press('F6')], {
      dom: activeIs('Archive message'),
      hear: ['Archive message', say.button],
    }),
    announcement(
      'a persistent error is heard once',
      [focus('button|Show persistent error'), press('Enter', LIVE)],
      { fresh: true, once: 'Sync stopped' }
    ),
    announcement(
      'a toast with its timer off is heard once',
      [focus('button|Store draft'), press('Enter', { wait: 8000 })],
      { once: 'Draft stored', page: '/fixture.html?case=toast-off' }
    ),
    announcement(
      'a toast raised in an open dialog is heard once',
      [
        focus('button|Edit member'),
        press('Enter'),
        focus('dialog button|Apply'),
        press('Enter', LIVE),
      ],
      { once: 'Could not apply the change', page: '/fixture.html?case=toast-in-dialog' }
    ),
    operation('F6 reaches the toast from the dialog', [press('F6')], {
      dom: activeIs('Dismiss'),
      hear: ['Dismiss', say.button],
      page: '/fixture.html?case=toast-in-dialog',
    }),
    announcement(
      'for comparison, a plain region with role alert and aria-live',
      [focus('button|Role and live'), press('Enter', LIVE)],
      { comparison: true, page: '/fixture.html?case=reference-alerts' }
    ),
    announcement(
      'for comparison, a plain region with role alert only',
      [focus('button|Role only'), press('Enter', LIVE)],
      { comparison: true, page: '/fixture.html?case=reference-alerts' }
    ),
    announcement(
      'for comparison, a plain region with aria-live only',
      [focus('button|Live only'), press('Enter', LIVE)],
      { comparison: true, page: '/fixture.html?case=reference-alerts' }
    ),
  ],
  tooltip: [
    operation('Tab reads each trigger with its description', [tour()], {
      stops: [
        ['Save draft', say.button, 'Keyboard shortcut Ctrl+S'],
        ['Download report', say.button, 'Downloads a CSV file'],
        ['Account', say.button, 'Signed in as'],
      ],
    }),
    overlay('focus shows the tooltip', [focus('button|Add item')], {
      dom: `[...document.querySelectorAll('[data-tooltip-content]')].some((el) => el.checkVisibility())`,
      hear: ['Add item', 'Adds an item at the end of the list'],
    }),
    overlay('Escape hides it and focus stays', [escape()], {
      dom: `${activeIs('Add item')} && ![...document.querySelectorAll('[data-tooltip-content]')].some((el) => el.checkVisibility())`,
    }),
  ],
  'virtual-list': [
    operation('focus reads the grid name and the first row', [focus('[role=grid]')], {
      hear: ['Tasks', say.table, 'Draft report 1'],
    }),
    operation('Arrow Down reads the next row', [press('ArrowDown')], {
      hear: ['Review schedule 2'],
    }),
    operation('Page Down still reads the right row', [press('PageDown')], {
      dom: `document.activeElement.getAttribute('role') === 'grid'`,
      hear: [say.row],
    }),
    operation(
      'Arrow Right reads a cell with its column header',
      [press('Home'), press('ArrowRight'), press('ArrowRight')],
      {
        hear: ['Maya Okafor', 'Owner'],
        unsaid: COLUMN_NAME,
      }
    ),
    operation('Enter edits an editable cell', [press('ArrowRight'), press('Enter')], {
      dom: `document.activeElement.localName === 'select'`,
      hear: [say.combobox],
    }),
    operation('Escape returns to the cell', [escape()], {
      dom: `document.activeElement.getAttribute('role') === 'grid'`,
      hear: ['Open'],
    }),
    operation(
      'the element reads its name and rows',
      [focus('sb-virtual-list[role=grid], sb-virtual-list [role=grid]'), press('ArrowDown')],
      {
        dom: `document.activeElement.closest('sb-virtual-list') !== null`,
        hear: ['Review schedule 2'],
      }
    ),
    operation(
      'for comparison, a plain grid that moves by row',
      [focus('[role=grid]|Reference rows'), press('ArrowDown')],
      { comparison: true, page: '/fixture.html?case=reference-rows' }
    ),
  ],
};

/** The select-all chord of the platform the scenarios run on. */
function selectAll() {
  return process.platform === 'darwin' ? 'Command+a' : 'Control+a';
}
