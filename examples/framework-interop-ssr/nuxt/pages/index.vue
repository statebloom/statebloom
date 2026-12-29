<script setup lang="ts">
import { onMounted, ref } from 'vue';

const hydrated = ref(false);
const sent = ref(0);
const saved = ref('');
const page = ref(1);
onMounted(() => (hydrated.value = true));
</script>

<template>
  <main :data-hydrated="hydrated || undefined">
    <sb-input
      data-server="kept"
      :defer-hydration="hydrated ? undefined : ''"
      hint="We never share it"
    >
      <label>Email <input name="email" type="email" @change="saved = $event.target.value" /></label>
    </sb-input>
    <sb-button data-server="kept" :defer-hydration="hydrated ? undefined : ''">
      <button type="button" @click="sent++">{{ sent === 0 ? 'Send' : `Sent ${sent}` }}</button>
    </sb-button>
    <sb-pagination
      :defer-hydration="hydrated ? undefined : ''"
      :page="page"
      page-count="3"
      @page-change="page = $event.detail.page"
    ></sb-pagination>
    <output>{{ saved }} page {{ page }}</output>
  </main>
</template>
