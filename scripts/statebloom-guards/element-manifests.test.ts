// scripts/gen-element-manifests.mjs: the element scan over planted sources, then the rule that must
// hold on this repository: the committed manifests and the ui README table are what the sources
// generate, so an element change that leaves them behind fails here as well as in `check:generated`.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildManifest,
  buildStylingHooksTable,
  buildWebTypes,
  renderElementManifests,
  scanElements,
} from '../gen-element-manifests.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const scan = (text: string, path = 'src/x.ts') => scanElements([{ path, text }]);

const SOURCE = `
import { defineElement, getTagPrefix, resolveTag } from './define-element.js';

interface BoxConfiguration { readonly size?: BoxSize }
type BoxSize = 'sm' | 'lg';

abstract class PartBase extends HTMLElementBase {
  public static get observedAttributes(): readonly string[] {
    return ['disabled'];
  }
  public get label(): string { return ''; }
  public set label(next: string) {}
}

export class BoxElement extends PartBase {
  /** Whether the box is open. */
  public get open(): boolean { return false; }
  /** @internal */
  public get hidden(): boolean { return false; }
  public get _scratch(): string { return ''; }
  protected get secret(): string { return ''; }
  public align: 'start' | 'end' = 'start';
  update(): void {
    this.customStates.set('open', true);
    this.dispatchEvent(new CustomEvent<BoxDetail>('box-change', { bubbles: true, composed: true }));
  }
}
const CSS = \`color: var(--accent-strong); \${'x'} background: var(--surface)\`;
const MARKUP = '<i data-box-lid data-testid="x"></i>';

class BoxItemElement extends PartBase {
  public static readonly observedAttributes: readonly string[] = ['name'];
  go(): void {
    this.customStates.set('on', true);
  }
}

class FieldElement extends ConfigurationElement<BoxConfiguration> {}

interface CrateConfiguration extends Omit<BoxConfiguration, 'label'> { readonly label?: Element }
class CrateElement extends TemplateElement<CrateConfiguration> {}

export function defineBox(prefix: string = getTagPrefix()): void {
  defineElement(\`\${prefix}-box\`, BoxElement);
  defineElement(\`\${prefix}-box-item\`, BoxItemElement);
}

export function defineField(tag: \`\${string}-\${string}\` = resolveTag('field')): void {
  defineElement(tag, FieldElement);
}

export function defineCrate(tag: \`\${string}-\${string}\` = resolveTag('crate')): void {
  defineElement(tag, CrateElement);
}
`;

describe('scanElements', () => {
  const [module] = scan(SOURCE);
  const byTag = Object.fromEntries(module.elements.map((e: { tagName: string }) => [e.tagName, e]));

  it('lists every registered class in registration order, with tags under the default prefix', () => {
    expect(module.elements.map((e: { tagName: string }) => e.tagName)).toEqual([
      'sb-box',
      'sb-box-item',
      'sb-field',
      'sb-crate',
    ]);
  });

  it('reads observedAttributes from a getter, a static field and a same-file base', () => {
    const names = (tag: string) => byTag[tag].attributes.map((a: { name: string }) => a.name);
    expect(names('sb-box')).toEqual(['disabled']);
    expect(names('sb-box-item')).toEqual(['name']);
    expect(byTag['sb-field'].attributes).toEqual([]);
  });

  it('keeps public, documented members and drops private, underscore and @internal ones', () => {
    const members = byTag['sb-box'].members.map((m: { name: string }) => m.name);
    expect(members).toEqual(['label', 'open', 'align']);
    const open = byTag['sb-box'].members.find((m: { name: string }) => m.name === 'open');
    expect(open).toMatchObject({ readonly: true, description: 'Whether the box is open.' });
    const align = byTag['sb-box'].members.find((m: { name: string }) => m.name === 'align');
    expect(align).toMatchObject({ default: 'start', type: { text: "'start' | 'end'" } });
  });

  it('reads events with their init flags and states from the class that writes them', () => {
    expect(byTag['sb-box'].events).toEqual([
      {
        name: 'box-change',
        type: { text: 'CustomEvent<BoxDetail>' },
        description: 'bubbles: true, cancelable: false, composed: true',
      },
    ]);
    expect(byTag['sb-box'].cssStates).toEqual(['open']);
    expect(byTag['sb-box-item'].cssStates).toEqual(['on']);
  });

  it('reads custom properties and data hooks from the module, and size from the configuration', () => {
    expect(byTag['sb-box'].cssProperties).toEqual(['--accent-strong', '--surface']);
    expect(byTag['sb-box'].dataHooks).toEqual(['data-box-lid']);
    expect(byTag['sb-field'].members[0]).toMatchObject({
      name: 'configuration',
      type: { text: 'BoxConfiguration' },
    });
    expect(byTag['sb-field'].sizes).toEqual(['sm', 'lg']);
  });

  it('types the configuration of a template element, and follows `extends` to its sizes', () => {
    expect(byTag['sb-crate'].members).toMatchObject([
      { name: 'configuration', type: { text: 'CrateConfiguration' } },
    ]);
    expect(byTag['sb-crate'].sizes).toEqual(['sm', 'lg']);
  });

  it('gives a form control the form members and attributes, from the mixin and its base', () => {
    const members = `
      export abstract class FormControlElement extends HTMLElementBase {
        /** The name. */
        public get name(): string { return ''; }
        public set name(value: string) {}
        public get disabled(): boolean { return false; }
        public set disabled(value: boolean) {}
        public get required(): boolean { return false; }
        public set required(value: boolean) {}
        public get validity(): ValidityState { return null!; }
        protected get internals(): ElementInternals | null { return null; }
      }
      export abstract class FormAssociatedElement<C, D, V> extends formControl(HTMLElementBase) {
        /** The draft as text. */
        public get value(): string { return ''; }
        public set value(value: string) {}
      }
    `;
    const controls = `
      class DialElement extends formControl(ConfigurationElement<DialConfiguration>) {
        static readonly observedAttributes = ['name'];
        public get value(): number { return 0; }
      }
      class NoteElement extends FormAssociatedElement<NoteConfiguration, NoteDraft, string> {
        /** The text. */
        public override get value(): string { return ''; }
      }
      export function defineDial(tag = resolveTag('dial')): void { defineElement(tag, DialElement); }
      export function defineNote(tag = resolveTag('note')): void { defineElement(tag, NoteElement); }
    `;
    const [{ elements }] = scanElements(
      [{ path: 'src/controls.ts', text: controls }],
      [{ path: 'src/forms.ts', text: members }]
    );
    const [dial, note] = elements;
    const names = (list: { name: string }[]) => list.map(({ name }) => name).sort();
    const form = ['disabled', 'name', 'required', 'validity', 'value'];
    expect(names(dial.members)).toEqual(['configuration', ...form]);
    // The base class has the text of its errors.
    expect(names(note.members)).toEqual([...form, 'messages'].sort());
    expect(names(dial.attributes)).toEqual(['disabled', 'name', 'required']);
    expect(names(note.attributes)).toEqual(['disabled', 'name', 'required']);
    expect(dial.attributes[0]).toEqual({
      name: 'name',
      type: { text: 'string' },
      description: 'The name.',
      fieldName: 'name',
    });
    expect(note.members.find(({ name }: { name: string }) => name === 'value')).toMatchObject({
      description: 'The text.',
    });
  });

  it('reads the declaration behind `declaredOptions()` over a form base class', () => {
    const base = `
      export abstract class FormControlElement extends HTMLElementBase {
        public get name(): string { return ''; }
        public get disabled(): boolean { return false; }
        public get required(): boolean { return false; }
      }
      export abstract class FormAssociatedElement<C, D, V> extends formControl(HTMLElementBase) {
        public get readOnly(): boolean { return false; }
        public get isDirty(): boolean { return false; }
        render(): void { this.customStates.set('dirty', true); }
      }
    `;
    const form = `
      const text: MessageSource<ProfileMessages> = source;
      const profile = declareElement({
        props: { heading: { type: 'string' }, readOnly: { default: false, attribute: 'readonly' } },
        properties: { user: undefined as User | undefined },
        events: { 'user-save': eventType<User>() },
        messages: text,
      });
      class ProfileElement extends declaredOptions(profile, FormAssociatedElement<User, Draft, User>) {}
      export function defineProfile(tag = resolveTag('profile')): void { defineElement(tag, ProfileElement); }
    `;
    const [{ elements }] = scanElements(
      [{ path: 'src/profile.ts', text: form }],
      [{ path: 'src/forms.ts', text: base }]
    );
    const [element] = elements;
    const names = (list: { name: string }[]) => list.map(({ name }) => name).sort();
    expect(element.superclass).toBe('FormAssociatedElement');
    expect(names(element.attributes)).toEqual(
      expect.arrayContaining(['disabled', 'heading', 'name', 'readonly', 'required'])
    );
    expect(names(element.members)).toEqual([
      'disabled',
      'heading',
      'isDirty',
      'messages',
      'name',
      'readOnly',
      'required',
      'testId',
      'updateComplete',
      'user',
    ]);
    expect(names(element.events)).toEqual(['user-save']);
    expect(element.cssStates).toEqual(['dirty']);
  });

  it('follows a base class into another file that registers an element', () => {
    const grid = `
      export abstract class GridElement<Row, C, Configuration> extends HTMLElementBase {
        public get configuration(): Configuration | null { return null; }
        fire(): void { this.dispatchEvent(new CustomEvent<number>('row-activate', { bubbles: true })); }
      }
      class ListElement extends GridElement<Row, C, ListConfiguration<Row>> {}
      export function defineList(tag = resolveTag('list')): void { defineElement(tag, ListElement); }
    `;
    const table = `
      class TableElement extends GridElement<Row, C, TableConfiguration<Row>> {
        sort(): void { this.dispatchEvent(new CustomEvent<string>('sort-change')); }
      }
      export function defineTable(tag = resolveTag('table')): void { defineElement(tag, TableElement); }
    `;
    const modules = scanElements([
      { path: 'src/table.ts', text: table },
      { path: 'src/list.ts', text: grid },
    ]);
    const [element] = modules[0].elements;
    expect(element.events.map((event: { name: string }) => event.name)).toEqual([
      'sort-change',
      'row-activate',
    ]);
    expect(element.members).toMatchObject([
      { name: 'configuration', type: { text: 'TableConfiguration<Row>' } },
      { name: 'messages', type: { text: 'Partial<GridMessages> | undefined' } },
    ]);
  });

  it('fails on a tag it cannot evaluate instead of dropping the element', () => {
    const odd = `
      class A extends HTMLElementBase {}
      export function defineA(tag: string): void { defineElement(tag, A); }
    `;
    expect(() => scan(odd)).toThrow(/cannot evaluate the tag in `defineA\(\)`/);
  });

  it('fails on observedAttributes it cannot read', () => {
    const odd = `
      const names = ['a'];
      class A extends HTMLElementBase { static observedAttributes = names; }
      export function defineA(tag = resolveTag('a')): void { defineElement(tag, A); }
    `;
    expect(() => scan(odd)).toThrow(/observedAttributes` is not an array of string literals/);
  });
});

describe('an element declared with declareElement()', () => {
  const declared = (declaration: string, more = '') =>
    scan(`
      const SIZES = ['sm', 'md'] as const;
      const text: MessageSource<MeterMessages> = source;
      const shared = {
        /** The accessible name. */
        label: { type: 'string' },
      } as const satisfies ElementProps;
      ${more}
      export const meterDeclaration = /* @__PURE__ */ declareElement(${declaration});
      export class MeterElement extends /* @__PURE__ */ declaredElement(meterDeclaration) {
        /** Whether it is full. */
        get full(): boolean { return true; }
      }
      export function defineMeter(tag = resolveTag('meter')): void { defineElement(tag, MeterElement); }
    `)[0].elements[0];
  const element = declared(`{
    props: {
      ...shared,
      size: { type: SIZES, default: 'md' },
      tone: enumProp(['info', 'danger'], 'info'),
      align: { type: ['start', 'end'] },
      maxLength: { type: 'number', attribute: 'maxlength' },
      hint: { type: 'string', rich: true },
      disabled: { default: false, reflect: true },
      value: { default: -1, defaultProperty: 'defaultValue', pairAttributes: ['value-lower', 'value-upper'] },
    },
    properties: {
      /** The marks. */
      marks: [] as readonly number[],
    },
    events: { change: 'native', 'mark-pick': eventType<{ mark: number }>({ cancelable: true }) },
    messages: text,
    rootClass: true,
    tagAttributes: ['form'],
  }`);
  const find = (list: Array<{ name: string }>, name: string) =>
    list.find((entry) => entry.name === name);

  it('lists the attributes with their type, default, description and property', () => {
    expect(element.superclass).toBe('DeclaredElement');
    expect(element.attributes.map((a: { name: string }) => a.name)).toEqual([
      'label',
      'size',
      'tone',
      'align',
      'maxlength',
      'hint',
      'disabled',
      'value',
      'value-lower',
      'value-upper',
      'root-class',
      'test-id',
      'form',
      'defer-hydration',
    ]);
    expect(find(element.attributes, 'label')).toEqual({
      name: 'label',
      type: { text: 'string' },
      description: 'The accessible name.',
      fieldName: 'label',
    });
    expect(find(element.attributes, 'size')).toEqual({
      name: 'size',
      type: { text: "'sm' | 'md'" },
      default: "'md'",
      fieldName: 'size',
    });
    expect(find(element.attributes, 'value-lower')).toMatchObject({
      type: { text: 'number' },
      fieldName: 'defaultValue',
    });
    expect(element.sizes).toEqual(['sm', 'md']);
  });

  it('lists the options as properties beside the members of the class', () => {
    const types = Object.fromEntries(
      element.members.map((m: { name: string; type?: { text: string } }) => [m.name, m.type?.text])
    );
    expect(types).toEqual({
      label: 'string | undefined',
      size: "'sm' | 'md'",
      tone: "'info' | 'danger'",
      align: "'start' | 'end' | undefined",
      maxLength: 'number | undefined',
      hint: 'string | ElementContent | undefined',
      disabled: 'boolean',
      value: 'number | readonly [number, number]',
      defaultValue: 'number | readonly [number, number]',
      marks: 'readonly number[]',
      messages: 'Partial<MeterMessages> | undefined',
      rootClass: 'string | undefined',
      testId: 'string | undefined',
      updateComplete: 'Promise<void>',
      full: 'boolean',
    });
    expect(find(element.members, 'disabled')).toMatchObject({ default: 'false', reflects: true });
    expect(find(element.members, 'marks')).toMatchObject({ description: 'The marks.' });
  });

  it('lists the events it declares', () => {
    expect(element.events).toEqual([
      { name: 'change', type: { text: 'Event' }, description: 'The native event.' },
      {
        name: 'mark-pick',
        type: { text: 'CustomEvent<{ mark: number }>' },
        description: 'bubbles: true, cancelable: true, composed: true',
      },
    ]);
  });

  it('writes a boolean attribute as one without a value in web-types', () => {
    const manifest = buildManifest([{ path: 'src/x.ts', elements: [element] }]);
    const [meter] = buildWebTypes(manifest, { name: '@x/y', version: '1.0.0' }).contributions.html
      .elements;
    expect(find(meter.attributes, 'disabled')).toEqual({
      name: 'disabled',
      default: 'false',
      value: { kind: 'no-value', type: 'boolean' },
    });
  });

  it.each([
    ['{ props: { a: computeDefault() } }', 'the option "a"'],
    ['{ props: { a: { type: choices() } } }', 'the choices of "a"'],
    ['{ props: { ...elsewhere } }', 'a spread'],
    ['{ properties: { a: [] } }', 'the type of "a"'],
    ["{ events: { paste: 'native' } }", 'the type of the native event "paste"'],
    ['{ messages: other }', 'the messages'],
  ])('fails on %s instead of leaving it out', (declaration, what) => {
    expect(() => declared(declaration)).toThrow(`cannot read ${what}`);
  });
});

describe('outputs', () => {
  const modules = scan(SOURCE);
  const manifest = buildManifest(modules);

  it('puts attributes, events, states and custom properties in the manifest', () => {
    const box = manifest.modules[0].declarations[0];
    expect(box.attributes).toEqual([{ name: 'disabled', type: { text: 'string' } }]);
    expect(box.cssStates).toEqual([{ name: 'open' }]);
    expect(box.cssProperties).toEqual([{ name: '--accent-strong' }, { name: '--surface' }]);
    expect(box.events).toHaveLength(1);
  });

  it('derives web-types from the manifest, with the version it was given', () => {
    const webTypes = buildWebTypes(manifest, { name: '@x/y', version: '1.2.3' });
    const box = webTypes.contributions.html.elements[0];
    expect(webTypes.version).toBe('1.2.3');
    expect(box.attributes).toEqual([
      { name: 'disabled', value: { kind: 'plain', type: 'string' } },
    ]);
    expect(box.js.events[0].name).toBe('box-change');
  });

  it('renders one table row per element', () => {
    const table = buildStylingHooksTable(modules);
    expect(table).toContain('`sb-box`');
    expect(table).toContain('`:state(open)`');
    expect(table).toContain('`data-box-lid`');
    expect(table).not.toContain('data-testid');
  });

  it('adds the events column and the size column only when asked', () => {
    const plain = buildStylingHooksTable(modules).split('\n')[2];
    expect(plain).not.toContain('Events');
    expect(plain).not.toContain('`size`');
    expect(buildStylingHooksTable(modules, { events: true }).split('\n')[2]).toContain('Events');
    expect(buildStylingHooksTable(modules, { sizes: true }).split('\n')[2]).toContain('`size`');
    expect(buildStylingHooksTable(modules, { events: true })).toContain('`box-change`');
  });
});

describe('the committed manifests', () => {
  it('are what the element sources generate', () => {
    const rendered = renderElementManifests({ root: ROOT });
    const drift = [...rendered]
      .filter(([path, text]) => readFileSync(resolve(ROOT, path), 'utf8') !== text)
      .map(([path]) => path);
    expect(drift).toEqual([]);
  });

  it('give a form control its attributes', () => {
    const view = JSON.parse(
      readFileSync(resolve(ROOT, 'packages/view/custom-elements.json'), 'utf8')
    );
    const combobox = view.modules
      .flatMap(
        (m: { declarations: Array<{ attributes: unknown[]; tagName: string }> }) => m.declarations
      )
      .find((d: { tagName: string }) => d.tagName === 'sb-combobox');
    expect(combobox.attributes).toMatchObject([
      { name: 'name', type: { text: 'string' } },
      { name: 'required', type: { text: 'boolean' } },
      { name: 'disabled', type: { text: 'boolean' } },
    ]);
  });
});
