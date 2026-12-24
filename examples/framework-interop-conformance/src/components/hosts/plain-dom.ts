// The control: the same component written against the DOM alone.
import {
  attributesOf,
  type ComponentHandle,
  type ComponentInputs,
  type ComponentMountOptions,
  type ElementNode,
  fill,
  type HostNode,
} from '../types.js';

function writeAttributes(
  element: Element,
  attributes: Readonly<Record<string, string | true>>
): void {
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value === true ? '' : value);
  }
}

export async function mountPlainDomComponent(
  container: HTMLElement,
  { children, events, initial, onEvent, tag }: ComponentMountOptions
): Promise<ComponentHandle> {
  /** Updaters of the repeated children, one per place in the tree. */
  const lists: Array<(items: readonly string[]) => void> = [];

  const create = (node: ElementNode, item: string): HTMLElement => {
    const element = document.createElement(node.tag);
    writeAttributes(element, attributesOf(node, item));
    if (node.text !== undefined) element.append(fill(node.text, item));
    appendAll(element, node.children ?? [], item);
    return element;
  };
  const appendAll = (parent: Element, nodes: readonly HostNode[], item: string): void => {
    for (const node of nodes) {
      if (!('each' in node)) {
        parent.append(create(node, item));
        continue;
      }
      const end = document.createComment('');
      parent.append(end);
      const rendered = new Map<string, HTMLElement>();
      const update = (items: readonly string[]): void => {
        for (const [key, element] of rendered) {
          if (items.includes(key)) continue;
          element.remove();
          rendered.delete(key);
        }
        for (const key of items) {
          if (rendered.has(key)) continue;
          const element = create(node.each, key);
          rendered.set(key, element);
          end.before(element);
        }
      };
      update(initial.items);
      lists.push(update);
    }
  };

  const element = document.createElement(tag);
  // Only what changed, which is what every framework host does.
  let written: Readonly<Record<string, unknown>> = {};
  const write = ({ attributes, properties }: ComponentInputs): void => {
    writeAttributes(element, attributes);
    for (const [name, value] of Object.entries(properties)) {
      if (!Object.is(written[name], value)) Reflect.set(element, name, value);
    }
    written = properties;
  };
  appendAll(element, children, '');
  write(initial);
  for (const name of events) element.addEventListener(name, onEvent);
  container.append(element);

  return {
    element: () => element,
    interact: async (action) => action(),
    unmount: async () => element.remove(),
    update: async (inputs) => {
      write(inputs);
      for (const update of lists) update(inputs.items);
    },
  };
}
