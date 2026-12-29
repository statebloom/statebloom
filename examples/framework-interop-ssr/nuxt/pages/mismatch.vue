<!-- Seeded: the server and the browser render different text, so hydration has to report it. -->
<script setup lang="ts">
const where = import.meta.server ? 'server' : 'browser';
</script>

<template>
  <p>{{ where }}</p>
</template>
