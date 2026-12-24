import { createApp, defineComponent, h, nextTick, shallowRef, type VNode } from 'vue';
import { asHtmlElement } from '../../spec/as-html-element.js';
import {
  attributesOf,
  type ComponentHandle,
  type ComponentMountOptions,
  type ElementNode,
  fill,
  type HostNode,
} from '../types.js';

export async function mountVueComponent(
  container: HTMLElement,
  { children, events, initial, onEvent, tag }: ComponentMountOptions
): Promise<ComponentHandle> {
  let element: HTMLElement | null = null;
  const inputs = shallowRef(initial);

  // What `@items-change="fn"` compiles to: `onItemsChange`, which Vue hyphenates back.
  const listeners = Object.fromEntries(
    events.map((name) => [
      `on${name.replaceAll(/(?:^|-)([a-z])/g, (_, letter: string) => letter.toUpperCase())}`,
      onEvent,
    ])
  );
  const renderAll = (nodes: readonly HostNode[], item: string): Array<VNode | string> =>
    nodes.flatMap((node) =>
      'each' in node
        ? inputs.value.items.map((each) => renderOne(node.each, each, each))
        : [renderOne(node, item)]
    );
  const renderOne = (node: ElementNode, item: string, key?: string): VNode =>
    h(node.tag, { ...attributesOf(node, item), ...(key !== undefined && { key }) }, [
      ...(node.text === undefined ? [] : [fill(node.text, item)]),
      ...renderAll(node.children ?? [], item),
    ]);

  const app = createApp(
    defineComponent({
      setup: () => () =>
        h(
          tag,
          {
            ...inputs.value.attributes,
            // `:configuration.prop="value"`
            ...Object.fromEntries(
              Object.entries(inputs.value.properties).map(([name, value]) => [`.${name}`, value])
            ),
            ...listeners,
            ref: (node: unknown) => {
              element = asHtmlElement(node);
            },
          },
          renderAll(children, '')
        ),
    })
  );
  app.mount(container);
  const drive = async (action: () => Promise<void> | void): Promise<void> => {
    await action();
    await nextTick();
  };
  await nextTick();
  return {
    element: () => element,
    interact: drive,
    unmount: () => drive(() => app.unmount()),
    update: (next) =>
      drive(() => {
        inputs.value = next;
      }),
  };
}
