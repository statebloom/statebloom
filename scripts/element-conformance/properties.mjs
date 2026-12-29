// The options of page.html that have no attribute (the "Properties only" column of ADR-0041), by
// section id. `check:component-contract` fails when one of these has an attribute.

const noop = () => {};

const grid = {
  columns: [{ cell: (row) => row.task, header: 'Task', key: 'task' }],
  rowId: (row) => row.task,
  rows: [{ task: 'Write the report' }],
};

export const PROPERTIES = {
  'sb-breadcrumb:attributes': { items: [{ href: '#home', label: 'Home' }, { label: 'Reports' }] },
  'sb-checkbox-group:attributes': {
    items: [
      { label: 'Basil', value: 'basil' },
      { label: 'Olive', value: 'olive' },
    ],
    value: ['basil'],
  },
  'sb-combobox:attributes': {
    options: [
      { label: 'France', value: 'fr' },
      { label: 'Norway', value: 'no' },
    ],
  },
  'sb-command:attributes': { items: [{ id: 'open', label: 'Open file' }] },
  'sb-conflict-notice:attributes': {
    conflicts: [
      { fields: [{ attempted: 'Mine', current: 'Theirs', field: 'Title' }], intentId: 'a' },
    ],
    keepMine: noop,
    store: { resolveConflict: noop },
  },
  'sb-data-list:attributes': { items: [{ term: 'Owner', values: ['Ada'] }] },
  'sb-declarative-form:attributes': {
    commit: noop,
    fields: [{ kind: 'input', label: 'Display name', name: 'displayName' }],
    initialValues: { displayName: 'Ada' },
    parse: (data) => ({ data, success: true }),
  },
  'sb-overlay:attributes': { body: 'The project and its files are removed.' },
  'sb-reject-notice:attributes': {
    reapply: noop,
    rejects: [{ intentId: 'a' }],
    store: { acknowledgeReject: noop },
  },
  'sb-sparkline:attributes': { data: [1, 3, 2] },
  'sb-table:attributes': grid,
  'sb-tabs:attributes': {
    tabs: [
      { content: 'Files', value: 'files' },
      { content: 'Mail', value: 'mail' },
    ],
  },
  'sb-virtual-list:attributes': { ...grid, rowLabel: (row) => row.task },
};
