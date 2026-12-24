// The types of `SvelteInteropHost.svelte`, which `tsc` cannot read: Svelte's Vite plugin compiles it
// at bundle and test time. With `allowArbitraryExtensions` (tsconfig.json), TypeScript resolves the
// `.svelte` import to this file. Without that option, or with an ambient `declare module` instead,
// Svelte's own blanket `*.svelte` declaration applies and accepts any props, with no error.
import type { Component } from 'svelte';
import type { HostInputs } from '../spec/types.js';
import type { SvelteHostProbe } from './svelte-probe.js';

declare const SvelteInteropHost: Component<{
  initial: HostInputs;
  probe: SvelteHostProbe;
  tag: string;
}>;
export default SvelteInteropHost;
