// `.svelte` is not a module format TypeScript knows: the file is compiled by
// `@sveltejs/vite-plugin-svelte` at bundle/test time, so `tsc` needs to be told what the import
// yields. Svelte ships no ambient declaration for this (that is normally the job of
// `svelte-check`/the language tools, which this repo does not run), so the declaration lives here.
//
// Declared for this component's path pattern with its real prop types, rather than as a blanket
// `declare module '*.svelte'` returning `Component<Record<string, unknown>>`: a blanket declaration
// would silently accept a wrong `mount(...)` props object, which is exactly the kind of drift the
// adapter/component split makes easy to introduce.
declare module '*/SvelteInteropHost.svelte' {
  import type { Component } from 'svelte';
  import type { SvelteHostProbe } from './hosts/svelte-probe.js';
  import type { HostInputs } from './spec/types.js';

  const SvelteInteropHost: Component<{
    initial: HostInputs;
    probe: SvelteHostProbe;
    tag: string;
  }>;
  export default SvelteInteropHost;
}

/** The declarative event-subscription probe. Declared with its real prop types for the same reason
 * as above: the listener props are distinguished only by name, so a blanket declaration would let
 * two of them be swapped with no type error and quietly transpose two rows of the matrix. */
declare module '*/SvelteEventProbe.svelte' {
  import type { Component } from 'svelte';

  const SvelteEventProbe: Component<{
    onCountChangeFlat: (event: Event) => void;
    onCountChangeKebab: (event: Event) => void;
    onCountChangePascal: (event: Event) => void;
    onOverlayClose: (event: Event) => void;
    setElement: (element: HTMLElement | null) => void;
    tag: string;
  }>;
  export default SvelteEventProbe;
}

/** The host of the component cases (`components/component-spec.ts`). */
declare module '*/ComponentHost.svelte' {
  import type { Component } from 'svelte';
  import type { ComponentInputs, HostNode } from './components/types.js';

  const ComponentHost: Component<{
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
}
