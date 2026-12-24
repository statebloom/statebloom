import { act, createElement, type ReactElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  attributesOf,
  type ComponentHandle,
  type ComponentInputs,
  type ComponentMountOptions,
  type ElementNode,
  fill,
} from '../types.js';

export async function mountReactComponent(
  container: HTMLElement,
  { children, events, initial, onEvent, tag }: ComponentMountOptions
): Promise<ComponentHandle> {
  let element: HTMLElement | null = null;
  let setInputs: (inputs: ComponentInputs) => void = () => {};

  // `on` plus the event name; the browser's own events have React's camel-cased props.
  const listeners = Object.fromEntries(
    events.map((name) => [name === 'click' ? 'onClick' : `on${name}`, onEvent])
  );
  const ref = (node: HTMLElement | null): void => {
    element = node;
  };

  function ComponentHost(): ReactElement {
    const [inputs, set] = useState(initial);
    setInputs = set;
    const render = (node: ElementNode, item: string, key?: string): ReactElement =>
      createElement(
        node.tag,
        { ...attributesOf(node, item), key },
        ...(node.text === undefined ? [] : [fill(node.text, item)]),
        ...(node.children ?? []).map((child) =>
          'each' in child
            ? inputs.items.map((each) => render(child.each, each, each))
            : render(child, item)
        )
      );
    return createElement(
      tag,
      { ...inputs.attributes, ...inputs.properties, ...listeners, ref },
      ...children.map((child) =>
        'each' in child
          ? inputs.items.map((item) => render(child.each, item, item))
          : render(child, '')
      )
    );
  }

  const root = createRoot(container);
  const drive = async (action: () => Promise<void> | void): Promise<void> => {
    await act(async () => {
      await action();
    });
  };
  await drive(() => root.render(createElement(ComponentHost)));
  return {
    element: () => element,
    interact: drive,
    unmount: () => drive(() => root.unmount()),
    update: (inputs) => drive(() => setInputs(inputs)),
  };
}
