// Attributes are written `attr:name`, because Solid writes any other prop of a hyphenated tag as a DOM
// property. Properties are written `prop:name`, because Solid lowercases the name of one without it. A function-valued prop is an accessor to `h`, as in `../../hosts/solid-host.ts`.
import { createSignal, For, type JSX } from 'solid-js';
import h from 'solid-js/h';
import { render } from 'solid-js/web';
import {
  attributesOf,
  type ComponentHandle,
  type ComponentInputs,
  type ComponentMountOptions,
  type ElementNode,
  fill,
  type HostNode,
} from '../types.js';

export async function mountSolidComponent(
  container: HTMLElement,
  { children, events, initial, onEvent, tag }: ComponentMountOptions
): Promise<ComponentHandle> {
  let element: HTMLElement | null = null;
  const [inputs, setInputs] = createSignal<ComponentInputs>(initial);

  const attributeProps = (names: readonly string[], read: (name: string) => string | true) =>
    Object.fromEntries(
      names.map((name) => [
        `attr:${name}`,
        () => {
          const value = read(name);
          return value === true ? '' : value;
        },
      ])
    );
  const renderAll = (nodes: readonly HostNode[], item: string): JSX.Element[] =>
    nodes.map((node) =>
      'each' in node
        ? (h(For, {
            children: (each: string) => renderOne(node.each, each),
            get each() {
              return inputs().items;
            },
          }) as unknown as JSX.Element)
        : renderOne(node, item)
    );
  const renderOne = (node: ElementNode, item: string): JSX.Element => {
    const attributes = attributesOf(node, item);
    return h(
      node.tag,
      attributeProps(Object.keys(attributes), (name) => attributes[name]!),
      node.text === undefined ? null : fill(node.text, item),
      ...renderAll(node.children ?? [], item)
    ) as unknown as JSX.Element;
  };

  const dispose = render(
    () =>
      h(
        tag,
        {
          ...attributeProps(Object.keys(initial.attributes), (name) => inputs().attributes[name]!),
          ...Object.fromEntries(
            Object.keys(initial.properties).map((name) => [
              `prop:${name}`,
              () => inputs().properties[name],
            ])
          ),
          ...Object.fromEntries(events.map((name) => [`on:${name}`, onEvent])),
          ref: (node: HTMLElement) => {
            element = node;
          },
        },
        ...renderAll(children, '')
      )(),
    container
  );
  const drive = async (action: () => Promise<void> | void): Promise<void> => {
    await action();
    await Promise.resolve();
  };
  await Promise.resolve();
  return {
    element: () => element,
    interact: drive,
    unmount: () => drive(() => dispose()),
    update: (next) => drive(() => void setInputs(next)),
  };
}
