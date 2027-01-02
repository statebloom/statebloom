// The options of this package's factories, checked by `tsc` (ADR-0041 §5): building this package is
// the test. Each table has one entry per exported element class with a declaration, so a new one without
// a factory and an entry does not compile. What a table holds is never called. `<sb-dialog>` has no
// factory: `openDialog()` and `openDrawer()` of `@statebloom/ui` open it.
import { describe, expect, it } from 'vitest';
import type { ElementDeclaration, FactoryOptions } from './element-declaration.js';
import type {
  CursorChangeDetail,
  EditCommitDetail,
  RowActivateDetail,
  RowPreviewDetail,
  SelectionChangeDetail,
  WindowChangeDetail,
} from './grid-view.js';
import type { ItemMoveDetail } from './reorder-window.js';
import * as overlays from './overlays/index.js';
import type { CommandItemActivateDetail, CommandQueryChangeDetail } from './overlays/index.js';
import type { SortChangeDetail } from './table-element.js';
import * as tables from './table-entry.js';
import * as lists from './virtual-list-entry.js';

const { combobox, command } = overlays;
const { table } = tables;
const { virtualList } = lists;

type Exports = typeof tables & typeof lists & typeof overlays;
/** The factory's name of each element class that has a declaration. */
type Factory = Exclude<
  {
    [K in keyof Exports]: Exports[K] extends { readonly declaration: object }
      ? K extends `${infer Name}Element`
        ? Uncapitalize<Name>
        : never
      : never;
  }[keyof Exports],
  'dialog'
>;
type DeclarationOf<F extends Factory> = Exports[`${Capitalize<F>}Element` & keyof Exports] extends {
  readonly declaration: infer D;
}
  ? D
  : never;
type OptionsOf<F extends Factory> = Exports[F & keyof Exports] extends (
  options: infer Options
) => unknown
  ? NonNullable<Options>
  : never;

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

/** The factories whose option names are not those of the declaration. */
type WrongNames = {
  [F in Factory]: Equals<keyof OptionsOf<F>, keyof FactoryOptions<DeclarationOf<F>>> extends true
    ? never
    : F;
}[Factory];
/** The factories that do not require what their declaration requires. */
type WrongRequired = {
  [F in Factory]: Equals<
    RequiredKeys<OptionsOf<F>>,
    DeclaredRequired<DeclarationOf<F>>
  > extends true
    ? never
    : F;
}[Factory];

/** Fails unless the argument has exactly the type `Expected`, which `any` does not. */
const exactly =
  <Expected>() =>
  <Actual>(
    _actual: Actual,
    ..._proof: Equals<Actual, Expected> extends true ? [] : [expected: Expected]
  ): void => {};

/** Every callback of every factory, with the parameters it is given. */
const callbacks: {
  [F in Factory]: Pick<Required<OptionsOf<F>>, Extract<keyof OptionsOf<F>, `on${string}`>>;
} = {
  combobox: {
    onChange: (value, event) => {
      exactly<string>()(value);
      exactly<Event>()(event);
    },
    onInput: (value) => exactly<string>()(value),
  },
  command: {
    onItemActivate: (detail, event) => {
      exactly<CommandItemActivateDetail>()(detail);
      exactly<CustomEvent<CommandItemActivateDetail>>()(event);
    },
    onQueryChange: (detail, event) => {
      exactly<CommandQueryChangeDetail>()(detail);
      exactly<CustomEvent<CommandQueryChangeDetail>>()(event);
    },
  },
  table: {
    onCursorChange: (detail) => exactly<CursorChangeDetail<unknown>>()(detail),
    onEditCommit: (detail) => exactly<EditCommitDetail<unknown>>()(detail),
    onItemMove: (detail) => exactly<ItemMoveDetail>()(detail),
    onRowActivate: (detail, event) => {
      exactly<RowActivateDetail<unknown>>()(detail);
      exactly<CustomEvent<RowActivateDetail<unknown>>>()(event);
    },
    onRowPreview: (detail) => exactly<RowPreviewDetail<unknown>>()(detail),
    onSelectionChange: (detail) => exactly<SelectionChangeDetail<unknown>>()(detail),
    onSortChange: (detail, event) => {
      exactly<SortChangeDetail>()(detail);
      exactly<CustomEvent<SortChangeDetail>>()(event);
    },
    onWindowChange: (detail, event) => {
      exactly<WindowChangeDetail>()(detail);
      exactly<CustomEvent<WindowChangeDetail>>()(event);
    },
  },
  virtualList: {
    onCursorChange: (detail) => exactly<CursorChangeDetail<unknown>>()(detail),
    onEditCommit: (detail) => exactly<EditCommitDetail<unknown>>()(detail),
    onItemMove: (detail) => exactly<ItemMoveDetail>()(detail),
    onRowActivate: (detail) => exactly<RowActivateDetail<unknown>>()(detail),
    onRowPreview: (detail) => exactly<RowPreviewDetail<unknown>>()(detail),
    onSelectionChange: (detail) => exactly<SelectionChangeDetail<unknown>>()(detail),
    onWindowChange: (detail) => exactly<WindowChangeDetail>()(detail),
  },
};

interface Task {
  readonly id: string;
}
const rows = { columns: [], rowHeight: 36, rowId: (task: Task) => task.id, rows: [] as Task[] };
const tasks = { ...rows, caption: 'Tasks' };
const list = { ...rows, label: 'Tasks' };
const cities = { options: [] };
const palette = { items: [], label: 'Commands' };

/** A wrong key, a wrong type and a missing option for every factory. */
const rejected: { [F in Factory]: () => void } = {
  combobox: () => {
    // @ts-expect-error -- no such option
    combobox({ ...cities, nope: 1 });
    // @ts-expect-error -- not a string
    combobox({ ...cities, value: 1 });
    // @ts-expect-error -- `options` is required
    combobox({});
  },
  command: () => {
    // @ts-expect-error -- no such option
    command({ ...palette, nope: 1 });
    // @ts-expect-error -- not a string
    command({ ...palette, placeholder: 1 });
    // @ts-expect-error -- `label` is required
    command({ items: [] });
  },
  table: () => {
    // The row type reaches the callbacks.
    table({
      ...tasks,
      onRowActivate: (detail) => exactly<Task | null>()(detail.row),
    });
    // @ts-expect-error -- no such option
    table({ ...tasks, nope: 1 });
    table({ ...tasks, rowHeight: '2.25rem' });
    // @ts-expect-error -- neither a number nor a length
    table({ ...tasks, rowHeight: true });
    // @ts-expect-error -- `caption` is required
    table(rows);
  },
  virtualList: () => {
    virtualList({
      ...list,
      onRowActivate: (detail) => exactly<Task | null>()(detail.row),
    });
    // @ts-expect-error -- no such option
    virtualList({ ...list, nope: 1 });
    // @ts-expect-error -- not a boolean
    virtualList({ ...list, multiselectable: 'yes' });
    // @ts-expect-error -- `label` is required
    virtualList(rows);
  },
};

describe('factory options', () => {
  it('requires and names what the declarations do', () => {
    expect(Object.keys(rejected)).toEqual(Object.keys(callbacks));
    // Does not compile while a factory is wrong, and the error names it.
    const wrong: never[] = [] as (WrongNames | WrongRequired)[];
    expect(wrong).toEqual([]);
  });
});
