// @vitest-environment node
// Node only: builds a production bundle and reads it.
//
// An application ships the text of the elements it uses and no other, and no development check for a
// missing translation (SB407). Measured on what an application imports, from the barrels.
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';

/** One text of each group of the catalog. */
const TEXT = {
  breadcrumb: 'Breadcrumb',
  checkboxGroup: 'Select all',
  combobox: 'No matches',
  command: 'No matching commands',
  conflictNotice: 'Changes in conflict',
  datePicker: 'Choose date',
  declarativeForm: 'Choose an option.',
  form: 'Review the highlighted fields.',
  overlay: 'Close dialog',
  pagination: 'Previous page',
  rejectNotice: 'Changes not saved',
  resizable: 'Decrease size',
  slider: 'Maximum',
  spinner: 'Loading',
  syncStatus: 'All changes saved.',
  table: 'Activate to sort',
  toaster: 'Notifications',
};

async function groupsIn(contents: string, mode = 'production'): Promise<string[]> {
  const { outputFiles } = await build({
    bundle: true,
    define: { 'process.env.NODE_ENV': JSON.stringify(mode) },
    format: 'esm',
    logLevel: 'silent',
    minifySyntax: true,
    platform: 'browser',
    stdin: { contents, resolveDir: fileURLToPath(new URL('.', import.meta.url)), loader: 'ts' },
    write: false,
  });
  const text = outputFiles[0]!.text;
  // The class names and tags of an element are not its text, so a quoted string is looked for.
  const has = (shown: string): boolean => text.includes(`"${shown}"`);
  return [
    ...Object.entries(TEXT).flatMap(([group, shown]) => (has(shown) ? [group] : [])),
    ...(text.includes('SB407') ? ['SB407'] : []),
  ];
}

describe('the text in a production bundle', () => {
  it.each([
    ['a spinner', `export { defineSpinner } from './index.js';`, ['spinner']],
    ['a button', `export { button } from './index.js';`, []],
    ['pagination', `export { pagination } from './index.js';`, ['pagination']],
    ['a switch', `export { defineSwitch } from './index.js';`, ['form']],
    ['a slider', `export { defineSlider } from './index.js';`, ['form', 'slider']],
    ['a date picker', `export { defineDatePicker } from './index.js';`, ['datePicker', 'form']],
    [
      'a combobox',
      `export { defineCombobox } from '@statebloom/view/overlays';`,
      ['combobox', 'form'],
    ],
    ['a table', `export { createTable } from '@statebloom/view/table';`, ['table']],
    ['the catalog', `export * from '@statebloom/view/messages';`, []],
  ])('%s brings its own', async (_name, contents, groups) => {
    expect(await groupsIn(contents)).toEqual(groups);
  });

  it('has everything when everything is used, and the check in development', async () => {
    const all = `export * from './index.js'; export * from './forms/index.js';
      export * from '@statebloom/view'; export * from '@statebloom/view/overlays';
      export * from '@statebloom/view/primitives'; export * from '@statebloom/view/table';`;
    expect(await groupsIn(all)).toEqual(Object.keys(TEXT));
    expect(await groupsIn(all, 'development')).toEqual([...Object.keys(TEXT), 'SB407']);
  });
});
