<!-- docgen-example:start form -->
<script setup lang="ts">
import { ref } from 'vue';

defineProps<{ save: (name: string) => void; user: { name: string }; }>();
const query = ref('');
const page = ref(1);
</script>

<template>
  <form>
    <sb-input
      label="Name"
      name="name"
      .defaultValue="user.name"
      @change="save($event.target.value)"
    ></sb-input>
    <sb-input label="Search" .value="query" @input="query = $event.target.value"></sb-input>
    <button type="button" @click="query = ''">Clear</button>
    <sb-pagination
      :page="page"
      :page-count="8"
      @page-change="page = $event.detail.page"
    ></sb-pagination>
    <output>Page {{ page }}</output>
  </form>
</template>
<!-- docgen-example:end form -->
