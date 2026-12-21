<script lang="ts">
  import RecurringEditor from "#lib/invoices/RecurringEditor.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

{#key data.editor.id}
  <RecurringEditor profile={data.profile} editor={data.editor} />
{/key}
