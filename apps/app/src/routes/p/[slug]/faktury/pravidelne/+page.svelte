<script lang="ts">
  import RecurringList from "#lib/invoices/RecurringList.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

{#key data.profile.id}
  <RecurringList
    profile={data.profile}
    list={data.list}
    search={data.search}
    offset={data.offset}
    limit={data.limit}
  />
{/key}
