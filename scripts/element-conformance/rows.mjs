// What each element of page.html must be, one row per tag and form. `check:component-contract` fails
// for a published element without a row.
//
//   tag, form    the element, and `attributes` or `authored`
//   at           the section, where a part sits in the section of its Root
//   roles        `[role, accessible name]` pairs, each found once in the section. `{ hidden: true }`
//                for what a closed popup holds; no name where the role takes none
//   text         what the element shows, where no role says it
//   decorative   hidden from assistive technology
//   entries      what the section's form submits, `name: [values]`; nothing when left out
//   anywhere     the element leaves its section, so its roles are looked for in the whole page

const hidden = { hidden: true };
const inAccordion = 'sb-accordion:attributes';
const inSelect = 'sb-select:attributes';

/** The row of an element in its attribute form. */
const row = (tag, expected) => ({ tag, form: 'attributes', ...expected });
/** The row of an element around a native control of the author's. */
const authored = (tag, expected) => ({ tag, form: 'authored', ...expected });

export const ROWS = [
  row('sb-accordion', { roles: [['button', 'Shipping']] }),
  row('sb-accordion-item', { at: inAccordion, text: 'Ships in two days.' }),
  row('sb-accordion-trigger', { at: inAccordion, roles: [['button', 'Shipping']] }),
  row('sb-accordion-panel', { at: inAccordion, roles: [['region', 'Shipping']] }),
  row('sb-app-shell', {
    roles: [
      ['navigation', 'Pages'],
      ['region', 'Overview'],
    ],
  }),
  row('sb-avatar', { roles: [['img', 'Ada Lovelace']] }),
  authored('sb-avatar', { roles: [['img', 'Ada Lovelace']] }),
  row('sb-badge', { roles: [['img', '3 unread']] }),
  row('sb-breadcrumb', {
    roles: [
      ['navigation', 'Path'],
      ['link', 'Home'],
    ],
    text: 'Reports',
  }),
  authored('sb-breadcrumb', {
    roles: [
      ['navigation', 'Trail'],
      ['link', 'Home'],
    ],
    text: 'Reports',
  }),
  row('sb-button', { roles: [['button', 'Save']] }),
  authored('sb-button', { roles: [['button', 'Publish']] }),
  row('sb-card', { text: 'Plan details' }),
  row('sb-callout', { roles: [['button', 'Dismiss']], text: 'Invite someone.' }),
  authored('sb-callout', {
    roles: [
      ['button', 'Dismiss'],
      ['heading', 'Offline'],
    ],
    text: 'Invite someone.',
  }),
  row('sb-checkbox', { roles: [['checkbox', 'Accept terms']], entries: { terms: ['on'] } }),
  authored('sb-checkbox', { roles: [['checkbox', 'Newsletter']], entries: { news: ['weekly'] } }),
  row('sb-checkbox-group', {
    roles: [
      ['group', 'Toppings'],
      ['checkbox', 'Basil'],
    ],
    entries: { topping: ['basil'] },
  }),
  row('sb-combobox', { roles: [['combobox', 'Country']], entries: { country: ['fr'] } }),
  row('sb-command', {
    roles: [
      ['combobox', 'Commands'],
      ['gridcell', 'Open file'],
    ],
  }),
  row('sb-context-menu', {
    roles: [
      ['button', 'Files'],
      ['menu', 'File actions', hidden],
      ['menuitem', 'Rename', hidden],
    ],
  }),
  row('sb-conflict-notice', {
    roles: [
      ['list', 'Changes in conflict'],
      ['button', 'Keep mine'],
    ],
  }),
  row('sb-data-list', { roles: [['term'], ['definition']], text: 'Ada' }),
  row('sb-date-picker', {
    roles: [['button', 'Due date Mar 14, 2026']],
    entries: { due: ['2026-03-14'] },
  }),
  row('sb-declarative-form', {
    roles: [
      ['textbox', 'Display name'],
      ['button', 'Save profile'],
    ],
    entries: { displayName: ['Ada'] },
  }),
  row('sb-empty-state', { roles: [['heading', 'No members']], text: 'Invite someone.' }),
  authored('sb-empty-state', { roles: [['heading', 'No members']], text: 'Invite someone.' }),
  row('sb-error-state', {
    roles: [['alert'], ['button', 'Retry']],
    text: 'Could not load.',
  }),
  authored('sb-error-state', { roles: [['alert'], ['link', 'Retry']], text: 'Could not load.' }),
  // Files cannot come from markup, so there is no entry. An authored input submits an empty file.
  row('sb-file-input', { roles: [['button', 'Attachments']] }),
  authored('sb-file-input', {
    // The input refers to the label around it. The engines leave the input itself out of that name, and
    // Playwright adds what it says of the button.
    roles: [['button', /^Photo(?: Choose File)?$/]],
    entries: { photo: [{}] },
  }),
  row('sb-input', { roles: [['textbox', 'Email']], entries: { email: ['ada@example.com'] } }),
  authored('sb-input', {
    roles: [['textbox', 'Work email']],
    entries: { work: ['ada@example.org'] },
  }),
  row('sb-otp-input', { roles: [['textbox', 'Code']], entries: { code: ['123456'] } }),
  row('sb-item', { text: 'Quarterly report' }),
  authored('sb-item', { text: 'Quarterly report' }),
  row('sb-menu', {
    roles: [
      ['button', 'Actions'],
      ['menu', 'Actions', hidden],
      ['menuitem', 'Archive', hidden],
    ],
  }),
  row('sb-menubar', {
    roles: [
      ['menubar', 'Application'],
      ['menuitem', 'Edit'],
      ['menuitem', 'Undo', hidden],
    ],
  }),
  row('sb-number-input', {
    roles: [
      ['spinbutton', 'Weight'],
      ['button', 'Decrease Weight'],
      ['button', 'Increase Weight'],
    ],
    entries: { weight: ['1234.5'] },
  }),
  row('sb-dialog', {
    roles: [
      ['dialog', 'Delete project'],
      ['button', 'Close dialog'],
    ],
    text: 'The project and its files are removed.',
  }),
  row('sb-pagination', {
    roles: [
      ['navigation', 'Results pages'],
      ['button', 'Page 2'],
    ],
  }),
  authored('sb-pagination', {
    roles: [
      ['navigation', 'Archive pages'],
      ['link', '2'],
      ['link', 'Next'],
    ],
  }),
  row('sb-popover', {
    roles: [
      ['button', 'Share'],
      ['dialog', 'Share options', hidden],
    ],
  }),
  row('sb-progress', { roles: [['progressbar', 'Upload']] }),
  row('sb-radio-group', { roles: [['radiogroup', 'Plan']], entries: { plan: ['pro'] } }),
  row('sb-radio', { at: 'sb-radio-group:attributes', roles: [['radio', 'Pro']] }),
  row('sb-reject-notice', {
    roles: [
      ['list', 'Changes not saved'],
      ['button', 'Retry'],
    ],
  }),
  row('sb-reorder-list', {
    roles: [
      ['list', 'Steps'],
      ['button', 'Reorder Write the text'],
    ],
  }),
  row('sb-resizable', { roles: [['separator', 'Folders width']] }),
  row('sb-select', { roles: [['combobox', 'City']], entries: { city: ['oslo'] } }),
  row('sb-select-trigger', { at: inSelect, roles: [['combobox', 'City']] }),
  row('sb-select-content', { at: inSelect, roles: [['listbox', 'Cities', hidden]] }),
  row('sb-select-item', { at: inSelect, roles: [['option', 'Oslo', hidden]] }),
  row('sb-side-nav', {
    roles: [['list'], ['link', 'Invoices']],
  }),
  row('sb-skeleton', { decorative: true }),
  row('sb-slider', { roles: [['slider', 'Volume']], entries: { volume: ['30'] } }),
  authored('sb-slider', { roles: [['slider', 'Brightness']], entries: { brightness: ['70'] } }),
  row('sb-sparkline', { roles: [['img', 'Visits']] }),
  row('sb-spinner', { roles: [['status']], text: 'Loading files' }),
  row('sb-switch', { roles: [['switch', 'Notifications']], entries: { notify: ['on'] } }),
  authored('sb-switch', { roles: [['switch', 'Sync']], entries: { sync: ['on'] } }),
  row('sb-sync-status', { text: 'Saving 2 changes.' }),
  row('sb-table', {
    roles: [
      ['grid', 'Tasks'],
      ['gridcell', 'Write the report'],
    ],
  }),
  row('sb-tabs', {
    roles: [
      ['tablist', 'Views'],
      ['tab', 'Files'],
    ],
  }),
  row('sb-textarea', { roles: [['textbox', 'Notes']], entries: { notes: ['First draft'] } }),
  authored('sb-textarea', { roles: [['textbox', 'Feedback']], entries: { feedback: ['Good'] } }),
  // An open modal dialog takes the toasts in, so that they stay reachable: here the overlay's.
  row('sb-toaster', { roles: [['region', 'Notifications']], anywhere: true }),
  row('sb-toggle', { roles: [['button', 'Pin']] }),
  authored('sb-toggle', { roles: [['checkbox', 'Pin']], entries: { pin: ['yes'] } }),
  row('sb-toggle-group', {
    roles: [
      ['toolbar', 'Text style'],
      ['button', 'Bold'],
    ],
  }),
  authored('sb-toggle-group', {
    roles: [
      ['group', 'Text style'],
      ['checkbox', 'Bold'],
      ['checkbox', 'Italic'],
    ],
    entries: { style: ['bold'] },
  }),
  row('sb-tooltip', {
    roles: [
      ['button', 'Delete'],
      ['tooltip', 'Cannot be undone', hidden],
    ],
  }),
  row('sb-virtual-list', {
    roles: [
      ['grid', 'Log'],
      ['checkbox', 'Select all rows'],
      ['checkbox', 'Select Write the report'],
      ['gridcell', 'Write the report'],
    ],
  }),
];
