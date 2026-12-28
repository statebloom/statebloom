<!-- docgen-example:start hydration -->
<script lang="ts">
  import { onMount } from 'svelte';

  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
</script>

<sb-input defer-hydration={mounted ? undefined : ''}>
  <label>Email <input name="email" type="email" /></label>
</sb-input>
<!-- docgen-example:end hydration -->
