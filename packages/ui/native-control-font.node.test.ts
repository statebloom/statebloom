// @vitest-environment node
//
// Reads the sources of both UI packages. The island stylesheet has no reset, so a native control
// with no font family of its own shows the browser's font. Every control a source file renders is
// listed below, as covered by a browser font test or as an exception with a reason.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blankComments } from '../../scripts/lib/blank-js-comments.mjs';

type Controls = Readonly<Record<string, number>>;

/** Controls that `src/native-control-font.test.ts` shows in the parent's font, by file and tag. */
const COVERED: Controls = {
  'ui/button.ts button': 1,
  'ui/date-picker.ts button': 6,
  'ui/date-picker.ts input': 2,
  'ui/forms/declarative-form.ts button': 2,
  'ui/forms/declarative-form.ts select': 1,
  'ui/file-input.ts input': 1,
  'ui/number-input.ts button': 1,
  'ui/number-input.ts input': 1,
  'ui/otp-input.ts input': 1,
  'ui/input.ts input': 1,
  'ui/pagination.ts button': 3,
  'ui/textarea.ts textarea': 1,
  'view/forms/field-array.ts button': 2,
  'view/overlays/combobox.ts input': 1,
  'view/overlays/command.ts button': 1,
  'view/overlays/command.ts input': 1,
  'view/overlays/dialog.ts button': 1,
  // The choices of the menu that moves an item.
  'view/reorder-menu.ts button': 1,
  // `toast-font.test.ts` covers these two.
  'view/overlays/toaster.ts button': 2,
};

/** Controls that need no font family, by file and tag. */
const EXCEPTIONS: Readonly<Record<string, { readonly count: number; readonly reason: string }>> = {
  'ui/app-shell.ts button': { count: 1, reason: 'the menu button shows three bars, no text' },
  'ui/checkbox-markup.ts button': { count: 1, reason: 'a checkbox box holds no text' },
  'ui/forms/declarative-form.ts input': { count: 2, reason: 'checkboxes hold no text' },
  'ui/switch.ts button': { count: 1, reason: 'a switch track holds no text' },
  'ui/tabs.ts button': { count: 1, reason: 'unstyled by design: the caller passes the classes' },
  'view/diagnostic-registry.ts button': { count: 1, reason: 'text of a message, not markup' },
  'view/overlays/combobox.ts button': { count: 1, reason: 'the toggle shows an arrow, no text' },
  'view/reorder-list.ts button': { count: 1, reason: 'the handle shows dots, no text' },
  'view/reorderable-rows.ts button': { count: 1, reason: 'the handle shows dots, no text' },
  'view/resizable.ts button': { count: 1, reason: 'generated step buttons are unstyled by design' },
  'view/safe-url.ts button': { count: 1, reason: 'text of a message, not markup' },
  'view/virtual-list-rows.ts select': {
    count: 1,
    reason: 'the grid cell editor is unstyled by design',
  },
  'view/virtual-list-selection-column.ts input': { count: 1, reason: 'checkboxes hold no text' },
};

// The first two alternatives take a whole HTML comment, and the example in a `declareElement()` that
// messages show, so a control named in one is not counted.
const CONTROL =
  /<!--[\s\S]*?-->|markup: '[^']*'|<(button|input|select|textarea)(?![\w-])|createElement\(\s*['"](button|input|select|textarea)['"]/g;

function sources(): Map<string, string> {
  const found = new Map<string, string>();
  for (const pkg of ['ui', 'view']) {
    const root = fileURLToPath(new URL(`../${pkg}/src/`, import.meta.url));
    for (const file of readdirSync(root, { encoding: 'utf8', recursive: true })) {
      if (!file.endsWith('.ts') || /\.(test|test\.support|d)\.ts$|(^|\/)test-/.test(file)) continue;
      found.set(`${pkg}/${file}`, readFileSync(`${root}${file}`, 'utf8'));
    }
  }
  return found;
}

/** The `file tag` keys whose control count differs from what the two lists say. */
function mismatches(files: ReadonlyMap<string, string>): string[] {
  const rendered = new Map<string, number>();
  for (const [file, text] of files) {
    for (const match of blankComments(text).matchAll(CONTROL)) {
      const tag = match[1] ?? match[2];
      if (tag === undefined) continue;
      const key = `${file} ${tag}`;
      rendered.set(key, (rendered.get(key) ?? 0) + 1);
    }
  }
  const keys = new Set([...rendered.keys(), ...Object.keys(COVERED), ...Object.keys(EXCEPTIONS)]);
  return [...keys]
    .map((key) => ({
      key,
      found: rendered.get(key) ?? 0,
      listed: (COVERED[key] ?? 0) + (EXCEPTIONS[key]?.count ?? 0),
    }))
    .filter(({ found, listed }) => found !== listed)
    .map(({ key, found, listed }) => `${key}: ${found} rendered, ${listed} listed`);
}

describe('native controls and their font', () => {
  it('lists every control the sources render', () => {
    expect(mismatches(sources())).toEqual([]);
  });

  it('reports a planted control, in a new file and in a listed one', () => {
    const files = sources();
    files.set('view/planted.ts', 'export const planted = html`<select></select>`;');
    files.set(
      'ui/button.ts',
      `${files.get('ui/button.ts')}\nconst extra = document.createElement('input');`
    );
    expect(mismatches(files)).toEqual([
      'ui/button.ts input: 1 rendered, 0 listed',
      'view/planted.ts select: 1 rendered, 0 listed',
    ]);
  });
});
