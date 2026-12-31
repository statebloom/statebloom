// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const PACKAGE = resolve(import.meta.dirname, '..');
const BIN = join(PACKAGE, 'bin/statebloom-contract.mjs');
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function createApp(files: Readonly<Record<string, string>>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'statebloom-contract-')));
  roots.push(root);
  write(root, { 'package.json': '{}', ...files });
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(join(PACKAGE, 'node_modules/typescript'), join(root, 'node_modules/typescript'));
  return root;
}

function git(root: string, ...args: string[]): void {
  const { status, stderr } = spawnSync(
    'git',
    ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...args],
    { cwd: root, encoding: 'utf8' }
  );
  if (status !== 0) throw new Error(stderr);
}

function commitAll(root: string): void {
  git(root, 'add', 'src');
  git(root, 'commit', '--quiet', '--no-verify', '-m', 'change');
}

const run = (root: string, ...args: string[]) =>
  spawnSync(process.execPath, [BIN, '--root', root, ...args], { encoding: 'utf8' });
const report = (root: string, ...args: string[]) => JSON.parse(run(root, '--json', ...args).stdout);

const field = (options: string) => `
import { defineView, enumProp, eventType, html } from '@statebloom/view';
export const Field = defineView({
  tag: 'my-field',
  ${options}
  state: () => ({}),
  template() { return html\`\`; },
});
`;

describe('statebloom-contract', () => {
  it('lists the attributes, properties and events of an element', () => {
    const root = createApp({
      'src/field.ts': field(`
        props: {
          label: '',
          maxLength: { default: 7, attribute: 'maxlength', parse(text) { return Number(text); } },
          tone: enumProp(['info', 'danger'], 'info'),
        },
        properties: { items: [] as readonly string[], open: false },
        events: { save: eventType<{ id: string }>(), close: eventType({ cancelable: true }) },`),
    });
    const { elements, unread, version } = report(root);
    expect(version).toBe(1);
    expect(unread).toEqual([]);
    expect(elements).toEqual([
      {
        attributes: [
          { default: "''", name: 'label', type: 'string' },
          { default: '7', name: 'maxlength', type: 'number' },
          { default: "'info'", name: 'tone', type: "'info' | 'danger'" },
        ],
        events: [
          {
            flags: 'bubbles: true, cancelable: false, composed: true',
            name: 'save',
            type: 'CustomEvent<{ id: string }>',
          },
          {
            flags: 'bubbles: true, cancelable: true, composed: true',
            name: 'close',
            type: 'CustomEvent',
          },
        ],
        file: 'src/field.ts',
        line: 3,
        properties: [
          { default: "''", name: 'label', type: 'string' },
          { default: '7', name: 'maxLength', type: 'number' },
          { default: "'info'", name: 'tone', type: "'info' | 'danger'" },
          { name: 'items', type: 'readonly string[]' },
          { name: 'open', type: 'boolean' },
        ],
        tag: 'my-field',
      },
    ]);
  });

  it('follows constants of other files, and lists the members of a form control', () => {
    const root = createApp({
      'src/shared/names.ts': `export const TAG = 'my-code';\nexport const COMMON = { label: '' };\n`,
      'src/code.ts': `
import { defineView as define } from '@statebloom/view';
import { COMMON as shared, TAG } from './shared/names.js';
define({ tag: TAG, props: { ...shared, size: 4 }, formAssociated: formValue({ default: '' }) });
`,
    });
    const { elements, unread } = report(root);
    expect(unread).toEqual([]);
    expect(elements[0].tag).toBe('my-code');
    expect(elements[0].attributes.map(({ name }: { name: string }) => name)).toEqual([
      'label',
      'size',
      'disabled',
      'name',
      'required',
      'value',
    ]);
    expect(elements[0].events.map(({ name }: { name: string }) => name)).toEqual([
      'change',
      'input',
    ]);
  });

  it('says what it could not read, and keeps the rest', () => {
    const root = createApp({
      'src/a.ts': `
import { defineView } from '@statebloom/view';
defineView({ tag: 'my-a', props: { ...elsewhere, size: compute(), label: '' } });
defineView({ tag: prefix + '-b' });
defineView({ state: () => ({}) });
`,
    });
    const { elements, unread } = report(root);
    expect(elements).toHaveLength(1);
    expect(elements[0].attributes).toEqual([
      { name: 'size' },
      { default: "''", name: 'label', type: 'string' },
    ]);
    expect(
      unread.map(({ line, message }: { line: number; message: string }) => [line, message])
    ).toEqual([
      [3, 'my-a: cannot read a spread'],
      [3, 'my-a: cannot read the option "size"'],
      [4, 'defineView: cannot read the tag'],
    ]);
  });

  describe('against a base', () => {
    /** An application whose working tree adds an attribute, and drops an event and a tag. */
    function changedApp(): string {
      const root = createApp({
        'src/field.ts': field(`props: { label: '' }, events: { save: eventType<string>() },`),
        'src/old.ts': `import { defineView } from '@statebloom/view';\ndefineView({ tag: 'my-old' });\n`,
      });
      git(root, 'init', '--quiet', '-b', 'main');
      commitAll(root);
      rmSync(join(root, 'src/old.ts'));
      write(root, { 'src/field.ts': field(`props: { label: 'Name', size: 4 },`) });
      return root;
    }

    it('reports an added attribute, a changed one, a removed event and a removed tag', () => {
      const root = changedApp();
      const { base, changes, ok } = report(root, '--base', 'main');
      expect(ok).toBe(true);
      expect(base).toEqual({ commit: expect.stringMatching(/^[0-9a-f]{40}$/), ref: 'main' });
      const tag = 'my-field';
      const label = { after: "string, default 'Name'", before: "string, default ''" };
      const size = { after: 'number, default 4' };
      expect(changes).toEqual([
        { change: 'changed', kind: 'attribute', name: 'label', tag, ...label },
        { change: 'added', kind: 'attribute', name: 'size', tag, ...size },
        { change: 'changed', kind: 'property', name: 'label', tag, ...label },
        { change: 'added', kind: 'property', name: 'size', tag, ...size },
        { before: 'CustomEvent<string>', change: 'removed', kind: 'event', name: 'save', tag },
        { change: 'removed', kind: 'element', name: 'my-old', tag: 'my-old' },
      ]);
      const { status, stdout } = run(root, '--base=main');
      expect(status).toBe(0);
      expect(stdout).toContain('  + attribute size: number, default 4\n');
      expect(stdout).toContain('  - event save: CustomEvent<string>\n');
      expect(stdout).toContain('- my-old: removed\n');
      expect(stdout).toContain('2 removed');
    });

    it('fails on a removal only with --fail-on-removed', () => {
      const root = changedApp();
      expect(run(root, '--base', 'main', '--fail-on-removed').status).toBe(1);
      write(root, {
        'src/field.ts': field(
          `props: { label: '', size: 4 }, events: { save: eventType<string>() },`
        ),
        'src/old.ts': `import { defineView } from '@statebloom/view';\ndefineView({ tag: 'my-old' });\n`,
      });
      expect(run(root, '--base', 'main', '--fail-on-removed').status).toBe(0);
    });

    it('does not take what the base gained since for a removal', () => {
      const root = changedApp();
      git(root, 'checkout', '--quiet', '-b', 'work');
      commitAll(root);
      git(root, 'checkout', '--quiet', 'main');
      write(root, {
        'src/new.ts': `import { defineView } from '@statebloom/view';\ndefineView({ tag: 'my-new' });\n`,
      });
      commitAll(root);
      git(root, 'checkout', '--quiet', 'work');
      const { changes } = report(root, '--base', 'main');
      expect(changes.map(({ name }: { name: string }) => name)).not.toContain('my-new');
      expect(changes).toHaveLength(6);
    });
  });

  it('exits 2 on a usage error and on a base git does not have', () => {
    const root = createApp({ 'src/a.ts': '' });
    git(root, 'init', '--quiet');
    for (const args of [['--nope'], ['--base'], ['--fail-on-removed'], ['--base', 'missing']]) {
      const { status, stderr, stdout } = run(root, ...args);
      expect(status).toBe(2);
      expect(stdout).toBe('');
      expect(stderr).toContain('statebloom-contract: ');
    }
  });
});
