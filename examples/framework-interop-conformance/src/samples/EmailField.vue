<!-- docgen-example:start hydration -->
<script setup lang="ts">
import { onMounted, ref } from 'vue';

const mounted = ref(false);
onMounted(() => (mounted.value = true));
</script>

<template>
  <sb-input :defer-hydration="mounted ? null : ''">
    <label>Email <input name="email" type="email" /></label>
  </sb-input>
</template>
<!-- docgen-example:end hydration -->
