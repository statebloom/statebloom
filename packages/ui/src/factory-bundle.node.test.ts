// @vitest-environment node
//
// What a bundle holds when it imports one factory from a package's entry: that element's class, or no
// class at all for a factory that returns bare markup, and never another element (ADR-0041 §5). The
// elements and their tags are read from the two manifests, so a new element needs a row here.
// `@statebloom/view` is taken as it is published, so build it first.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

interface Manifest {
  readonly modules: readonly {
    readonly declarations?: readonly {
      readonly attributes?: readonly { readonly name: string }[];
      readonly name: string;
      readonly tagName?: string;
    }[];
  }[];
}
const elements = ['../custom-elements.json', '../../view/custom-elements.json']
  .flatMap((file) => (JSON.parse(readFileSync(resolve(here, file), 'utf8')) as Manifest).modules)
  .flatMap((module) => module.declarations ?? [])
  .filter((declaration) => declaration.tagName !== undefined);

interface Factory {
  readonly entry: string;
  /** The element classes its bundle holds. */
  readonly holds: readonly string[];
  readonly name: string;
}
const ui = (name: string, ...holds: string[]): Factory => ({ entry: './index.js', holds, name });
const view = (entry: string, name: string, ...holds: string[]): Factory => ({
  entry: `@statebloom/view${entry}`,
  holds,
  name,
});

/** By tag. `<sb-dialog>` has no factory: `openDialog()` and `openDrawer()` open it. */
const FACTORIES: Record<string, Factory> = {
  'sb-app-shell': ui('appShell', 'AppShellElement'),
  'sb-avatar': ui('avatar', 'AvatarElement'),
  'sb-badge': ui('badge'),
  'sb-breadcrumb': ui('breadcrumb'),
  'sb-button': ui('button'),
  'sb-card': ui('card'),
  'sb-callout': ui('callout', 'CalloutElement'),
  'sb-checkbox': ui('checkbox', 'CheckboxElement'),
  'sb-checkbox-group': ui('checkboxGroup', 'CheckboxGroupElement'),
  'sb-combobox': view('/overlays', 'combobox', 'ComboboxElement'),
  'sb-command': view('/overlays', 'command', 'CommandElement'),
  'sb-conflict-notice': ui('conflictNotice'),
  'sb-data-list': ui('dataList'),
  'sb-date-picker': ui('datePicker', 'DatePickerElement'),
  'sb-declarative-form': {
    entry: './forms/index.js',
    // The fields it renders.
    holds: ['DeclarativeFormElement', 'InputElement', 'NumberInputElement', 'TextareaElement'],
    name: 'declarativeForm',
  },
  'sb-empty-state': ui('emptyState'),
  'sb-error-state': ui('errorState'),
  'sb-file-input': ui('fileInput', 'FileInputElement'),
  'sb-input': ui('input', 'InputElement'),
  'sb-otp-input': ui('otpInput', 'OtpInputElement'),
  'sb-item': ui('item'),
  'sb-number-input': ui('numberInput', 'NumberInputElement'),
  'sb-pagination': ui('pagination'),
  'sb-progress': ui('progress'),
  'sb-reject-notice': ui('rejectNotice'),
  'sb-reorder-list': view('/reorder-list', 'reorderList', 'ReorderListElement'),
  'sb-side-nav': ui('sideNav', 'SideNavElement'),
  'sb-skeleton': ui('skeleton'),
  'sb-slider': ui('slider', 'SliderElement'),
  'sb-sparkline': ui('sparkline'),
  'sb-spinner': ui('spinner'),
  'sb-switch': ui('switchControl', 'SwitchElement'),
  'sb-sync-status': ui('syncStatus'),
  'sb-table': view('/table', 'table', 'TableElement'),
  'sb-tabs': ui('tabs', 'TabsElement'),
  'sb-textarea': ui('textarea', 'TextareaElement'),
  'sb-virtual-list': view('/virtual-list', 'virtualList', 'VirtualListElement'),
};

/** The production bundle of `export { names } from entry`, with identifiers kept readable unless
 * `minify`. */
async function bundle(entry: string, names: string, minify = false): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents: `export { ${names} } from '${entry}';`, loader: 'ts', resolveDir: here },
    bundle: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    format: 'esm',
    minifyIdentifiers: minify,
    minifySyntax: true,
    // Also drops the comments, which name other elements.
    minifyWhitespace: true,
    platform: 'browser',
    write: false,
    logLevel: 'silent',
  });
  return outputFiles[0]!.text;
}

/** The element classes whose name is in `code`. `HTMLInputElement` is not `InputElement`. */
const elementsIn = (code: string): string[] =>
  elements
    .map(({ name }) => name)
    .filter((name) => new RegExp(`(?<![A-Za-z])${name}(?![A-Za-z])`).test(code))
    .sort();

describe('a bundle with one factory', () => {
  it('has a row for every declared element', () => {
    const declared = elements
      .filter((element) => element.attributes?.some(({ name }) => name === 'defer-hydration'))
      .map((element) => element.tagName!)
      .filter((tag) => tag !== 'sb-dialog');
    expect(Object.keys(FACTORIES).sort()).toEqual(declared.sort());
  });

  it.each(Object.values(FACTORIES))('$name() holds no other element', async (factory) => {
    expect(elementsIn(await bundle(factory.entry, factory.name))).toEqual(
      [...factory.holds].sort()
    );
  });

  // What every factory that returns a tag shares: lit-html, the signals, `declareElement()` and the
  // element it builds. 2026-12-27: 13,530 bytes gzip. A factory that returns bare markup carries
  // none of it (`badge()` alone is 4,180). Budget = measurement + ~15 %; raise it only on purpose.
  it('shares a core within its gzip byte budget', async () => {
    const core = await bundle(
      '@statebloom/view/element',
      'declareElement, declaredElement, elementFactory',
      true
    );
    expect(elementsIn(core)).toEqual([]);
    expect(gzipSync(core).length).toBeLessThanOrEqual(15_500);
  });
});
