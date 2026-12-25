// The types of `ComponentHost.svelte`, the host of the component cases (`../component-spec.ts`); see
// `../../hosts/SvelteInteropHost.d.svelte.ts` for why they are here.
import type { Component } from 'svelte';
import type { ComponentInputs, HostNode } from '../types.js';

declare const ComponentHost: Component<{
  children: readonly HostNode[];
  connect: (controller: {
    element: () => HTMLElement | null;
    update: (inputs: ComponentInputs) => void;
  }) => void;
  initial: ComponentInputs;
  onEvent: (event: Event) => void;
  tag: string;
}>;
export default ComponentHost;
