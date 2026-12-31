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
  dialog: 'Close dialog',
  pagination: 'Previous page',
  rejectNotice: 'Changes not saved',
  resizable: 'Decrease size',
  slider: 'Maximum',
  spinner: 'Loading',
  syncStatus: 'All changes saved.',
  table: 'Activate to sort',
  toaster: 'Notifications',
};

async function bundle(contents: string, mode = 'production'): Promise<string> {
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
  return outputFiles[0]!.text;
}

async function groupsIn(contents: string, mode?: string): Promise<string[]> {
  const text = await bundle(contents, mode);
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

// `messages.ts` puts what follows a change in place only with the signals that make one, and a bundler
// drops those that are not used. So each combination of exports is a program of its own.
describe('following the language in a production bundle', () => {
  type Messages = typeof import('@statebloom/view/messages');

  async function load<K extends keyof Messages>(...names: K[]): Promise<Pick<Messages, K>> {
    const code = await bundle(`export { ${names.join(', ')} } from '@statebloom/view/messages';`);
    return import(
      /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
    ) as Promise<Pick<Messages, K>>;
  }
  const english = { resizable: { decrease: 'Smaller', increase: 'Larger' } };

  it('reads English where nothing can change it', async () => {
    const { messageSource } = await load('messageSource');
    const source = messageSource(english);
    const stop = source.subscribe(() => {});
    expect(source.read({ increase: '+' })).toEqual({ decrease: 'Smaller', increase: '+' });
    stop();
  });

  it('tells a subscriber of a new locale without a provider, for the dates of an element', async () => {
    const { messageLocale, messageSource } = await load('messageLocale', 'messageSource');
    let heard = 0;
    const stop = messageSource(english).subscribe(() => (heard += 1));
    messageLocale.set('de');
    expect(heard).toBe(1);
    stop();
    messageLocale.set('fr');
    expect(heard).toBe(1);
  });

  it('shows and tells of a translation that comes after the subscription', async () => {
    const { messageSource, provideMessages } = await load('messageSource', 'provideMessages');
    const source = messageSource(english);
    let heard = 0;
    source.subscribe(() => (heard += 1));
    expect(source.read().increase).toBe('Larger');
    provideMessages(() => ({ resizable: { decrease: 'Kleiner', increase: 'Größer' } }));
    expect(heard).toBe(1);
    expect(source.read().increase).toBe('Größer');
  });
});
