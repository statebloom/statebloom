<!--
  The Svelte host of the component cases. A Svelte adopter writes the listener as a literal attribute,
  which the compiler turns into an event registration, so every event a component declares is spelled
  out here; `SvelteEventProbe.svelte` explains why a spread would measure something else. A case whose
  event is missing below fails in this host because nothing arrives.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import ComponentNodes from './ComponentNodes.svelte';
  import type { ComponentInputs, HostNode } from '../types.js';

  interface Props {
    children: readonly HostNode[];
    connect: (controller: {
      element: () => HTMLElement | null;
      update: (inputs: ComponentInputs) => void;
    }) => void;
    initial: ComponentInputs;
    onEvent: (event: Event) => void;
    tag: string;
  }

  let { children, connect, initial, onEvent, tag }: Props = $props();
  // `.raw`: a deep `$state` would hand the element proxies of the host's objects.
  let inputs = $state.raw(untrack(() => initial));
  let element = $state.raw<HTMLElement | null>(null);
  // A spread lowercases the names it is given, so it cannot reach `initialValues`. A literal
  // `<sb-declarative-form initialValues={…}>` can, but the tag here is a variable.
  const isMultiWord = ([name]: [string, unknown]): boolean => name !== name.toLowerCase();
  const pick = (multiWord: boolean): Record<string, unknown> =>
    Object.fromEntries(
      Object.entries(inputs.properties).filter((entry) => isMultiWord(entry) === multiWord)
    );

  untrack(() => connect)({
    element: () => element,
    update: (next) => {
      inputs = next;
    },
  });
</script>

<svelte:element
  this={tag}
  bind:this={element}
  {...inputs.attributes}
  {...pick(false)}
  {@attach (node: HTMLElement) => void Object.assign(node, pick(true))}
  onaction-activate={onEvent}
  onchange={onEvent}
  onclick={onEvent}
  oncursor-change={onEvent}
  ondismiss={onEvent}
  ondraft-change={onEvent}
  onedit-commit={onEvent}
  onform-cancel={onEvent}
  oninput={onEvent}
  onitem-activate={onEvent}
  onitem-move={onEvent}
  onloading-change={onEvent}
  onopen-change={onEvent}
  ondialog-close={onEvent}
  onpage-change={onEvent}
  onquery-change={onEvent}
  onrow-activate={onEvent}
  onrow-preview={onEvent}
  onselection-change={onEvent}
  onsize-change={onEvent}
  onsort-change={onEvent}
  ontab-change={onEvent}
  onwindow-change={onEvent}
>
  <ComponentNodes item="" items={inputs.items} nodes={children} />
</svelte:element>
