<!-- docgen-example:start form -->
<script lang="ts">
  let { user, save }: { user: { name: string }; save: (name: string) => void } = $props();
  let query = $state('');
  let page = $state(1);
</script>

<form>
  <sb-input
    label="Name"
    name="name"
    defaultValue={user.name}
    onchange={(event) => save(event.currentTarget.value)}
  ></sb-input>
  <sb-input label="Search" value={query} oninput={(event) => (query = event.currentTarget.value)}
  ></sb-input>
  <button type="button" onclick={() => (query = '')}>Clear</button>
  <sb-pagination {page} page-count={8} onpage-change={(event) => (page = event.detail.page)}
  ></sb-pagination>
  <output>Page {page}</output>
</form>
<!-- docgen-example:end form -->
