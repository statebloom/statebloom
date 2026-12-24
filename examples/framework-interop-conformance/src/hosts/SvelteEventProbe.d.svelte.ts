// The types of `SvelteEventProbe.svelte`; see `SvelteInteropHost.d.svelte.ts` for why they are here.
// The listener props differ only by name, so a loose type would let two of them be swapped and
// quietly transpose two rows of the matrix.
import type { Component } from 'svelte';

declare const SvelteEventProbe: Component<{
  onCountChangeFlat: (event: Event) => void;
  onCountChangeKebab: (event: Event) => void;
  onCountChangePascal: (event: Event) => void;
  onOverlayClose: (event: Event) => void;
  setElement: (element: HTMLElement | null) => void;
  tag: string;
}>;
export default SvelteEventProbe;
