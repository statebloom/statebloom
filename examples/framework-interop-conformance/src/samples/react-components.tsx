// The React samples of the component pages, one for each gallery section with a typed factory
// (site/scripts/gen-component-pages.mjs reads the marked blocks). samples.test.ts mounts them all.
// What a sample takes from the application is declared first, as stand-ins.
import type {} from '@statebloom/ui/jsx/react';
import type {} from '@statebloom/view/jsx/react';

/** What the samples told their application, in order. */
export const told: unknown[] = [];
const save = (value: unknown) => void told.push(value);
const open = () => {};
const close = () => {};
const retry = () => {};
const run = (id: string) => void told.push(id);
const reorder = (_: { readonly id: string; readonly to: number }) => {};
const saveOrder = async (_: { readonly id: string; readonly to: number }) => {};
const setAsking = (_: boolean) => {};
const setFiltering = (_: boolean) => {};
const setCode = (_: string) => {};
const setEmail = (_: string) => {};
const setFiles = (_: readonly File[]) => {};
const setSeats = (_: number | null) => {};
const setPage = (_: number) => {};
const setSection = (_: string) => {};

const member = { initials: 'MO', name: 'Maya Okafor', photo: undefined };
const project = { name: 'Riverside Tower' };
const report = { summary: 'Updated today', title: 'Weekly report' };
const task = { due: '2026-01-31', id: 't1', note: 'Call first', title: 'Order steel' };
const user = { city: 'osl', email: 'maya@example.com' };
const pending = 3;
const trail = [
  { href: '/', label: 'Home' },
  { href: '/riverside', label: 'Riverside Tower' },
];
const items = [{ label: 'Monthly', value: 'monthly' }];
const cities = [{ label: 'Oslo', value: 'osl' }];
const commands = [{ id: 'new', label: 'New project' }];
const details = [{ term: 'Status', values: ['Active'] }];
const fields = [{ kind: 'input', label: 'Title', name: 'title' }] as const;
const initialValues = { title: task.title };
const parse = (draft: unknown) => ({ data: draft, success: true as const });
const rejects: never[] = [];
const store = { acknowledgeReject: () => {} };
const reapply = () => {};
const conflicts: never[] = [];
const conflictStore = { clearConflict: () => {} };
const keepMine = () => {};
const series = [3, 5, 4, 8, 9];
const columns = [{ cell: (row: typeof task) => row.title, header: 'Task', key: 'title' }];
const tasks = [task];
const rowId = (row: typeof task) => row.id;
const sections = [{ content: 'Files', value: 'files' }];
const accepted = false;
const alerts = true;
const asking = false;
const email = user.email;
const filtering = false;
const online = true;
const page = 1;
const path = '/';
const percent = 30;
const section = 'files';
const volume = 40;
export const AppShell = () => (
  // docgen-example:start app-shell
  <sb-app-shell>
    <header>{project.name}</header>
    <nav aria-label="Main">
      <a href="/">Home</a>
    </nav>
    <main id="main" tabIndex={-1}>
      <h1>{task.title}</h1>
    </main>
  </sb-app-shell>
  // docgen-example:end app-shell
);

export const Avatar = () => (
  // docgen-example:start avatar
  <sb-avatar alt={member.name} initials={member.initials} src={member.photo} />
  // docgen-example:end avatar
);

export const Badge = () => (
  // docgen-example:start badge
  <sb-badge tone="info">{pending} pending</sb-badge>
  // docgen-example:end badge
);

export const Breadcrumb = () => (
  // docgen-example:start breadcrumb
  <sb-breadcrumb items={trail} onitem-activate={open} />
  // docgen-example:end breadcrumb
);

export const Button = () => (
  // docgen-example:start button
  <sb-button tone="info">
    <button onClick={save} type="button">
      Save
    </button>
  </sb-button>
  // docgen-example:end button
);

export const Callout = () => (
  // docgen-example:start callout
  <sb-callout
    dismissible
    heading="Your trial ends in 3 days"
    ondismiss={() => save('trial')}
    tone="warning"
  />
  // docgen-example:end callout
);

export const Card = () => (
  // docgen-example:start card
  <sb-card size="sm">
    <h3>{project.name}</h3>
  </sb-card>
  // docgen-example:end card
);

export const CheckboxGroup = () => (
  // docgen-example:start checkbox-group
  <sb-checkbox-group
    items={items}
    label="Plans"
    onchange={(event) => save(event.currentTarget.value)}
  />
  // docgen-example:end checkbox-group
);

export const Checkbox = () => (
  // docgen-example:start checkbox
  <sb-checkbox
    defaultChecked={accepted}
    label="I accept the terms"
    name="terms"
    onchange={(event) => save(event.currentTarget.checked)}
  />
  // docgen-example:end checkbox
);

export const Combobox = () => (
  // docgen-example:start combobox
  <sb-combobox
    defaultValue={user.city}
    label="City"
    onchange={(event) => save(event.currentTarget.value)}
    options={cities}
  />
  // docgen-example:end combobox
);

export const Command = () => (
  // docgen-example:start command
  <sb-command
    items={commands}
    label="Commands"
    onitem-activate={(event) => run(event.detail.item.id)}
  />
  // docgen-example:end command
);

export const DataList = () => (
  // docgen-example:start data-list
  <sb-data-list items={details} />
  // docgen-example:end data-list
);

export const DatePicker = () => (
  // docgen-example:start date-picker
  <sb-date-picker
    defaultValue={task.due}
    label="Due"
    name="due"
    onchange={(event) => save(event.currentTarget.value)}
  />
  // docgen-example:end date-picker
);

export const DeclarativeForm = () => (
  // docgen-example:start declarative-form
  <sb-declarative-form
    commit={save}
    fields={fields}
    initialValues={initialValues}
    onform-cancel={close}
    parse={parse}
    submit-label="Save"
  />
  // docgen-example:end declarative-form
);

export const Dialog = () => (
  // docgen-example:start dialog
  <sb-dialog
    body="This removes its tasks too."
    heading="Delete the project?"
    ondialog-close={() => setAsking(false)}
    open={asking}
  />
  // docgen-example:end dialog
);

export const Drawer = () => (
  // docgen-example:start drawer
  <sb-dialog
    body="No filters yet."
    heading="Filters"
    ondialog-close={() => setFiltering(false)}
    open={filtering}
    placement="inline-end"
  />
  // docgen-example:end drawer
);

export const EmptyState = () => (
  // docgen-example:start empty-state
  <sb-empty-state
    description="Invite someone to start."
    heading="No members yet"
    headingLevel={2}
  />
  // docgen-example:end empty-state
);

export const ErrorState = () => (
  // docgen-example:start error-state
  <sb-error-state action-label="Retry" message="Members did not load." onaction-activate={retry} />
  // docgen-example:end error-state
);

export const OtpInput = () => (
  // docgen-example:start otp-input
  <sb-otp-input label="Code" name="code" oninput={(event) => setCode(event.currentTarget.value)} />
  // docgen-example:end otp-input
);

export const FileInput = () => (
  // docgen-example:start file-input
  <sb-file-input
    label="Attachments"
    multiple
    name="docs"
    onchange={(event) => setFiles(event.currentTarget.files)}
  />
  // docgen-example:end file-input
);

export const NumberInput = () => (
  // docgen-example:start number-input
  <sb-number-input
    defaultValue={4}
    label="Seats"
    max={12}
    min={1}
    name="seats"
    onchange={(event) => setSeats(event.currentTarget.value)}
  />
  // docgen-example:end number-input
);

export const Input = () => (
  // docgen-example:start input
  <>
    <sb-input hint="We never share it">
      <label>
        Email{' '}
        <input
          name="email"
          onChange={(event) => setEmail(event.target.value)}
          type="email"
          value={email}
        />
      </label>
    </sb-input>

    <sb-input defaultValue={user.email} label="Email" name="email" />
  </>
  // docgen-example:end input
);

export const Item = () => (
  // docgen-example:start item
  <sb-item description={report.summary} heading={report.title} />
  // docgen-example:end item
);

export const Pagination = () => (
  // docgen-example:start pagination
  <sb-pagination onpage-change={(event) => setPage(event.detail.page)} page={page} page-count={8} />
  // docgen-example:end pagination
);

export const Progress = () => (
  // docgen-example:start progress
  <sb-progress label="Uploading" value={percent} />
  // docgen-example:end progress
);

export const ConflictNotice = () => (
  // docgen-example:start conflict-notice
  <sb-conflict-notice conflicts={conflicts} keepMine={keepMine} store={conflictStore} />
  // docgen-example:end conflict-notice
);

export const RejectNotice = () => (
  // docgen-example:start reject-notice
  <sb-reject-notice reapply={reapply} rejects={rejects} store={store} />
  // docgen-example:end reject-notice
);

export const ReorderList = () => (
  // docgen-example:start reorder-list
  <sb-reorder-list commit={saveOrder} onitem-move={(event) => reorder(event.detail)}>
    <ul aria-label="Sections">
      {trail.map(({ href, label }) => (
        <li data-reorder-list-item={href} key={href}>
          {label}
        </li>
      ))}
    </ul>
  </sb-reorder-list>
  // docgen-example:end reorder-list
);

export const SideNav = () => (
  // docgen-example:start side-nav
  <nav aria-label="Main">
    <sb-side-nav>
      <ul>
        {trail.map(({ href, label }) => (
          <li key={href}>
            <a aria-current={href === path ? 'page' : undefined} href={href}>
              {label}
            </a>
          </li>
        ))}
      </ul>
    </sb-side-nav>
  </nav>
  // docgen-example:end side-nav
);

export const Skeleton = () => (
  // docgen-example:start skeleton
  <sb-skeleton shape="block" />
  // docgen-example:end skeleton
);

export const Slider = () => (
  // docgen-example:start slider
  <sb-slider
    defaultValue={volume}
    label="Volume"
    name="volume"
    onchange={(event) => save(event.currentTarget.value)}
  />
  // docgen-example:end slider
);

export const Sparkline = () => (
  // docgen-example:start sparkline
  <sb-sparkline color="var(--sb-accent-strong)" data={series} label="Tasks, last 30 days" />
  // docgen-example:end sparkline
);

export const Spinner = () => (
  // docgen-example:start spinner
  <sb-spinner label="Loading members" />
  // docgen-example:end spinner
);

export const Switch = () => (
  // docgen-example:start switch
  <sb-switch
    defaultChecked={alerts}
    label="Alerts"
    name="alerts"
    onchange={(event) => save(event.currentTarget.checked)}
  />
  // docgen-example:end switch
);

export const SyncStatus = () => (
  // docgen-example:start sync-status
  <sb-sync-status offline={!online} pending={pending} />
  // docgen-example:end sync-status
);

export const Table = () => (
  // docgen-example:start table
  <sb-table
    caption="Tasks"
    columns={columns}
    onrow-activate={open}
    row-height={36}
    rowId={rowId}
    rows={tasks}
  />
  // docgen-example:end table
);

export const Tabs = () => (
  // docgen-example:start tabs
  <sb-tabs
    label="Sections"
    ontab-change={(event) => setSection(event.detail.value)}
    tabs={sections}
    value={section}
  />
  // docgen-example:end tabs
);

export const Textarea = () => (
  // docgen-example:start textarea
  <sb-textarea
    defaultValue={task.note}
    label="Note"
    name="note"
    onchange={(event) => save(event.currentTarget.value)}
  />
  // docgen-example:end textarea
);

export const VirtualList = () => (
  // docgen-example:start virtual-list
  <sb-virtual-list columns={columns} label="Tasks" row-height={36} rowId={rowId} rows={tasks} />
  // docgen-example:end virtual-list
);
