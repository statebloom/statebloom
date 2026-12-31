// The options of every factory, checked by `tsc` (ADR-0041 §5): building this package is the test.
// Each table has one entry per exported declaration, so a new factory without one does not compile.
// What a table holds is never called.
import type { ElementDeclaration, FactoryOptions } from '@statebloom/view/element';
import { describe, expect, it } from 'vitest';
import * as forms from './forms/index.js';
import * as catalog from './index.js';
import type { ButtonEventHandlers } from './button.js';
import type { BreadcrumbItemActivateDetail } from './breadcrumb.js';
import type { ErrorStateActionActivateDetail } from './error-state.js';
import type { PaginationPageChangeDetail } from './pagination.js';
import type { TabsTabChangeDetail } from './tabs.js';

const {
  appShell,
  avatar,
  badge,
  breadcrumb,
  button,
  card,
  callout,
  checkbox,
  checkboxGroup,
  conflictNotice,
  dataList,
  datePicker,
  emptyState,
  errorState,
  fileInput,
  input,
  otpInput,
  item,
  numberInput,
  pagination,
  progress,
  rejectNotice,
  sideNav,
  skeleton,
  slider,
  sparkline,
  spinner,
  switchControl,
  syncStatus,
  tabs,
  textarea,
} = catalog;
const { declarativeForm } = forms;

type Exports = typeof catalog & typeof forms;
/** The factory's name of each exported declaration; `switch` is a reserved word. */
type Named<K> = K extends `${infer Name}Declaration`
  ? Name extends 'switch'
    ? 'switchControl'
    : Name
  : never;
type Factory = Named<keyof Exports>;
type DeclarationOf<F extends Factory> =
  Exports[`${F extends 'switchControl' ? 'switch' : F}Declaration` & keyof Exports];
type OptionsOf<F extends Factory> = Exports[F & keyof Exports] extends (
  options: infer Options,
  ...children: never[]
) => unknown
  ? NonNullable<Options>
  : never;

/** What a factory takes beside its declaration. A button's markup is the button itself. */
interface Additions {
  badge: 'class';
  button:
    | 'attrs'
    | 'autofocus'
    | 'form'
    | 'id'
    | 'title'
    | Exclude<keyof ButtonEventHandlers, 'onClick'>;
  card: 'class' | 'footer' | 'header' | 'media';
}
type Added<F> = F extends keyof Additions ? Additions[F] : never;

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type RequiredKeys<T> = keyof T extends infer Key
  ? Key extends keyof T
    ? Record<never, never> extends Pick<T, Key>
      ? never
      : Key
    : never
  : never;
type DeclaredRequired<D> =
  D extends ElementDeclaration<infer P, infer _R, infer _E, infer Q>
    ? Exclude<
        Q,
        { [K in keyof P]: P[K] extends { readonly defaultProperty: string } ? K : never }[keyof P]
      >
    : never;
/** A button takes its text as children too; a progress bar has no text to fall back to; only the
 * caller of an empty state knows the heading level, which the element defaults. */
type Required<F extends Factory> = F extends 'button'
  ? never
  : F extends 'progress'
    ? 'label'
    : F extends 'emptyState'
      ? DeclaredRequired<DeclarationOf<F>> | 'headingLevel'
      : DeclaredRequired<DeclarationOf<F>>;

/** The factories whose option names are not those of the declaration and the additions. */
type WrongNames = {
  [F in Factory]: Equals<
    keyof OptionsOf<F>,
    keyof FactoryOptions<DeclarationOf<F>> | Added<F>
  > extends true
    ? never
    : F;
}[Factory];
/** The factories that do not require what their declaration requires. */
type WrongRequired = {
  [F in Factory]: Equals<RequiredKeys<OptionsOf<F>>, Required<F>> extends true ? never : F;
}[Factory];
/** Fails unless the argument has exactly the type `Expected`, which `any` does not. */
const exactly =
  <Expected>() =>
  <Actual>(
    _actual: Actual,
    ..._proof: Equals<Actual, Expected> extends true ? [] : [expected: Expected]
  ): void => {};

type Draft = Readonly<Record<string, string | boolean | string[]>>;

/** Every callback of every factory, with the parameters it is given. */
const callbacks: {
  [F in Factory]: Pick<
    globalThis.Required<OptionsOf<F>>,
    Extract<keyof OptionsOf<F>, `on${string}`>
  >;
} = {
  appShell: {},
  avatar: {},
  badge: {},
  breadcrumb: {
    onItemActivate: (detail, event) => {
      exactly<BreadcrumbItemActivateDetail>()(detail);
      exactly<MouseEvent>()(event);
    },
  },
  button: {
    onBlur: (event) => exactly<FocusEvent>()(event),
    onClick: (event) => exactly<PointerEvent>()(event),
    onDblclick: (event) => exactly<MouseEvent>()(event),
    onFocus: (event) => exactly<FocusEvent>()(event),
    onKeydown: (event) => exactly<KeyboardEvent>()(event),
    onKeyup: (event) => exactly<KeyboardEvent>()(event),
    onPointerdown: (event) => exactly<PointerEvent>()(event),
    onPointerup: (event) => exactly<PointerEvent>()(event),
  },
  card: {},
  checkbox: {
    onChange: (checked, event) => {
      exactly<boolean>()(checked);
      exactly<Event>()(event);
    },
    onInput: (checked) => exactly<boolean>()(checked),
  },
  checkboxGroup: {
    onChange: (value, event) => {
      exactly<readonly string[]>()(value);
      exactly<Event>()(event);
    },
    onInput: (value) => exactly<readonly string[]>()(value),
  },
  dataList: {},
  datePicker: {
    onChange: (value, event) => {
      exactly<string | readonly [string, string]>()(value);
      exactly<Event>()(event);
    },
    onInput: (value) => exactly<string | readonly [string, string]>()(value),
  },
  callout: {
    onDismiss: (_detail, event) => exactly<CustomEvent<null>>()(event),
  },
  declarativeForm: {
    onDraftChange: (draft, event) => {
      exactly<Draft>()(draft);
      exactly<CustomEvent<Draft>>()(event);
    },
    onFormCancel: (_detail, event) => exactly<CustomEvent<null>>()(event),
    onLoadingChange: (detail) => exactly<{ readonly loading: boolean }>()(detail),
  },
  emptyState: {},
  errorState: {
    onActionActivate: (detail, event) => {
      exactly<ErrorStateActionActivateDetail>()(detail);
      exactly<MouseEvent>()(event);
    },
  },
  fileInput: {
    onChange: (files, event) => {
      exactly<readonly File[]>()(files);
      exactly<Event>()(event);
    },
    onInput: (files) => exactly<readonly File[]>()(files),
  },
  numberInput: {
    onChange: (value, event) => {
      exactly<number | null>()(value);
      exactly<Event>()(event);
    },
    onInput: (value) => exactly<number | null>()(value),
  },
  input: {
    onChange: (value, event) => {
      exactly<string>()(value);
      exactly<Event>()(event);
    },
    onInput: (value) => exactly<string>()(value),
  },
  otpInput: {
    onChange: (value) => exactly<string>()(value),
    onInput: (value) => exactly<string>()(value),
  },
  item: {},
  pagination: {
    onPageChange: (detail, event) => {
      exactly<PaginationPageChangeDetail>()(detail);
      exactly<MouseEvent>()(event);
    },
  },
  progress: {},
  conflictNotice: {},
  rejectNotice: {},
  sideNav: {},
  skeleton: {},
  slider: {
    onChange: (value, event) => {
      exactly<number | readonly [number, number]>()(value);
      exactly<Event>()(event);
    },
    onInput: (value) => exactly<number | readonly [number, number]>()(value),
  },
  sparkline: {},
  spinner: {},
  switchControl: {
    onChange: (checked, event) => {
      exactly<boolean>()(checked);
      exactly<Event>()(event);
    },
    onInput: (checked) => exactly<boolean>()(checked),
  },
  syncStatus: {},
  tabs: {
    onTabChange: (detail, event) => {
      exactly<TabsTabChangeDetail>()(detail);
      exactly<CustomEvent<TabsTabChangeDetail>>()(event);
    },
  },
  textarea: {
    onChange: (value) => exactly<string>()(value),
    onInput: (value) => exactly<string>()(value),
  },
};

const trail = { items: [] };
const conflicts = {
  conflicts: [],
  keepMine: () => {},
  store: { clearConflict: () => {} },
};
const rejects = {
  reapply: () => {},
  rejects: [],
  store: { acknowledgeReject: () => {} },
};
const spark = { color: 'red', data: [1, 2] };
const pages = { page: 1, pageCount: 3 };
const form = {
  commit: () => {},
  fields: [],
  initialValues: {},
  parse: () => ({ ok: true as const, value: null }),
  submitLabel: 'Save',
};

/** A wrong key and a wrong type for every factory, and a missing option where one is required. */
const rejected: { [F in Factory]: () => void } = {
  appShell: () => {
    appShell({}, 'Content');
    // @ts-expect-error -- no such option
    appShell({ nope: 1 });
    // @ts-expect-error -- not a string
    appShell({ testId: 1 });
  },
  avatar: () => {
    // @ts-expect-error -- no such option
    avatar({ nope: 1 });
    // @ts-expect-error -- not a size
    avatar({ size: 'huge' });
  },
  badge: () => {
    // @ts-expect-error -- no such option
    badge({ nope: 1 });
    // @ts-expect-error -- not a tone
    badge({ tone: 'loud' });
  },
  breadcrumb: () => {
    // @ts-expect-error -- no such option
    breadcrumb({ ...trail, nope: 1 });
    // @ts-expect-error -- not a list of crumbs
    breadcrumb({ items: 'home' });
    // @ts-expect-error -- `items` is required
    breadcrumb({});
  },
  button: () => {
    // @ts-expect-error -- no such option
    button({ nope: 1 });
    // @ts-expect-error -- not a variant
    button({ variant: 'loud' });
  },
  card: () => {
    // @ts-expect-error -- no such option
    card({ nope: 1 });
    // @ts-expect-error -- not a size
    card({ size: 'huge' });
  },
  checkbox: () => {
    // @ts-expect-error -- no such option
    checkbox({ nope: 1 });
    // @ts-expect-error -- not a boolean
    checkbox({ checked: 'yes' });
  },
  checkboxGroup: () => {
    // @ts-expect-error -- no such option
    checkboxGroup({ ...trail, nope: 1 });
    // @ts-expect-error -- not a list of values
    checkboxGroup({ ...trail, value: 'a' });
    // @ts-expect-error -- `items` is required
    checkboxGroup({});
  },
  dataList: () => {
    // @ts-expect-error -- no such option
    dataList({ ...trail, nope: 1 });
    // @ts-expect-error -- not a list
    dataList({ items: 'a' });
    // @ts-expect-error -- `items` is required
    dataList({});
  },
  datePicker: () => {
    // @ts-expect-error -- no such option
    datePicker({ nope: 1 });
    // @ts-expect-error -- not a mode
    datePicker({ mode: 'month' });
  },
  declarativeForm: () => {
    // @ts-expect-error -- no such option
    declarativeForm({ ...form, nope: 1 });
    // @ts-expect-error -- not a boolean
    declarativeForm({ ...form, hideCancel: 'yes' });
    // @ts-expect-error -- `submitLabel` and the rest are required
    declarativeForm({ submitLabel: 'Save' });
  },
  callout: () => {
    // @ts-expect-error -- no such option
    callout({ heading: 'Saved', nope: 1 });
    // @ts-expect-error -- not a tone
    callout({ heading: 'Saved', tone: 'error' });
    // @ts-expect-error -- not a heading level
    callout({ heading: 'Saved', headingLevel: 1 });
    // @ts-expect-error -- `heading` is required
    callout({});
  },
  emptyState: () => {
    // @ts-expect-error -- no such option
    emptyState({ heading: 'None', headingLevel: 2, nope: 1 });
    // @ts-expect-error -- not a heading level
    emptyState({ heading: 'None', headingLevel: 1 });
    // @ts-expect-error -- `heading` is required
    emptyState({ headingLevel: 2 });
    // @ts-expect-error -- `headingLevel` is required
    emptyState({ heading: 'None' });
  },
  errorState: () => {
    // @ts-expect-error -- no such option
    errorState({ message: 'Failed', nope: 1 });
    // @ts-expect-error -- not a layout
    errorState({ layout: 'modal', message: 'Failed' });
    // @ts-expect-error -- `message` is required
    errorState({});
  },
  fileInput: () => {
    // @ts-expect-error -- a file field has no value
    fileInput({ value: 'a.txt' });
    // @ts-expect-error -- not a state
    fileInput({ fileStates: new Map([[new File([], 'a.txt'), { status: 'waiting' }]]) });
  },
  numberInput: () => {
    // @ts-expect-error -- the value is a number
    numberInput({ value: '5' });
    // @ts-expect-error -- not a style of `Intl.NumberFormat`
    numberInput({ formatOptions: { style: 'money' } });
  },
  input: () => {
    // @ts-expect-error -- no such option
    input({ nope: 1 });
    // @ts-expect-error -- not an input type
    input({ type: 'date' });
  },
  otpInput: () => {
    // @ts-expect-error -- no such option
    otpInput({ nope: 1 });
    // @ts-expect-error -- not a number
    otpInput({ length: 'six' });
  },
  item: () => {
    // @ts-expect-error -- no such option
    item({ heading: 'Row', nope: 1 });
    // @ts-expect-error -- not content
    item({ heading: 1 });
    // @ts-expect-error -- `heading` is required
    item({});
  },
  pagination: () => {
    // @ts-expect-error -- no such option
    pagination({ ...pages, nope: 1 });
    // @ts-expect-error -- not a number
    pagination({ ...pages, page: '1' });
    // @ts-expect-error -- `pageCount` is required
    pagination({ page: 1 });
  },
  progress: () => {
    // @ts-expect-error -- no such option
    progress({ label: 'Disk', nope: 1 });
    // @ts-expect-error -- not a number
    progress({ label: 'Disk', value: 'half' });
    // @ts-expect-error -- `label` is required
    progress({});
  },
  conflictNotice: () => {
    // @ts-expect-error -- no such option
    conflictNotice({ ...conflicts, nope: 1 });
    // @ts-expect-error -- not a function
    conflictNotice({ ...conflicts, keepMine: 1 });
    // @ts-expect-error -- a store has to clear a conflict
    conflictNotice({ ...conflicts, store: { adoptConflict: () => {} } });
    // @ts-expect-error -- `store` is required
    conflictNotice({ conflicts: [], keepMine: conflicts.keepMine });
  },
  rejectNotice: () => {
    // @ts-expect-error -- no such option
    rejectNotice({ ...rejects, nope: 1 });
    // @ts-expect-error -- not a function
    rejectNotice({ ...rejects, reapply: 1 });
    // @ts-expect-error -- `store` is required
    rejectNotice({ reapply: rejects.reapply, rejects: [] });
  },
  sideNav: () => {
    sideNav({}, 'Content');
    // @ts-expect-error -- no such option
    sideNav({ nope: 1 });
    // @ts-expect-error -- not a string
    sideNav({ testId: 1 });
  },
  skeleton: () => {
    // @ts-expect-error -- no such option
    skeleton({ nope: 1 });
    // @ts-expect-error -- not a shape
    skeleton({ shape: 'star' });
  },
  slider: () => {
    slider({ label: 'Volume' });
    slider({ labelledby: 'heading', value: 40 });
    // @ts-expect-error -- no such option
    slider({ label: 'Volume', nope: 1 });
    // @ts-expect-error -- not a number
    slider({ label: 'Volume', min: '0' });
    // @ts-expect-error -- `label` or `labelledby` names the slider
    slider({ value: 40 });
  },
  sparkline: () => {
    // @ts-expect-error -- no such option
    sparkline({ ...spark, nope: 1 });
    // @ts-expect-error -- not a list of numbers
    sparkline({ ...spark, data: ['1'] });
    // @ts-expect-error -- `color` is required
    sparkline({ data: [] });
  },
  spinner: () => {
    // @ts-expect-error -- no such option
    spinner({ nope: 1 });
    // @ts-expect-error -- not a size
    spinner({ size: 'huge' });
  },
  switchControl: () => {
    // @ts-expect-error -- no such option
    switchControl({ nope: 1 });
    // @ts-expect-error -- not a boolean
    switchControl({ checked: 'yes' });
  },
  syncStatus: () => {
    // @ts-expect-error -- no such option
    syncStatus({ nope: 1 });
    // @ts-expect-error -- not a number
    syncStatus({ pending: 'none' });
  },
  tabs: () => {
    tabs({ defaultValue: 'a', label: 'Views', tabs: [] });
    tabs({ labelledby: 'heading', tabs: [], value: 'a' });
    tabs({ label: 'Views', tabs: [] });
    // @ts-expect-error -- no such option
    tabs({ label: 'Views', nope: 1, tabs: [], value: 'a' });
    // @ts-expect-error -- not a string
    tabs({ label: 'Views', tabs: [], value: 1 });
    // @ts-expect-error -- `tabs` is required
    tabs({ label: 'Views', value: 'a' });
    // @ts-expect-error -- `label` or `labelledby` names the tablist
    tabs({ tabs: [], value: 'a' });
  },
  textarea: () => {
    // @ts-expect-error -- no such option
    textarea({ nope: 1 });
    // @ts-expect-error -- not a number
    textarea({ rows: 'two' });
  },
};

describe('factory options', () => {
  it('has a checked entry for every declaration of the package', () => {
    const declared = Object.keys({ ...catalog, ...forms })
      .filter((name) => name.endsWith('Declaration'))
      .map((name) => name.replace('Declaration', ''))
      .map((name) => (name === 'switch' ? 'switchControl' : name));
    expect(Object.keys(rejected).sort()).toEqual(declared.sort());
    expect(Object.keys(callbacks).sort()).toEqual(declared);
    // Does not compile while a factory is wrong, and the error names it.
    const wrong: never[] = [] as (WrongNames | WrongRequired)[];
    expect(wrong).toEqual([]);
  });
});
