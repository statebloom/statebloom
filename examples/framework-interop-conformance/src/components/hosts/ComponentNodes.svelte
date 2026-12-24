<!-- The host-owned children of a component case, one level per instance. -->
<script lang="ts">
  import ComponentNodes from './ComponentNodes.svelte';
  import { attributesOf, fill, type HostNode } from '../types.js';

  let { item, items, nodes }: { item: string; items: readonly string[]; nodes: readonly HostNode[] } =
    $props();
</script>

{#each nodes as node (node)}
  {#if 'each' in node}
    {#each items as each (each)}
      <ComponentNodes item={each} {items} nodes={[node.each]} />
    {/each}
  {:else}
    <svelte:element this={node.tag} {...attributesOf(node, item)}
      >{#if node.text !== undefined}{fill(node.text, item)}{/if}<ComponentNodes
        {item}
        {items}
        nodes={node.children ?? []}
      /></svelte:element
    >
  {/if}
{/each}
