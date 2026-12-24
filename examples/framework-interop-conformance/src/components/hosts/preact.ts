import { type ComponentChild, h, render, type VNode } from 'preact';
import { useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import {
  attributesOf,
  type ComponentHandle,
  type ComponentInputs,
  type ComponentMountOptions,
  type ElementNode,
  fill,
  type HostNode,
} from '../types.js';

export async function mountPreactComponent(
  container: HTMLElement,
  { children, events, initial, onEvent, tag }: ComponentMountOptions
): Promise<ComponentHandle> {
  let element: HTMLElement | null = null;
  let setInputs: (inputs: ComponentInputs) => void = () => {};
  const listeners = Object.fromEntries(events.map((name) => [`on${name}`, onEvent]));
  const ref = (node: HTMLElement | null): void => {
    element = node;
  };

  function ComponentHost(): ComponentChild {
    const [inputs, set] = useState(initial);
    setInputs = set;
    const renderAll = (nodes: readonly HostNode[], item: string): ComponentChild[] =>
      nodes.map((node) =>
        'each' in node
          ? inputs.items.map((each) => renderOne(node.each, each, each))
          : renderOne(node, item)
      );
    const renderOne = (node: ElementNode, item: string, key?: string): VNode =>
      h(
        node.tag,
        { ...attributesOf(node, item), key },
        node.text === undefined ? null : fill(node.text, item),
        ...renderAll(node.children ?? [], item)
      );
    return h(
      tag,
      { ...inputs.attributes, ...inputs.properties, ...listeners, ref },
      ...renderAll(children, '')
    );
  }

  const drive = async (action: () => Promise<void> | void): Promise<void> => {
    await act(async () => {
      await action();
    });
  };
  await drive(() => render(h(ComponentHost, {}), container));
  return {
    element: () => element,
    interact: drive,
    unmount: () => drive(() => render(null, container)),
    update: (inputs) => drive(() => setInputs(inputs)),
  };
}
