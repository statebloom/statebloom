import { defineButton, defineInput, definePagination } from '@statebloom/ui';

// A universal plugin: the server imports the module too, and it has to load there.
export default defineNuxtPlugin(() => {
  defineButton();
  defineInput();
  definePagination();
});
