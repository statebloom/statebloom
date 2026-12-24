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
  loadTypeScript,
  renderElementManifests,
  scanElements,
} from '../gen-element-manifests.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ts = await loadTypeScript();

const scan = (text: string, path = 'src/x.ts') => scanElements(ts, [{ path, text }]);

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

class FieldElement extends FormAssociatedElement<BoxConfiguration, string, string> {}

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
    expect(byTag['sb-box'].attributes).toEqual(['disabled']);
    expect(byTag['sb-box-item'].attributes).toEqual(['name']);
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
    const modules = scanElements(ts, [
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
  it('are what the element sources generate', async () => {
    const rendered = await renderElementManifests({ root: ROOT });
    const drift = [...rendered]
      .filter(([path, text]) => readFileSync(resolve(ROOT, path), 'utf8') !== text)
      .map(([path]) => path);
    expect(drift).toEqual([]);
  });

  it('give every ui element that observes `name` that attribute', () => {
    const ui = JSON.parse(readFileSync(resolve(ROOT, 'packages/ui/custom-elements.json'), 'utf8'));
    const input = ui.modules
      .flatMap(
        (m: { declarations: Array<{ attributes: unknown[]; tagName: string }> }) => m.declarations
      )
      .find((d: { tagName: string }) => d.tagName === 'sb-input');
    expect(input.attributes).toEqual([{ name: 'name', type: { text: 'string' } }]);
  });
});
