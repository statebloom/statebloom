import { mount, tick, unmount } from 'svelte';
import type { ComponentHandle, ComponentInputs, ComponentMountOptions } from '../types.js';
import ComponentHost from './ComponentHost.svelte';

/** What the component publishes, because runes work only inside it. */
interface Controller {
  element: () => HTMLElement | null;
  update: (inputs: ComponentInputs) => void;
}

export async function mountSvelteComponent(
  container: HTMLElement,
  { children, events, initial, onEvent, tag }: ComponentMountOptions
): Promise<ComponentHandle> {
  let controller!: Controller;
  const instance = mount(ComponentHost, {
    props: {
      children,
      connect: (published: Controller) => {
        controller = published;
      },
      initial,
      // The component listens for every event; the case hears the ones it asked for.
      onEvent: (event: Event) => {
        if (events.includes(event.type)) onEvent(event);
      },
      tag,
    },
    target: container,
  });
  await tick();
  const drive = async (action: () => Promise<void> | void): Promise<void> => {
    await action();
    await tick();
  };
  return {
    element: () => controller.element(),
    interact: drive,
    unmount: () => unmount(instance),
    update: (inputs) => drive(() => controller.update(inputs)),
  };
}
