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
  {...inputs.properties}
  onchange={onEvent}
  onclick={onEvent}
  oncursor-change={onEvent}
  onedit-commit={onEvent}
  onerror-state-action={onEvent}
  oninput={onEvent}
  onitems-change={onEvent}
  onoverlay-close={onEvent}
  onpage-change={onEvent}
  onrow-activate={onEvent}
  onrow-preview={onEvent}
  onselection-change={onEvent}
  onsort-change={onEvent}
  onwindow-change={onEvent}
>
  <ComponentNodes item="" items={inputs.items} nodes={children} />
</svelte:element>
