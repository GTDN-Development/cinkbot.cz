<script lang="ts">
  import RecurringDetail from "#lib/invoices/RecurringDetail.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

{#key data.template.id}
  <RecurringDetail
    profile={data.profile}
    template={data.template}
    namedAccount={data.namedAccount}
    invoices={data.invoices}
    order={data.order}
    offset={data.offset}
    limit={data.limit}
  />
{/key}
