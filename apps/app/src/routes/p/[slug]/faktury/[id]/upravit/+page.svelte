<script lang="ts">
  import Editor from "#lib/invoices/Editor.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

{#key data.id}
  <Editor profile={data.profile} initial={data} />
{/key}
