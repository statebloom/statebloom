// The data becomes the template an adopter would write, compiled in the page as in
// `../../hosts/angular-host.ts`: `[configuration]`, `[attr.name]`, `(event)`, and `@for` for the items.
import {
  Component,
  CUSTOM_ELEMENTS_SCHEMA,
  type ElementRef,
  signal,
  ViewChild,
} from '@angular/core';
import { bootstrapInto } from '../../hosts/angular-host.js';
import {
  type ComponentHandle,
  type ComponentInputs,
  type ComponentMountOptions,
  fill,
  type HostNode,
} from '../types.js';

/** Distinct selectors, against Angular's component-ID collision warning. */
let serial = 0;

/** A string literal inside a double-quoted template attribute or an interpolation. */
const literal = (text: string): string => `'${text.replaceAll("'", String.raw`\'`)}'`;

function templateOf(nodes: readonly HostNode[], repeated = false): string {
  return nodes
    .map((node) => {
      if ('each' in node) {
        return `@for (item of inputs().items; track item) {${templateOf([node.each], true)}}`;
      }
      const attributes = Object.entries(node.attributes ?? {}).map(([name, value]) =>
        repeated && value !== true && value.includes('{item}')
          ? `[attr.${name}]="fill(${literal(value)}, item)"`
          : `${name}="${value === true ? '' : value}"`
      );
      const text =
        node.text === undefined
          ? ''
          : `{{ fill(${literal(node.text)}, ${repeated ? 'item' : "''"}) }}`;
      const start = [node.tag, ...attributes].join(' ');
      return `<${start}>${text}${templateOf(node.children ?? [], repeated)}</${node.tag}>`;
    })
    .join('');
}

export async function mountAngularComponent(
  container: HTMLElement,
  { children, events, initial, onEvent, tag }: ComponentMountOptions
): Promise<ComponentHandle> {
  class ComponentHost {
    readonly attribute = (name: string): string => {
      const value = this.inputs().attributes[name]!;
      return value === true ? '' : value;
    };
    element: ElementRef<HTMLElement> | undefined;
    readonly fill = fill;
    readonly inputs = signal<ComponentInputs>(initial);
    readonly onEvent = onEvent;
  }
  ViewChild('element')(ComponentHost.prototype, 'element');
  const bindings = [
    '#element',
    ...Object.keys(initial.attributes).map((name) => `[attr.${name}]="attribute('${name}')"`),
    ...Object.keys(initial.properties).map((name) => `[${name}]="inputs().properties['${name}']"`),
    ...events.map((name) => `(${name})="onEvent($event)"`),
  ];
  serial += 1;
  const component = Component({
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
    selector: `sb-angular-component-host-${serial}`,
    template: `<${tag} ${bindings.join(' ')}>${templateOf(children)}</${tag}>`,
  })(ComponentHost);

  const { app, ref } = await bootstrapInto(container, component);
  const drive = async (action: () => Promise<void> | void): Promise<void> => {
    await action();
    app.tick();
    await Promise.resolve();
  };
  return {
    element: () => ref.instance.element?.nativeElement ?? null,
    interact: drive,
    unmount: async () => ref.destroy(),
    update: (inputs) => drive(() => ref.instance.inputs.set(inputs)),
  };
}
